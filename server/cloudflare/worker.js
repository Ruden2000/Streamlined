/* ====================================================================
   worker.js — Streamlined signaling on Cloudflare Workers + Durable Objects
   --------------------------------------------------------------------
   Each pairing "room" maps to one Durable Object (keyed by the hashed
   pairing code) that relays SDP/ICE + the lightweight "notify" notice.
   File bytes NEVER pass through here — they go peer-to-peer over the
   encrypted DataChannel.

   The DO also stores Web Push subscriptions (SQLite) so a closed PWA can be
   woken with a payloadless push when a file arrives; the device's service
   worker then calls /last-notify to show the filename.
   ==================================================================== */
import { buildVapidJwt, vapidAuthHeader, audienceFor } from "./vapid.js";
import { getFcmAccessToken, sendFcm } from "./fcm.js";

const MAX_ROOM = 6;
// How long a pending notification's file name may sit on the server before it
// is treated as stale. Kept short so the server retains as little as possible.
const NOTIFY_TTL_MS = 5 * 60 * 1000;
// Minimum time between closed-app pushes triggered by one socket.
const PUSH_GAP_MS = 2000;
const MAX_MESSAGE = 64 * 1024;
const MAX_REGISTRATIONS = 12;
const REPLACED = 4001;
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com)$/;
export function isPushEndpoint(endpoint) {
  try { const u = new URL(endpoint); return u.protocol === "https:" && !u.port && PUSH_HOSTS.test(u.hostname); }
  catch { return false; }
}
const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "content-type" };
function json(obj, extra) { return new Response(JSON.stringify(obj), { headers: { "content-type": "application/json", ...CORS, ...(extra || {}) } }); }

const refuse = () => new Response(JSON.stringify({ ok: false }), { status: 400, headers: { "content-type": "application/json", ...CORS } });

export class SignalingRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.state.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS subs (endpoint TEXT PRIMARY KEY, device_id TEXT, sub TEXT)"
    );
    this.state.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS fcm (token TEXT PRIMARY KEY, device_id TEXT)"
    );
    if (this.state.setWebSocketAutoResponse) {
      this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    // Register / refresh a Web Push subscription for this room.
    if (url.pathname === "/subscribe" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || !body.subscription || !isPushEndpoint(body.subscription.endpoint)) return refuse();
      this._makeRoom("subs", body.deviceId);
      this.state.storage.sql.exec(
        "INSERT OR REPLACE INTO subs(endpoint, device_id, sub) VALUES (?,?,?)",
        body.subscription.endpoint,
        String(body.deviceId || ""),
        JSON.stringify(body.subscription)
      );
      return json({ ok: true });
    }

    // Register / refresh a native-Android FCM token for this room.
    if (url.pathname === "/fcm-register" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || !text(body.token, 4096)) return refuse();
      this._makeRoom("fcm", body.deviceId);
      this.state.storage.sql.exec(
        "INSERT OR REPLACE INTO fcm(token, device_id) VALUES (?,?)",
        String(body.token),
        String(body.deviceId || "")
      );
      return json({ ok: true });
    }

    // The service worker fetches the file name to put in its notification.
    //
    // This is the ONLY user-visible text the server ever holds, and it is
    // deliberately short-lived: it is handed over once and deleted, and it is
    // ignored entirely if nothing collected it within NOTIFY_TTL_MS. File
    // contents never reach here at all.
    if (url.pathname === "/last-notify" && request.method === "GET") {
      const key = "notify:" + (url.searchParams.get("device") || "");
      const last = await this.state.storage.get(key);
      await this.state.storage.delete(key);
      if (!last || Date.now() - (last.ts || 0) > NOTIFY_TTL_MS) return json({});
      return json(last);
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0], server = pair[1];
    this.state.acceptWebSocket(server);          // hibernatable
    return new Response(null, { status: 101, webSocket: client });
  }

  _makeRoom(table, deviceId) {
    this.state.storage.sql.exec(`DELETE FROM ${table} WHERE device_id = ?`, String(deviceId || ""));
    this.state.storage.sql.exec(
      `DELETE FROM ${table} WHERE rowid NOT IN (SELECT rowid FROM ${table} ORDER BY rowid DESC LIMIT ?)`, MAX_REGISTRATIONS - 1);
  }

  // Peer ids only — "listener" sockets (the desktop tray helper) are deliberately
  // excluded: they take no part in the WebRTC mesh, are not announced as peers,
  // and must not consume a room slot. They still receive "notify" fanout.
  _ids(except) {
    return [...new Set(this.state.getWebSockets()
      .map((ws) => ws.deserializeAttachment() || {})
      .filter((a) => a.id && a.id !== except && a.role !== "listener")
      .map((a) => a.id))];
  }
  _byId(id) {
    return this.state.getWebSockets()
      .map((ws) => ({ ws, a: ws.deserializeAttachment() || {} }))
      .filter(({ a }) => a.id === id && a.role !== "listener")
      .sort((x, y) => (y.a.at || 0) - (x.a.at || 0))
      .map(({ ws }) => ws)[0];
  }
  _send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch {} }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;

    if (m.type === "join") {
      const id = String(m.id || "").slice(0, 80);
      if (!id) return;
      const role = m.role === "listener" ? "listener" : "peer";
      if (role === "listener") {
        // One tray helper per desktop; uncapped, listeners multiplied every notify fanout.
        const listeners = this.state.getWebSockets()
          .map((w) => w.deserializeAttachment() || {})
          .filter((a) => a.role === "listener" && a.id !== id).length;
        if (listeners >= MAX_ROOM) { this._send(ws, { type: "full" }); return; }
        ws.serializeAttachment({ id, role }); return;   // no mesh, no announcements
      }
      const others = this._ids(id);
      if (!this._byId(id) && others.length >= MAX_ROOM) { this._send(ws, { type: "full" }); return; }
      if (m.takeover) {
        for (const old of this.state.getWebSockets()) {
          const a = old.deserializeAttachment() || {};
          if (old === ws || a.id !== id || a.role === "listener") continue;
          old.serializeAttachment({});
          try { old.close(REPLACED, "replaced"); } catch {}
        }
      }
      ws.serializeAttachment({ id, role, at: Date.now() });
      this._send(ws, { type: "peers", peers: others });
      for (const pid of others) { const t = this._byId(pid); if (t) this._send(t, { type: "peer-joined", id }); }
    } else if (m.type === "signal") {
      const att = ws.deserializeAttachment() || {};
      if (!att.id || att.role === "listener") return;
      const target = this._byId(m.to);
      if (target) this._send(target, { type: "signal", from: att.id, data: m.data });
    } else if (m.type === "notify") {
      // Fan out to live members, remember the filename for the SW to fetch,
      // and Web-Push any subscribed devices that aren't currently connected.
      const att = ws.deserializeAttachment() || {};
      if (!att.id || att.role === "listener") return;
      const note = {
        type: "notify", _mid: text(m._mid, 80), _from: att.id,
        name: text(m.name, 200), fromName: text(m.fromName, 60), mime: text(m.mime, 100),
        size: Number(m.size) || 0, queued: !!m.queued,
        toIds: Array.isArray(m.toIds) ? m.toIds.slice(0, MAX_ROOM).map((x) => String(x).slice(0, 80)) : undefined
      };
      // fan out to every other socket INCLUDING listeners (tray helpers) —
      // that is the whole point of the listener role
      for (const other of this.state.getWebSockets()) {
        const oa = other.deserializeAttachment() || {};
        if (!oa.id || oa.id === att.id) continue;
        this._send(other, note);
      }
      // Pushes wake closed phones, so a socket spamming notify must not turn into
      // a push storm. Live fanout above stays unthrottled: a batch of files is
      // one notify each, and the tray helper should see them all.
      const now = Date.now();
      if (now - (att.lastPush || 0) < PUSH_GAP_MS) return;
      ws.serializeAttachment({ ...att, lastPush: now });
      const live = this._ids(att.id);
      await this._pushToSubs(att.id, live, { name: note.name, fromName: note.fromName, ts: now });
      await this._pushToFcm(att.id, live, note);
    }
  }

  // Send a payloadless Web Push to every subscribed device except the sender
  // and devices already live on a socket (they got the in-band notify).
  async _pushToSubs(senderId, liveIds, note) {
    if (!this.env.VAPID_PRIVATE || !this.env.VAPID_PUBLIC || !this.env.VAPID_SUBJECT) return;
    const live = new Set([senderId, ...liveIds]);
    const rows = this.state.storage.sql.exec("SELECT endpoint, device_id, sub FROM subs").toArray();
    const subject = this.env.VAPID_SUBJECT;
    for (const row of rows) {
      if (live.has(row.device_id)) continue;
      let sub;
      try { sub = JSON.parse(row.sub); } catch { continue; }
      try {
        await this.state.storage.put("notify:" + row.device_id, note);
        const jwt = await buildVapidJwt(this.env.VAPID_PRIVATE, audienceFor(sub.endpoint), subject);
        const res = await fetch(sub.endpoint, {
          method: "POST",
          headers: { Authorization: vapidAuthHeader(jwt, this.env.VAPID_PUBLIC), TTL: "86400" }
        });
        if (res.status === 404 || res.status === 410) {
          this.state.storage.sql.exec("DELETE FROM subs WHERE endpoint = ?", row.endpoint);
        }
      } catch { /* skip this endpoint */ }
    }
  }

  // Wake fully-closed native Android apps via FCM (HTTP v1). Access token is
  // cached in memory for its lifetime to avoid re-minting on every notify.
  async _pushToFcm(senderId, liveIds, m) {
    if (!this.env.FCM_SERVICE_ACCOUNT) return;
    let rows;
    try { rows = this.state.storage.sql.exec("SELECT token, device_id FROM fcm").toArray(); } catch { return; }
    if (!rows.length) return;
    let sa;
    try { sa = JSON.parse(this.env.FCM_SERVICE_ACCOUNT); } catch { return; }
    const live = new Set([senderId, ...liveIds]);
    try {
      const now = Date.now();
      if (!this._fcmToken || now >= this._fcmExp) {
        this._fcmToken = await getFcmAccessToken(sa);
        this._fcmExp = now + 3000 * 1000;   // ~50 min (token lasts 60)
      }
      const title = "Streamlined — incoming file";
      const body = '"' + (m.name || "a file") + '" from ' + (m.fromName || "a linked device");
      for (const row of rows) {
        if (live.has(row.device_id)) continue;
        const status = await sendFcm(this._fcmToken, sa.project_id, row.token, title, body);
        if (status === 404) this.state.storage.sql.exec("DELETE FROM fcm WHERE token = ?", row.token);
      }
    } catch { /* token/network failure — skip this round */ }
  }

  async webSocketClose(ws) { this._announceLeave(ws); }
  async webSocketError(ws) { this._announceLeave(ws); }
  _announceLeave(ws) {
    const att = ws.deserializeAttachment() || {};
    if (!att.id || att.role === "listener") return;   // listeners were never peers
    ws.serializeAttachment({});
    if (this._byId(att.id)) return;
    for (const pid of this._ids(att.id)) { const t = this._byId(pid); if (t) this._send(t, { type: "peer-left", id: att.id }); }
  }
}

const STUN = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" }
];

/* GET /turn -> short-lived ICE servers (STUN + Cloudflare TURN if configured). */
async function handleTurn(env) {
  const headers = { "content-type": "application/json", "access-control-allow-origin": "*" };
  if (!env.TURN_TOKEN_ID || !env.TURN_API_TOKEN) {
    return new Response(JSON.stringify({ iceServers: STUN }), { headers });
  }
  try {
    const r = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_TOKEN_ID}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${env.TURN_API_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ ttl: 86400 })
      }
    );
    if (!r.ok) return new Response(JSON.stringify({ iceServers: STUN, error: `turn ${r.status}` }), { headers });
    const data = await r.json();
    let ice = data.iceServers;
    if (!Array.isArray(ice)) ice = ice ? [ice] : [];
    return new Response(JSON.stringify({ iceServers: [...STUN, ...ice] }), { headers });
  } catch (e) {
    return new Response(JSON.stringify({ iceServers: STUN, error: String(e) }), { headers });
  }
}

/* Which requests count against the per-client budget, and under what key.
   Returns a string key to rate-limit by, or null to let the request through
   uncounted. Room-addressed requests (WebSocket joins, /subscribe,
   /fcm-register, /last-notify) are how a pairing code is guessed; /turn mints
   paid TURN credentials. The client address is in the cf-connecting-ip header. */
const ROOM_ID = /^[0-9a-f]{16}$/;
const ROOM_PATHS = new Set(["/subscribe", "/last-notify", "/fcm-register"]);
export function rateLimitKey(request, url) {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return null;                          // Cloudflare always sets it; absent only in local dev
  if (url.pathname === "/turn") return "turn:" + ip;   // own budget so TURN fetches don't eat into joins
  if (request.headers.get("Upgrade") === "websocket" || ROOM_PATHS.has(url.pathname)) return "room:" + ip;
  return null;                                   // the plain info page
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const key = rateLimitKey(request, url);
    if (key && env.RATE_LIMITER) {               // binding absent (e.g. older config) = no limit
      const { success } = await env.RATE_LIMITER.limit({ key });
      if (!success) return new Response("rate limited", { status: 429, headers: { ...CORS, "retry-after": "60" } });
    }

    if (url.pathname === "/turn") return handleTurn(env);

    // Push subscription endpoints are routed to the room's Durable Object.
    if (ROOM_PATHS.has(url.pathname)) {
      const room = url.searchParams.get("room") || "";
      if (!ROOM_ID.test(room) && request.method !== "OPTIONS") return refuse();
      const stub = env.SIGNALING_ROOM.get(env.SIGNALING_ROOM.idFromName(room));
      return stub.fetch(request);
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Streamlined signaling worker — connect via WebSocket with ?room=<id>", {
        status: 200, headers: { "content-type": "text/plain" }
      });
    }
    const room = url.searchParams.get("room") || "";
    if (!ROOM_ID.test(room)) return refuse();
    const stub = env.SIGNALING_ROOM.get(env.SIGNALING_ROOM.idFromName(room));
    return stub.fetch(request);
  }
};
