/* ====================================================================
   app.js — networking, transfer, history, rendering, and UI wiring.
   Messages travel over transport.js (WebRTC DataChannels, the signalling
   Worker as relay, BroadcastChannel between tabs of one browser).
   ==================================================================== */
import { $, $$, el, fmtBytes, fmtTime, fmtDuration, uid, escapeHtml, linkify, isGenericName, numberedName, bytesToB64, b64ToBytes } from "./util.js";
import { state, MAX_DEVICES, CHUNK } from "./state.js";
import { QR } from "./qr.js";
import { Crypto } from "./crypto.js";
import { Scanner } from "./scanner.js";
import { createTransport } from "./transport.js";
import { CONFIG, fetchIceServers, APP_VERSION, UPDATE_CONFIG, VAPID_PUBLIC, SITE_URL } from "./config.js";
import { Store } from "./store.js";
import { codeFromScan, cameraAvailable, makeQrReader } from "./scan.js";

/* ---------- persistence (device identity + settings are unencrypted;
              history is encrypted with the network key) ---------- */
function loadLocal() {
  try {
    const d = JSON.parse(localStorage.getItem("sl:device") || "null");
    state.device = d || { id: uid(), name: defaultDeviceName(), type: detectType() };
    delete state.device.banned;   // quarantine lasts one session; older builds saved it for good
    localStorage.setItem("sl:device", JSON.stringify(state.device));
    const s = JSON.parse(localStorage.getItem("sl:settings") || "null");
    if (s) Object.assign(state.settings, s);
  } catch {
    state.device = { id: uid(), name: defaultDeviceName(), type: detectType() };
  }
}
function saveDevice() { localStorage.setItem("sl:device", JSON.stringify(state.device)); }
function saveSettings() { localStorage.setItem("sl:settings", JSON.stringify(state.settings)); }

function detectType() {
  const ua = navigator.userAgent;
  if (/iPhone|Android.*Mobile|Windows Phone/.test(ua)) return "mobile";
  if (/iPad|Tablet|Android/.test(ua)) return "tablet";
  // iPadOS identifies itself as a Mac; a "Mac" with a multi-touch screen is an iPad
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return "tablet";
  if (/Macintosh|Mac OS/.test(ua)) return "laptop";
  return "desktop";
}
/* Judged from the device itself rather than the stored profile, which records
   whatever the device looked like the first time the app ever ran. */
function isHandheld() { const t = detectType(); return t === "mobile" || t === "tablet"; }
function defaultDeviceName() { const a = ["Swift","Quiet","Bright","Cobalt","Amber","Nimbus","Lunar","Coral"]; const t = detectType(); return a[Math.floor(Math.random() * a.length)] + " " + t.charAt(0).toUpperCase() + t.slice(1); }

async function saveHistory() {
  if (!state.network || !Crypto.ok) return;
  // "size permitting": if localStorage is full, shed the OLDEST stored file
  // copies one at a time and retry, so metadata always survives.
  for (;;) {
    try {
      const payload = JSON.stringify({ history: state.history, incidents: state.incidents });
      const enc = await Crypto.encrypt(state.network.key, new TextEncoder().encode(payload));
      localStorage.setItem("sl:hist:" + state.network.id, JSON.stringify(enc));
      return;
    } catch (e) {
      const withBlobs = state.history.filter((h) => h.blobB64);
      if (!withBlobs.length) { console.warn("history save failed", e); return; }
      withBlobs[withBlobs.length - 1].blobB64 = null;
    }
  }
}
async function loadHistory() {
  if (!state.network || !Crypto.ok) return;
  try {
    const raw = localStorage.getItem("sl:hist:" + state.network.id);
    if (!raw) { state.history = []; state.incidents = []; return; }
    const { iv, ct } = JSON.parse(raw);
    const pt = await Crypto.decrypt(state.network.key, iv, ct);
    const obj = JSON.parse(new TextDecoder().decode(pt));
    state.history = obj.history || [];
    state.incidents = obj.incidents || [];
  } catch (e) { console.warn("history load failed", e); state.history = []; state.incidents = []; }
}

/* ====================================================================
   TRANSPORT — BroadcastChannel (fallback: localStorage event bus)
   Every payload that carries file data is already AES-GCM ciphertext.
   ==================================================================== */
/* Transport facade — delegates to the active WebRTC (or BroadcastChannel
   fallback) instance created in startNetwork. The rest of the app keeps
   calling Transport.send / .stop exactly as before. */
const Transport = {
  active: null,
  async start(room) {
    const iceServers = await fetchIceServers();   // STUN + short-lived TURN from the Worker
    this.active = createTransport({
      selfId: state.device.id,
      room,
      signalingUrl: CONFIG.signalingUrl,
      iceServers,
      onMessage: handleMessage,
      onBinary: onBinaryFrame,
      onOpen: onPeerOpen,
      onClose: onPeerClose,
      onLive: (live) => { renderNetPill(); if (live) onResume(); }
    });
    this.active.start();
  },
  send(msg) { if (this.active) this.active.send(msg); },
  notifyAll(msg) { if (this.active) this.active.notifyAll(msg); },
  sendRaw(peerId, buf) { return this.active ? this.active.sendRaw(peerId, buf) : false; },
  isLive() { return this.active ? this.active.isLive() : false; },
  resume() { if (this.active) this.active.resume(); },
  bufferedAmount(peerId) { return this.active ? this.active.bufferedAmount(peerId) : 0; },
  route(peerId) { return this.active ? this.active.route(peerId) : Promise.resolve(null); },
  stop() { if (this.active) { this.active.stop(); this.active = null; } }
};

/* What path ICE chose for each peer ("direct", "relay" or "local"), shown in
   the board's Route column. shortcut: read once when the link opens; ICE can
   switch paths mid-session, so re-read on heartbeat if that ever matters. */
const peerRoute = new Map();

/* Presence is link-driven: greet a peer when its channel opens, drop it
   when the channel closes. (peerId === null means "announce broadly",
   used by the BroadcastChannel backend.) */
function selfDevice() {
  const d = { id: state.device.id, name: state.device.name, type: state.device.type };
  if (state.network && state.network.pub) {   // session-key handshake, signed by the device identity
    d.pk = state.network.pub; d.ik = state.identity.pub; d.sig = state.network.sig;
  }
  return d;
}

/* One identity per install, kept in IndexedDB; the private half can't be read back out. */
let identityReady = null;
async function loadIdentity() {
  try {
    const saved = await Store.getMeta("identity");
    if (saved && saved.privateKey && saved.pub) return saved;
    const fresh = await Crypto.newIdentity();
    await Store.putMeta("identity", fresh);
    return fresh;
  } catch {
    // shortcut: no IndexedDB (some private modes) means a new identity each launch, so peers must re-confirm
    return Crypto.newIdentity();
  }
}

function onPeerOpen(peerId) {
  const dev = selfDevice();
  if (peerId) Transport.send({ type: "hello", _to: peerId, device: dev });
  else Transport.send({ type: "hello", device: dev });
  if (peerId) Transport.route(peerId).then((r) => { if (r) { peerRoute.set(peerId, r); renderDevices(); renderTransfers(); } });
}
function onPeerClose(peerId) {
  // link dropped ≠ unlinked: keep the device in the roster, just mark Offline
  const d = state.devices.get(peerId);
  if (d && !d.me) { d.online = false; renderDevices(); renderTargets(); }
}

/* ====================================================================
   NETWORKING — create / join / presence
   ==================================================================== */
// 32-symbol alphabet divides 256 evenly, so byte % 32 has no modulo bias.
function randomCode() { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => A[b % 32]).join(""); }

async function startNetwork(code) {
  if (!Crypto.ok) { toast("danger", "Encryption unavailable", "Run via http://localhost — see README."); return false; }
  code = code.toUpperCase();
  if (state.network && state.network.code === code) { renderAll(); return true; } // already on it
  const id = (await Crypto.sha256hex("streamlined:" + code)).slice(0, 16);
  const key = await Crypto.deriveKey(code);           // history scrambling only: the code sits in localStorage beside it
  // Throwaway keypair for this session. Peers swap public halves on greeting
  // and derive a per-pair key, so traffic stays unreadable later even if the
  // pairing code leaks. The private half never leaves this device.
  const keys = await Crypto.newSessionKeys();
  const pub = await Crypto.exportPublic(keys);
  // The device's lasting identity vouches for this session's key.
  state.identity = await (identityReady ||= loadIdentity());   // one shared load: two calls must not mint two identities
  const sig = await Crypto.signSession(state.identity, code, state.device.id, pub);
  if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; } // clean up any prior network
  Transport.stop();
  state.network = { code, id, key, keys, pub, sig };
  await Transport.start(id);        // fetches ICE servers, then connects; peers greeted on link open
  await loadHistory();
  state.devices.clear();   // drop any previous network's roster from the UI
  state.devices.set(state.device.id, { ...state.device, lastSeen: Date.now(), online: true, banned: false, me: true });
  loadRoster();            // restore paired devices (shown Offline until they reappear)
  graceUntil = Date.now() + PRESENCE_TIMEOUT_MS;   // give peers time to answer before judging
  presenceTimer = setInterval(heartbeat, 4000);
  // Hand the active room to the desktop background helper so it can keep
  // receiving "incoming file" notices (and show native notifications) even
  // after the window is closed to the tray and the webview is gone.
  // remember the network so this device re-links automatically on next launch
  try { localStorage.setItem("sl:lastCode", code); } catch { /* private mode */ }
  if (detectShell() === "tauri") {
    tauriInvoke("set_active_room", { info: { signalingUrl: CONFIG.signalingUrl, room: id, code, selfId: state.device.id } });
    // Autostart boot (--hidden): once the helper holds the room, close the
    // window so only the minimal tray helper stays resident.
    retireIfHiddenBoot();
  } else if (detectShell() === "web") {
    subscribePush();   // register this room for closed-app web-push (if already permitted)
  } else if (detectShell() === "capacitor") {
    registerFcm();     // register this room for native Android FCM (if permitted + configured)
  }
  renderAll();
  return true;
}
const PRESENCE_TIMEOUT_MS = 20000;   // ~5 missed pings before a peer reads Offline
let graceUntil = 0;                  // suppress offline-marking right after we resume

function sendPing() {
  if (!state.network) return;
  Transport.send({ type: "ping", device: selfDevice() });
}
function heartbeat() {
  if (!state.network) return;
  renderNetPill();     // reflect the live socket state as it changes
  sendPing();
  const now = Date.now();
  if (now < graceUntil) return;      // just woke up — peers haven't had a chance to answer yet
  let changed = false;
  // silent peers go Offline but STAY in the roster — pairing is permanent
  // until the user leaves the network or removes the app.
  for (const [, d] of state.devices) { if (!d.me && d.online && now - d.lastSeen > PRESENCE_TIMEOUT_MS) { d.online = false; changed = true; } }
  if (changed) { renderDevices(); renderTargets(); }
}

/* Phones freeze JS timers while the app is backgrounded, so neither side sends
   pings and BOTH wrongly conclude the other is gone. On resume: ping at once,
   re-announce ourselves, and hold off marking anyone offline for one window. */
function onResume() {
  if (!state.network) return;
  graceUntil = Date.now() + PRESENCE_TIMEOUT_MS;
  // The socket is usually dead after the OS suspends the app; reconnect first,
  // otherwise these announcements go into a closed connection.
  Transport.resume();
  renderNetPill();
  sendPing();
  Transport.send({ type: "hello", device: selfDevice() });
}
let presenceTimer = null;

/* A sign-in (--hidden) boot only needs the webview long enough to hand the room
   to the tray helper; after that it closes itself to free the memory. The
   native side answers "yes" exactly once per process, so a window the user
   later opens from the tray is never sent back. */
function retireIfHiddenBoot() {
  if (detectShell() !== "tauri" || window.__slRetired) return;
  window.__slRetired = true;
  tauriInvoke("launch_hidden").then((h) => { if (h) tauriInvoke("retire_to_tray"); }).catch(() => {});
}

function leaveNetwork() {
  if (presenceTimer) clearInterval(presenceTimer);
  Transport.send({ type: "bye", device: { id: state.device.id } });
  if (detectShell() === "tauri") tauriInvoke("clear_active_room");
  try {
    localStorage.removeItem("sl:lastCode");
    if (state.network) localStorage.removeItem(rosterKey(state.network.id));   // manual unlink forgets the roster
  } catch { /* ignore */ }
  state.clip = { text: "", ts: 0, fromName: "" };
  $("#clipInput").value = "";
  renderClipView(false);
  Transport.stop();
  state.network = null; state.devices.clear(); state.transfers.clear(); state.incoming.clear();
  state.outbox = []; state.partials.clear();
  state.history = []; state.incidents = [];
  renderAll();
  toast("good", "Left network", "This device is no longer linked.");
}

function registerDevice(d) {
  if (!d || d.id === state.device.id) return;
  // A peer writes its own profile, so take only the fields a profile has: a spread
  // let it set our local flags (verified, me, pinnedIk...) on itself.
  d = { id: d.id, name: d.name, type: Object.hasOwn(DEVICE_ICONS, d.type) ? d.type : "desktop", pk: d.pk, ik: d.ik, sig: d.sig };
  const known = state.devices.has(d.id);
  if (!known && countActive() >= MAX_DEVICES) { return; } // network full — ignore
  const prev = state.devices.get(d.id) || {};
  const wasOnline = !!prev.online;
  const next = { ...prev, ...d, lastSeen: Date.now(), online: true, banned: prev.banned || false };
  // A new session key (peer restarted) voids the old pair key until it checks out.
  if (d.pk !== prev.pk) Object.assign(next, { sessionKey: null, verified: false, digits: null, digitsFor: null, identityChanged: false, rejected: false });
  state.devices.set(d.id, next);
  if (d.pk && prev.pk !== d.pk) establishSession(d.id, d);
  if (!known || prev.name !== d.name || prev.type !== d.type) saveRoster();
  if (!known || !wasOnline || d.pk !== prev.pk) { renderDevices(); renderTargets(); flushOutbox(); }
}
function countActive() { return state.devices.size; }

/* Work out the key this pair will use, once the peer's identity has signed it.
   A pair is usable only after a person confirmed its digits once (pinnedIk). */
async function establishSession(peerId, peer) {
  if (!state.network || !state.network.keys) return;
  const { code } = state.network;
  try {
    // Unsigned (pre-1.5.1 peer) or forged: no key at all, so nothing transfers.
    if (!peer.ik || !await Crypto.verifySession(peer.ik, peer.sig, code, peerId, peer.pk)) {
      console.warn("session key from " + peerId + " is not signed by its identity");
      return;
    }
    const [sessionKey, digits] = await Promise.all([
      Crypto.deriveSessionKey(state.network.keys.privateKey, peer.pk, code, state.device.id, peerId),
      Crypto.pairDigits(state.identity.pub, peer.ik, code)
    ]);
    const d = state.devices.get(peerId);
    if (!d || d.pk !== peer.pk) return;   // superseded while we worked
    d.sessionKey = sessionKey;
    d.digits = digits;
    d.digitsFor = peer.ik;   // the identity those digits vouch for; d.ik follows every ping
    d.verified = !!d.pinnedIk && d.pinnedIk === peer.ik;
    d.rejected = !d.verified && rejectedIdentities.has(peer.ik);
    if (d.rejected) d.digits = null;   // already said no this session: don't ask again
    d.identityChanged = !d.rejected && !!d.pinnedIk && d.pinnedIk !== peer.ik;
    if (d.identityChanged) toast("danger", "Device identity changed",
      d.name + " is presenting a different identity. Nothing transfers until you compare the code on both devices again.");
    renderDevices(); renderTargets();
    if (d.verified) onConfirmed(d);
  } catch (e) { console.warn("session key exchange failed", e); }
}

/* A device just became usable: drain the queue and swap clipboards. */
function onConfirmed(d) {
  flushOutbox();
  if (state.clip.text) sendClip([d.id]);
  const held = d.pendingClip;
  d.pendingClip = null;
  if (held) onClip(held);
}

function keyForPeer(peerId) {
  const d = state.devices.get(peerId);
  return d && d.verified ? d.sessionKey : null;
}

function canSendTo(d) { return !d.me && !d.banned && d.online && d.verified; }

/* The person compared the six digits on both screens. */
function confirmPair(peerId, match) {
  const d = state.devices.get(peerId);
  if (!d || !d.digitsFor) return;
  if (match) {
    Object.assign(d, { pinnedIk: d.digitsFor, verified: !!d.sessionKey, identityChanged: false });
    saveRoster(); renderDevices(); renderTargets();
    if (d.verified) onConfirmed(d);
    toast("good", "Device confirmed", d.name + " can send and receive now.");
    return;
  }
  // Deleting the device didn't hold: its next ping re-added it and asked again.
  rejectedIdentities.add(d.digitsFor);
  Object.assign(d, { rejected: true, digits: null, verified: false, identityChanged: false });
  renderDevices(); renderTargets();
  toast("danger", "Codes didn't match", "Something may be relaying the connection to " + d.name +
    ". Nothing will transfer with it. Restart the app to compare again, or link again from a code or QR you made yourself.");
}
// Identities the person said didn't match; until restart, so a mis-tap can be undone.
const rejectedIdentities = new Set();

/* ---- persistent roster: paired devices stay linked (listed) across
        restarts and offline periods, until the user leaves the network ---- */
function rosterKey(netId) { return "sl:roster:" + netId; }
function saveRoster() {
  if (!state.network) return;
  const list = [...state.devices.values()].filter((d) => !d.me)
    .map((d) => ({ id: d.id, name: d.name, type: d.type, pinnedIk: d.pinnedIk }));
  try { localStorage.setItem(rosterKey(state.network.id), JSON.stringify(list)); } catch { /* ignore */ }
}
function loadRoster() {
  if (!state.network) return;
  try {
    const list = JSON.parse(localStorage.getItem(rosterKey(state.network.id)) || "[]");
    for (const d of list) {
      if (d && d.id && !state.devices.has(d.id)) state.devices.set(d.id, { ...d, banned: false, online: false, lastSeen: 0 });
    }
  } catch { /* ignore */ }
}

/* ====================================================================
   MESSAGE HANDLING
   ==================================================================== */
async function handleMessage(msg) {
  switch (msg.type) {
    case "hello":
      registerDevice(msg.device);
      // respond so the newcomer learns about us
      Transport.send({ type: "welcome", _to: msg.device.id, device: selfDevice() });
      break;
    case "welcome":
    case "ping":
      registerDevice(msg.device);
      break;
    case "bye": {
      // an explicit "bye" means the device chose to leave — unlink it fully
      const dv = msg.device && state.devices.get(msg.device.id);
      if (dv && !dv.me) { state.devices.delete(msg.device.id); saveRoster(); renderDevices(); renderTargets(); }
      break;
    }
    case "notify":      onNotify(msg); break;
    case "clip":        onClip(msg); break;
    case "offer":       await onOffer(msg); break;
    case "accept":      onAccept(msg); break;
    case "decline":     onDecline(msg); break;
    case "chunk":       await onChunk(msg); break;
    case "complete":    await onComplete(msg); break;
    case "received":    if (state.transfers.get(msg.tid)?.to === msg._from) markDelivered(msg.tid); break;
  }
}

function markBanned(deviceId) {
  const d = state.devices.get(deviceId);
  if (d) { d.banned = true; saveRoster(); }
  if (deviceId === state.device.id) {
    state.device.banned = true;
    toast("danger", "Device quarantined", "This device attempted to send blocked content and is blocked from sending until the app restarts.");
  }
  renderDevices(); renderTargets();
}

/* ====================================================================
   SENDING
   ==================================================================== */
function linkedIds(targetId) {
  const ids = [...state.devices.values()].filter((d) => !d.me && !d.banned).map((d) => d.id);
  return targetId && targetId !== "*" ? ids.filter((id) => id === targetId) : ids;
}

/* Files are waiting but nobody is reachable as a peer — which is exactly the
   state of a desktop resting in its tray helper, or a phone with the app
   closed. Those are the devices the alert exists for, so queueing must send
   it: both queue paths used to skip it, so a file sent to a tray-only desktop
   sat there silently and nothing ever prompted anyone to open the app.
   One alert covers a whole batch rather than one per file. */
function announceQueued(files, targetId) {
  if (!files.length) return;
  const name = files.length > 1 ? files[0].name + " + " + (files.length - 1) + " more" : files[0].name;
  Transport.notifyAll({
    type: "notify", name,
    size: files.reduce((n, f) => n + (f.size || 0), 0),
    mime: files[0].type || "application/octet-stream",
    fromName: state.device.name, toIds: linkedIds(targetId), queued: true
  });
}

async function sendSelected() {
  if (state.device.banned) { toast("danger", "Quarantined", "This device is blocked from sending."); return; }
  const files = state.selected.slice();
  if (!files.length) return;
  const targetId = sendTarget;
  if (!targetId) {
    // no device online right now — queue locally and auto-send on reconnect
    state.selected = []; renderSelected();
    announceQueued(files, "*");
    for (const f of files) state.outbox.push({ id: uid(), file: f, ts: Date.now(), notified: true });
    renderTransfers();
    toast("info", "Queued", files.length + " file" + (files.length > 1 ? "s are" : " is") + " waiting. Your other devices have been alerted — sending starts as soon as one opens Streamlined.");
    return;
  }
  state.selected = []; renderSelected();
  for (const file of files) await sendOneFile(file, targetId);
}

// Fires when a device comes online: drain the offline queue to every
// currently-online device. Files live in memory only, so the queue does not
// survive an app restart (noted in the queued row's status text).
function flushOutbox() {
  if (!state.outbox.length) return;
  // Only drain once somebody can actually receive, otherwise sendOneFile just
  // re-queues each item and we churn (and spam toasts).
  if (![...state.devices.values()].some(canSendTo)) return;
  const items = state.outbox.splice(0);
  renderTransfers();
  toast("good", "Device online", "Sending " + items.length + " queued file" + (items.length > 1 ? "s" : "") + "…");
  (async () => { for (const it of items) await sendOneFile(it.file, "*", { notified: !!it.notified }); })();
}

async function sendOneFile(file, targetId, opts) {
  // 1) SCAN PLAINTEXT BEFORE ENCRYPTION
  const verdict = await Scanner.scan(file);
  if (!verdict.allowed) {
    logIncident(file, verdict, state.device.id);
    // Quarantine is local only: a network-wide "ban" message let any room
    // member silence any other device, with no way to undo it.
    markBanned(state.device.id);
    return;
  }
  // Only ONLINE devices can receive. Sending to an offline peer produced an
  // offer nobody answered and a record wedged at "sending" forever.
  const targets = targetId === "*"
    ? [...state.devices.values()].filter(canSendTo).map((d) => d.id)
    : [targetId].filter((id) => { const d = state.devices.get(id); return d && canSendTo(d); });
  const alreadyAnnounced = !!(opts && opts.notified);
  const announce = (toIds) => Transport.notifyAll({
    type: "notify", name: file.name, size: file.size,
    mime: file.type || "application/octet-stream", fromName: state.device.name, toIds
  });

  if (!targets.length) {
    // The chosen device dropped offline between picking it and sending. Alert
    // it anyway (see announceQueued) and hold the file until it is back.
    if (!alreadyAnnounced) announceQueued([file], targetId);
    // Re-queue instead of dropping the file on the floor.
    state.outbox.push({ id: uid(), file, ts: Date.now(), notified: true });
    renderTransfers();
    toast("warn", "Waiting for a device", '"' + file.name + '" is queued. Your other devices have been alerted — it sends as soon as one opens Streamlined.');
    return;
  }

  // Tell every paired device a file is entering the network so they can surface
  // a notification. notifyAll crosses both P2P and the signaling socket, so even
  // a device sitting in its minimal tray helper (no P2P) gets alerted. The
  // transport drops our own echo, so the sender is never notified. A file that
  // was announced when it was queued is not announced a second time.
  if (!alreadyAnnounced) announce(targets);

  for (const to of targets) {
    const tid = uid();
    const rec = { id: tid, name: file.name, size: file.size, type: file.type || "application/octet-stream", dir: "sent", peer: deviceName(to), to, ts: Date.now(), sent: 0, progress: 0, status: "awaiting", scan: verdict.skipped ? "unscanned" : "clean" };
    rec._buffer = file;                       // set BEFORE the offer goes out
    state.transfers.set(tid, rec);
    // An offer nobody answers must not hang forever — time it out so the row
    // becomes retryable instead of a permanent ghost.
    rec._offerTimer = setTimeout(() => failTransfer(tid, "No response from " + rec.peer), OFFER_TIMEOUT_MS);
    renderTransfers();
    Transport.send({ type: "offer", _to: to, tid, fid: fileId(file), name: rec.name, size: rec.size, mime: rec.type });
  }
}

/* ====================================================================
   BINARY WIRE FORMAT (v2)
   --------------------------------------------------------------------
   [uint32 LE header length][UTF-8 JSON header][raw ciphertext]

   File payloads used to be base64'd into a JSON message, which inflated every
   byte by a third and forced two extra copies. The header stays JSON (it is
   tiny and easy to evolve); the ciphertext rides as raw bytes. Receivers
   advertise support in their "accept", so a device on an older build simply
   keeps getting the legacy JSON chunks.
   ==================================================================== */
function encodeFrame(header, payload) {
  const hdr = new TextEncoder().encode(JSON.stringify(header));
  const buf = new ArrayBuffer(4 + hdr.length + payload.length);
  new DataView(buf).setUint32(0, hdr.length, true);
  const u8 = new Uint8Array(buf);
  u8.set(hdr, 4);
  u8.set(payload, 4 + hdr.length);
  return buf;
}
function decodeFrame(buf) {
  if (!buf || buf.byteLength < 5) return null;
  const hlen = new DataView(buf).getUint32(0, true);
  if (hlen <= 0 || 4 + hlen > buf.byteLength) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hlen)));
    return { header, payload: new Uint8Array(buf, 4 + hlen) };
  } catch { return null; }
}

// Stable per-file identity so a retry can pick up where it left off.
function fileId(file) {
  return [file.name, file.size, file.lastModified || 0].join("|");
}

const OFFER_TIMEOUT_MS = 30000;
const YIELD_EVERY = 8;

/* Smoothed throughput per transfer, sampled at most twice a second so a single
   slow chunk doesn't make the readout jump around. */
function noteProgress(rec, done) {
  const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
  if (!rec._spAt) { rec._spAt = now; rec._spBytes = done; return; }
  const dt = now - rec._spAt;
  if (dt < 500) return;
  const inst = ((done - rec._spBytes) * 1000) / dt;
  rec.speed = rec.speed ? rec.speed * 0.6 + inst * 0.4 : inst;
  rec._spAt = now; rec._spBytes = done;
}
function rateText(t) {
  if (!t.speed || t.speed <= 0) return "";
  const left = Math.max(0, (t.size || 0) - (t.dir === "sent" ? (t.sent || 0) : Math.round(((t.progress || 0) / 100) * (t.size || 0))));
  const eta = left / t.speed;
  return fmtBytes(t.speed) + "/s" + (eta > 1 && isFinite(eta) ? " · " + fmtDuration(eta) + " left" : "");
}          // repaint roughly every 256 KB of payload

// Mark a send as failed but KEEP the file in memory so "Retry" can resend it.
function failTransfer(tid, reason) {
  const rec = state.transfers.get(tid);
  if (!rec || rec.status === "done" || rec.status === "blocked") return;
  clearTimeout(rec._offerTimer); clearTimeout(rec._ackTimer);
  rec.status = "failed"; rec.confirming = false;
  rec.error = reason || "Transfer failed";
  renderTransfers();
}

async function onAccept(msg) {
  const rec = state.transfers.get(msg.tid);
  if (!rec || rec.dir !== "sent") return;
  clearTimeout(rec._offerTimer);
  rec.bin = !!msg.bin;                                   // receiver understands binary frames
  rec.resumeFrom = Math.max(0, Math.min(msg.resumeFrom || 0, rec.size));
  if (rec.resumeFrom) toast("info", "Resuming", '"' + rec.name + '" continues from ' + fmtBytes(rec.resumeFrom) + ".");
  await streamFile(rec);
}
function onDecline(msg) {
  const rec = state.transfers.get(msg.tid);
  if (!rec) return;
  // A reason means the receiver gave up mid-transfer: keep it retryable.
  if (msg.reason && (rec.status === "sending" || rec.status === "awaiting")) { failTransfer(msg.tid, String(msg.reason)); return; }
  rec.status = "declined"; renderTransfers();
  toast("warn", "Declined", '"' + rec.name + '" was declined by ' + rec.peer + ".");
  setTimeout(() => { state.transfers.delete(msg.tid); renderTransfers(); }, 2500);
}

async function streamFile(rec) {
  const file = rec._buffer;
  if (!file) return;
  const total = file.size, key = keyForPeer(rec.to);   // per-pair session key
  if (!key) throw new Error("No encryption key for " + rec.peer);
  let offset = rec.resumeFrom || 0, yielded = 0;
  rec.status = "sending";
  renderTransfers();   // the receiver accepted: flip the status cell once; progress after this is patched in place
  try {
    while (offset < total) {
      const slice = file.slice(offset, offset + CHUNK);
      const buf = new Uint8Array(await slice.arrayBuffer());
      // backpressure: don't outrun the DataChannel's send buffer
      while (Transport.bufferedAmount(rec.to) > 4 * 1024 * 1024) await new Promise((r) => setTimeout(r, 20));
      // If the peer vanishes mid-stream, stop instead of "sending" into a void
      // at 100% while nothing arrives.
      const peer = state.devices.get(rec.to);
      if (!peer || !peer.online) throw new Error("Lost connection to " + rec.peer);
      if (rec.status !== "sending") throw new Error(rec.error || "Stopped");   // receiver gave up
      if (rec.bin) {
        const { iv, ct } = await Crypto.encryptRaw(key, buf);
        const frame = encodeFrame({ t: "c", tid: rec.id, off: offset, total, iv: bytesToB64(iv) }, ct);
        if (!Transport.sendRaw(rec.to, frame)) throw new Error("Lost connection to " + rec.peer);
      } else {
        const { iv, ct } = await Crypto.encrypt(key, buf);
        Transport.send({ type: "chunk", _to: rec.to, tid: rec.id, iv, ct, off: offset, total });
      }
      offset += buf.length;
      rec.sent = offset; rec.progress = Math.round((offset / total) * 100);
      noteProgress(rec, offset);
      queueProgress(rec.id);
      // Yield to the UI every few chunks instead of every one: browsers clamp
      // nested setTimeout(0) to ~4 ms, so per-chunk yielding was costing more
      // time than the encryption and the send combined.
      if ((++yielded % YIELD_EVERY) === 0) await new Promise((r) => setTimeout(r, 0));
    }
    Transport.send({ type: "complete", _to: rec.to, tid: rec.id, name: rec.name, size: rec.size, mime: rec.type });
    // Not "Delivered" until the receiver has rebuilt and scanned it: a block or a
    // bad reassembly comes back as a decline. 1.5.0 receivers never answer, so
    // silence eventually counts as delivered.
    rec.confirming = true; renderTransfers();
    rec._ackTimer = setTimeout(() => markDelivered(rec.id), RECEIPT_WAIT_MS);
  } catch (e) {
    // keep _buffer so the row's Retry button can resend without re-picking
    console.warn("send failed", e);
    failTransfer(rec.id, e && e.message ? e.message : "Transfer failed");
    toast("danger", "Transfer failed", rec.name);
  }
}

const RECEIPT_WAIT_MS = 60_000;

function markDelivered(tid) {
  const rec = state.transfers.get(tid);
  if (!rec || rec.dir !== "sent" || rec.status !== "sending" || !rec.confirming) return;
  clearTimeout(rec._ackTimer);
  // Leaves the live board at once; its history row flips in as "Delivered", keeping the route.
  rec.status = "done"; rec.progress = 100; rec._buffer = null;
  state.transfers.delete(rec.id); renderTransfers();
  addHistory({ name: rec.name, size: rec.size, type: rec.type, dir: "sent", peer: rec.peer, status: "sent", scan: rec.scan, route: peerRoute.get(rec.to) });
  chime();
}

/* ====================================================================
   RECEIVING
   ==================================================================== */
function isTrusted(id) { return (state.settings.trusted || []).includes(id); }
function setTrusted(id, on) {
  const list = state.settings.trusted || [];
  state.settings.trusted = on ? [...new Set([...list, id])] : list.filter((x) => x !== id);
  saveSettings(); renderDevices();
}

async function onOffer(msg) {
  if (state.device.banned) return;
  const from = state.devices.get(msg._from);
  if (!from || !from.verified) {
    Transport.send({ type: "decline", _to: msg._from, tid: msg.tid, reason: "The receiving device hasn't confirmed this device's code yet" });
    return;
  }
  const meta = { tid: msg.tid, fid: msg.fid || null, name: msg.name, size: msg.size, mime: msg.mime, from: msg._from };
  // Global auto-accept, or this one device marked as trusted.
  if (state.settings.autoAccept || isTrusted(msg._from)) { acceptOffer(meta); return; }
  state.pendingOffers.set(msg.tid, meta);
  // Only one prompt fits on screen. A second offer used to overwrite the first,
  // which then could never be accepted or declined - it just timed out on the
  // sender. Extra offers now wait their turn.
  if (!currentOffer) showIncomingPrompt(meta);
}
// A sender that dies mid-transfer used to leave the receiver stuck at a
// partial percentage forever, pinning every received chunk in memory. Each
// incoming file now carries a watchdog that is refreshed on every chunk.
const RECEIVE_STALL_MS = 45000;
function armReceiveWatchdog(tid) {
  const inc = state.incoming.get(tid);
  if (!inc) return;
  clearTimeout(inc._stall);
  inc._stall = setTimeout(() => {
    if (!state.incoming.has(tid)) return;
    tellSenderFailed(tid, "The receiving device stopped waiting");
    stashPartial(tid);                    // keep bytes so a retry can resume
    state.incoming.delete(tid);
    failTransfer(tid, "Sender stopped responding");
    finishDownloadBox(tid, "failed");
  }, RECEIVE_STALL_MS);
}
function clearReceiveWatchdog(tid) {
  const inc = state.incoming.get(tid);
  if (inc) clearTimeout(inc._stall);
}

function acceptOffer(meta) {
  // Reuse anything already received for this same file, so an interrupted
  // transfer continues instead of starting from zero.
  const part = meta.fid ? state.partials.get(meta.fid) : null;
  state.incoming.set(meta.tid, {
    meta,
    fid: meta.fid || null,
    blob: part ? part.blob : null,        // bytes already folded to disk-backed storage
    pending: [],
    pendingBytes: 0,
    ordered: part ? part.ordered !== false : true,
    received: part ? part.received : 0
  });
  const rec = { id: meta.tid, name: meta.name, size: meta.size, type: meta.mime, dir: "received", peer: deviceName(meta.from), from: meta.from, ts: Date.now(), progress: 0, status: "receiving", scan: "clean" };
  state.transfers.set(meta.tid, rec); renderTransfers();
  showDownloadBox(rec);
  armReceiveWatchdog(meta.tid);
  Transport.send({
    type: "accept", _to: meta.from, tid: meta.tid,
    bin: 1,                                   // this build understands binary frames
    resumeFrom: (part ? part.received : 0)
  });
}

/* ---- floating, dismissible download progress box (one per incoming file) ---- */
function showDownloadBox(rec) {
  const box = el("div", "dlbox");
  box.dataset.tid = rec.id;
  box.innerHTML =
    '<div class="dl-head"><span class="dl-name">' + escapeHtml(rec.name) + '</span>' +
    '<button class="x-btn dl-x" aria-label="Dismiss download notification">' + X_ICON + '</button></div>' +
    '<div class="bar"><i style="width:0%"></i></div>' +
    '<div class="dl-sub">Receiving · <span class="dl-pct">0%</span></div>';
  box.querySelector(".dl-x").onclick = () => box.remove();   // dismiss the box; the transfer continues
  $("#dlboxes").appendChild(box);
}
function finishDownloadBox(tid, status) {
  const box = document.querySelector('.dlbox[data-tid="' + CSS.escape(tid) + '"]');
  if (!box) return;
  const bar = box.querySelector(".bar > i"), sub = box.querySelector(".dl-sub");
  if (status === "done") {
    if (bar) bar.style.width = "100%";
    if (sub) sub.textContent = "Complete";
    setTimeout(() => { box.style.opacity = "0"; box.style.transition = "opacity .3s"; setTimeout(() => box.remove(), 300); }, 2200);
  } else {
    if (bar) { bar.style.width = "100%"; bar.style.background = "var(--danger)"; }
    if (sub) sub.textContent = status === "blocked" ? "Blocked by content safety" : "Failed";
    setTimeout(() => box.remove(), 3500);
  }
}
function declineOffer(meta) { Transport.send({ type: "decline", _to: meta.from, tid: meta.tid }); }

/* Keep what we already have so a retry can resume rather than restart. */
function stashPartial(tid) {
  const inc = state.incoming.get(tid);
  if (!inc || !inc.fid || inc.received <= 0) return;
  flushPending(inc);                       // fold before parking it
  state.partials.set(inc.fid, { blob: inc.blob, received: inc.received, ordered: inc.ordered });
}

/* Incoming bytes are folded into a Blob every few megabytes instead of being
   kept as thousands of live typed arrays. Browsers back large Blobs with disk,
   so a big file no longer has to fit in RAM — which is what previously made a
   long video able to take the whole tab down. Chunks arrive in order on an
   ordered DataChannel; if that assumption is ever violated we keep the old
   buffer-everything-and-sort path for that transfer. */
const FLUSH_BYTES = 4 * 1024 * 1024;

function flushPending(inc) {
  if (!inc.ordered || !inc.pending.length) return;
  const parts = inc.pending.map((c) => c.bytes);
  inc.blob = inc.blob ? new Blob([inc.blob, ...parts]) : new Blob(parts);
  inc.pending = [];
  inc.pendingBytes = 0;
}

/* Collapse whatever we hold into one Blob, whatever path we took. */
function finalizeIncoming(inc, mime) {
  const type = mime || "application/octet-stream";
  if (!inc.ordered) {
    const sorted = inc.pending.slice().sort((a, b) => a.off - b.off).map((c) => c.bytes);
    return inc.blob ? new Blob([inc.blob, ...sorted], { type }) : new Blob(sorted, { type });
  }
  flushPending(inc);
  return inc.blob ? new Blob([inc.blob], { type }) : new Blob([], { type });
}

function ingestChunk(tid, off, bytes, total) {
  const inc = state.incoming.get(tid);
  if (!inc) return;
  if (off !== inc.received) inc.ordered = false;   // out of order: stay on the safe path
  inc.pending.push({ off, bytes });
  inc.pendingBytes += bytes.length;
  inc.received += bytes.length;
  if (inc.ordered && inc.pendingBytes >= FLUSH_BYTES) flushPending(inc);
  armReceiveWatchdog(tid);   // progress means the sender is alive
  const rec = state.transfers.get(tid);
  if (rec && total) {
    rec.progress = Math.min(100, Math.round((inc.received / total) * 100));
    noteProgress(rec, inc.received);
    queueProgress(tid);
  }
}

/* The sender can't see a receive fail; without this it streamed on and then
   reported "Complete" for a file that never arrived. */
function tellSenderFailed(tid, reason) {
  const inc = state.incoming.get(tid);
  if (inc) Transport.send({ type: "decline", _to: inc.meta.from, tid, reason });
}

function failReceive(tid, e) {
  console.warn("receive failed", e);
  tellSenderFailed(tid, "The receiving device couldn't decrypt it");
  stashPartial(tid);
  state.incoming.delete(tid);
  failTransfer(tid, "Could not decrypt — transfer aborted");
  finishDownloadBox(tid, "failed");
}

/* Each frame is decrypted asynchronously, while the sender's "complete" needs
   no decryption, so it could overtake the last chunks and finalize a file
   without its tail. Chunks now run one after another on a per-transfer chain,
   which onComplete waits for. Only the device that offered the file counts. */
function queueChunk(tid, from, work) {
  const inc = state.incoming.get(tid);
  if (!inc || inc.meta.from !== from || !state.network) return;
  inc.chain = (inc.chain || Promise.resolve()).then(async () => {
    if (state.incoming.get(tid) !== inc) return;   // failed or finished meanwhile
    try { const [off, bytes, total] = await work(); ingestChunk(tid, off, bytes, total); }
    catch (e) { failReceive(tid, e); }
  });
}

/* Binary payload frames (v2 wire format). */
function onBinaryFrame(peerId, buf) {
  const f = decodeFrame(buf);
  if (!f || !f.header || f.header.t !== "c") return;
  const { tid, off, total, iv } = f.header;
  queueChunk(tid, peerId, async () => [off, await Crypto.decryptRaw(keyForPeer(peerId), b64ToBytes(iv), f.payload), total]);
}

/* Legacy JSON+base64 chunks, still accepted from older builds. */
function onChunk(msg) {
  queueChunk(msg.tid, msg._from, async () => [msg.off, await Crypto.decrypt(keyForPeer(msg._from), msg.iv, msg.ct), msg.total]);
}

async function onComplete(msg) {
  const inc = state.incoming.get(msg.tid);
  const rec = state.transfers.get(msg.tid);
  if (!inc || !rec || inc.meta.from !== msg._from) return;
  await inc.chain;                                    // every chunk already sent is in
  if (state.incoming.get(msg.tid) !== inc) return;    // a chunk failed meanwhile
  clearReceiveWatchdog(msg.tid);
  // A short file must not be saved and confirmed as delivered.
  if (inc.received !== inc.meta.size) {
    tellSenderFailed(msg.tid, "The file arrived incomplete");
    if (inc.received < inc.meta.size) stashPartial(msg.tid);   // too many bytes: nothing worth resuming
    state.incoming.delete(msg.tid);
    failTransfer(msg.tid, "Arrived incomplete");
    finishDownloadBox(msg.tid, "failed");
    return;
  }
  if (inc.fid) state.partials.delete(inc.fid);
  const blob = finalizeIncoming(inc, msg.mime);

  // Defense in depth: receiver re-scans the reassembled plaintext.
  const fileForScan = new File([blob], msg.name, { type: msg.mime });
  const verdict = await Scanner.scan(fileForScan);
  if (!verdict.allowed) {
    rec.status = "blocked"; rec.scan = "blocked"; renderTransfers();
    finishDownloadBox(msg.tid, "blocked");
    logIncident(fileForScan, verdict, msg._from);
    markBanned(msg._from);
    tellSenderFailed(msg.tid, "Blocked by the receiving device's scanner");
    state.incoming.delete(msg.tid);
    setTimeout(() => { state.transfers.delete(msg.tid); renderTransfers(); }, 3500);
    return;
  }

  Transport.send({ type: "received", _to: msg._from, tid: msg.tid });
  // Leaves the live board at once; its history row flips in as "Arrived", keeping the route.
  rec.status = "done"; rec.progress = 100;
  state.transfers.delete(msg.tid); renderTransfers();
  finishDownloadBox(msg.tid, "done");
  // The file arrived intact; only the re-downloadable COPY is optional, so a
  // read failure must not sink the whole delivery.
  const entry = addHistory({ name: msg.name, size: msg.size, type: msg.mime, dir: "received", peer: rec.peer, status: "received", scan: "clean", route: peerRoute.get(rec.from) });
  saveCopy(entry.id, blob);   // encrypted, in IndexedDB, capped by the setting
  // A nominated folder means "always put files there"; otherwise honour the
  // auto-save switch and use the normal download path.
  // deliverFile falls back to a normal download when the folder write can't
  // happen (too large, folder gone), so the file is never left nowhere.
  if (state.settings.saveFolder && folderSaveAvailable()) {
    deliverFile(blob, msg.name).then((res) => {
      if (res.path) { entry.savedPath = res.path; saveHistory(); renderHistory(); }
    });
  } else if (state.settings.autoSave) saveBlobToDisk(blob, msg.name);
  state.incoming.delete(msg.tid);
  chime();
  toast("good", "File received", msg.name);
}

/* ====================================================================
   HISTORY + INCIDENTS
   ==================================================================== */
function addHistory(entry) {
  entry.id = uid(); entry.ts = Date.now();
  state.history.unshift(entry);
  pruneHistory();
  saveHistory();
  renderHistory();
  return entry;
}

/* ====================================================================
   RE-DOWNLOADABLE COPIES (IndexedDB, encrypted)
   ==================================================================== */
// Whole-blob encryption needs the file in memory twice, so very large files
// are not kept as copies; they are saved to disk at arrival instead.
const COPY_MAX_BYTES = 64 * 1024 * 1024;
function copyKey(id) { return (state.network ? state.network.id : "no-net") + ":" + id; }

/* Saving a copy is: encrypt -> write -> mark -> prune. Receiving a batch runs
   several of those at once, and a prune from one file would delete another
   file's freshly-written record before that file had been marked as having
   one — leaving a row that offered a copy which no longer existed. Copy work
   is therefore serialised, and keys still being written are never pruned. */
const _savingKeys = new Set();
let _copyChain = Promise.resolve();

function saveCopy(id, blob) {
  _copyChain = _copyChain.then(() => saveCopyNow(id, blob)).catch(() => {});
  return _copyChain;
}

async function saveCopyNow(id, blob) {
  if (!Store.available() || !state.network) return false;
  if (state.settings.downloadableCopies <= 0) return false;
  if (blob.size > COPY_MAX_BYTES) return false;
  const key = copyKey(id);
  _savingKeys.add(key);
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const { iv, ct } = await Crypto.encryptRaw(state.network.key, bytes);
    await Store.put(key, { iv, ct, type: blob.type || "application/octet-stream" });
    const h = state.history.find((x) => x.id === id);
    if (h) { h.hasCopy = true; saveHistory(); renderHistory(); }
    await pruneCopies();
    return true;
  } catch (e) { console.warn("could not keep a re-downloadable copy", e); return false; }
  finally { _savingKeys.delete(key); }
}

async function loadCopy(h) {
  if (h.blobB64) return new Blob([b64ToBytes(h.blobB64)], { type: h.type || "application/octet-stream" }); // pre-1.2 entries
  if (!h.hasCopy || !Store.available() || !state.network) return null;
  try {
    const rec = await Store.get(copyKey(h.id));
    if (!rec) return null;
    const bytes = await Crypto.decryptRaw(state.network.key, rec.iv, rec.ct);
    return new Blob([bytes], { type: rec.type || h.type || "application/octet-stream" });
  } catch (e) { console.warn("stored copy unreadable", e); return null; }
}
function hasCopy(h) { return !!(h.blobB64 || h.hasCopy); }

/* Keep only the N newest received copies; drop the rest from the store. */
async function pruneCopies() {
  if (!Store.available()) return;
  const keep = new Set();
  let kept = 0;
  for (const h of state.history) {
    if (h.dir !== "received" || !h.hasCopy) continue;
    if (++kept <= state.settings.downloadableCopies) keep.add(copyKey(h.id));
    else { h.hasCopy = false; try { await Store.del(copyKey(h.id)); } catch { /* ignore */ } }
  }
  try {
    const all = await Store.keys();
    const prefix = (state.network ? state.network.id : "") + ":";
    for (const k of all) {
      // never sweep away a record whose own save is still running
      if (typeof k === "string" && k.startsWith(prefix) && !keep.has(k) && !_savingKeys.has(k)) {
        await Store.del(k);
      }
    }
  } catch { /* ignore */ }
}
function pruneHistory() {
  // Cap total entries — never below downloadableCopies, so raising the copies
  // slider to 20 actually keeps 20 entries around.
  const cap = Math.max(state.settings.recentInMemory, state.settings.downloadableCopies);
  if (state.history.length > cap) state.history.length = cap;
  // Legacy (pre-1.2) inline copies still respect the limit; IndexedDB copies
  // are pruned by pruneCopies(), which also frees the underlying storage.
  let kept = 0;
  for (const h of state.history.filter((x) => x.dir === "received")) {
    if (h.blobB64) { kept++; if (kept > state.settings.downloadableCopies) h.blobB64 = null; }
  }
}
function logIncident(file, verdict, deviceId) {
  const inc = { id: uid(), name: file.name, ts: Date.now(), reasons: verdict.reasons, category: verdict.category, peer: deviceName(deviceId), deviceId };
  state.incidents.unshift(inc);
  if (state.incidents.length > 50) state.incidents.length = 50;
  saveHistory();
  renderIncidents();
  setActiveTab("incidents");
  toast("danger", "Blocked: illegal content", file.name + " — transfer blocked, device quarantined, incident logged.");
}
/* ---- preview a stored file before downloading it ---- */
let _previewUrl = null;
async function previewHistory(id) {
  const h = state.history.find((x) => x.id === id);
  if (!h || !hasCopy(h)) return;
  const blob = await loadCopy(h);
  if (!blob) { toast("warn", "Copy unavailable", "That file's stored copy is no longer available."); return; }
  const body = $("#previewBody"); body.innerHTML = "";
  $("#previewTitle").textContent = h.name;
  const t = h.type || "";
  if (t.startsWith("image/")) {
    _previewUrl = URL.createObjectURL(blob);
    const img = el("img"); img.src = _previewUrl; img.alt = h.name; body.appendChild(img);
  } else if (t.startsWith("video/")) {
    _previewUrl = URL.createObjectURL(blob);
    const v = el("video"); v.src = _previewUrl; v.controls = true; body.appendChild(v);
  } else if (t.startsWith("audio/")) {
    _previewUrl = URL.createObjectURL(blob);
    const a = el("audio"); a.src = _previewUrl; a.controls = true; body.appendChild(a);
  } else if (t === "application/pdf") {
    _previewUrl = URL.createObjectURL(blob);
    const f = el("iframe"); f.src = _previewUrl; f.title = "Preview of " + h.name; body.appendChild(f);
  } else if (t.startsWith("text/") || /(json|xml|javascript|csv)/.test(t) || /\.(txt|md|csv|json|log|js|css|html?|xml)$/i.test(h.name)) {
    const txt = await blob.text();
    const pre = el("pre", "preview-text"); pre.textContent = txt.slice(0, 200000);   // cap huge files
    body.appendChild(pre);
  } else {
    body.appendChild(el("div", "empty", "No preview available for this file type — use Download to open it."));
  }
  openModal($("#previewScrim"));
}
function closePreview() {
  closeModal($("#previewScrim"));
  if (_previewUrl) { URL.revokeObjectURL(_previewUrl); _previewUrl = null; }
  $("#previewBody").innerHTML = "";
}

// Hand a blob to the browser/OS as a download (used by auto-save and by the
// Download buttons).
function saveBlobToDisk(blob, name) {
  try {
    const url = URL.createObjectURL(blob);
    const a = el("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (e) { console.warn("auto-save failed", e); }
}

/* ---- destination folder ----------------------------------------------------
   On the desktop the user can nominate a real folder; received files are then
   written straight there instead of going through the browser's download path.
   Encoding the bytes for the bridge costs memory, so very large files still
   use the ordinary download route. */
const FOLDER_SAVE_MAX = 256 * 1024 * 1024;

function folderSaveAvailable() { return detectShell() === "tauri"; }

/* Returns the full path it was written to, or null if it wasn't. */
async function saveToFolder(blob, name) {
  if (!state.settings.saveFolder || !folderSaveAvailable()) return null;
  if (blob.size > FOLDER_SAVE_MAX) return null;
  try {
    const b64 = bytesToB64(new Uint8Array(await blob.arrayBuffer()));
    const path = await tauriInvoke("save_into_folder", { name, b64 });   // folder is held natively
    return path || null;
  } catch (e) { console.warn("folder save failed", e); return null; }
}

/* Put a received file wherever the user asked for it. */
async function deliverFile(blob, name) {
  const path = await saveToFolder(blob, name);
  if (path) return { where: "folder", path };
  saveBlobToDisk(blob, name);
  return { where: "download", path: null };
}

function openSaved(path) {
  tauriInvoke("open_saved_file", { path }).catch((e) =>
    toast("warn", "Couldn't open it", String(e).replace(/^Error:\s*/, "")));
}
function revealSaved(path) {
  tauriInvoke("reveal_saved_file", { path }).catch((e) =>
    toast("warn", "Couldn't show it", String(e).replace(/^Error:\s*/, "")));
}

async function chooseSaveFolder() {
  if (!folderSaveAvailable()) return;
  try {
    const dir = await tauriInvoke("pick_folder");
    if (!dir) return;                       // cancelled
    state.settings.saveFolder = dir;
    saveSettings(); renderSettings();
    toast("good", "Save folder set", "Received files will be written to " + dir + ".");
  } catch (e) { toast("danger", "Couldn't set folder", String(e)); }
}

/* Save every file in a list that still has a stored copy, one at a time so the
   browser doesn't drop concurrent downloads. */
async function downloadMany(entries) {
  const withCopies = entries.filter(hasCopy);
  if (!withCopies.length) { toast("warn", "Nothing to download", "These files no longer have stored copies."); return; }
  let ok = 0, missing = 0;
  toast("info", "Saving files", "Saving " + withCopies.length + " file" + (withCopies.length > 1 ? "s" : "") + "…");
  for (const h of withCopies) {
    const blob = await loadCopy(h);
    if (!blob) { missing++; continue; }
    await deliverFile(blob, h.name);
    ok++;
    await new Promise((r) => setTimeout(r, 250));   // let each one settle
  }
  if (ok) toast("good", "Saved", ok + " file" + (ok > 1 ? "s" : "") + " saved" + (state.settings.saveFolder && folderSaveAvailable() ? " to " + state.settings.saveFolder : "") + ".");
  if (missing) toast("warn", "Some copies unavailable", missing + " file" + (missing > 1 ? "s" : "") + " no longer had a stored copy.");
}

async function downloadHistory(id) {
  const h = state.history.find((x) => x.id === id);
  if (!h || !hasCopy(h)) return;
  const blob = await loadCopy(h);
  if (!blob) { toast("warn", "Copy unavailable", "That file's stored copy is no longer available."); return; }
  const res = await deliverFile(blob, h.name);
  if (res.where === "folder") {
    h.savedPath = res.path; saveHistory(); renderHistory();
    toast("good", "Saved", h.name + " to " + state.settings.saveFolder);
  }
}

/* ====================================================================
   RENDERING
   ==================================================================== */
function deviceName(id) { const d = state.devices.get(id); return d ? d.name : "Unknown device"; }

const DEVICE_ICONS = {
  desktop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  laptop:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>',
  mobile:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/></svg>',
  tablet:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M11 18h2"/></svg>'
};
const fileExt = (n) => { const m = /\.([a-z0-9]+)$/i.exec(n || ""); return m ? m[1].slice(0, 4) : "?"; };
const X_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
// Board time: a clock for today, a short date for anything older.
const clock = (ts) => {
  if (!ts) return "";
  const d = new Date(ts);
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })   // board time is 24-hour, like a departure board
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const ROUTE_LABEL = { direct: "Direct", relay: "Relay", local: "This browser" };
const ROUTE_TITLE = {
  direct: "Straight from device to device",
  relay: "Through the encrypted relay because a direct path wasn't possible. Still end-to-end encrypted.",
  local: "Between tabs of this browser"
};
// Blank until getStats() reports a path; history from before routes were recorded stays blank too.
const routeCell = (route) => ROUTE_LABEL[route]
  ? '<span class="c-route" title="' + ROUTE_TITLE[route] + '">' + ROUTE_LABEL[route] + '</span>'
  : '<span class="c-route"></span>';

function renderAll() { renderNetPill(); renderDevices(); renderTargets(); renderSelected(); renderTransfers(); renderHistory(); renderIncidents(); renderSettings(); }

function renderNetPill() {
  const pill = $("#netPill"), label = $("#netLabel");
  document.body.dataset.net = state.network ? "on" : "none";   // switches Overview between pairing and send/receive
  if (!state.network) {
    pill.classList.remove("online", "reconnecting");
    label.textContent = "Not linked";
    $("#leaveBtn").style.display = "none";
    return;
  }
  $("#leaveBtn").style.display = "block";
  // Remembering a network is not the same as being connected to one. Saying
  // "Linked" while the socket is down is how a suspended phone could look fine
  // and still be invisible to every other device.
  const live = Transport.isLive();
  pill.classList.toggle("online", live);
  pill.classList.toggle("reconnecting", !live);
  label.textContent = live ? "Linked · " + state.network.code : "Reconnecting · " + state.network.code;
}

function sortedDevices() {
  return [...state.devices.values()]
    .sort((a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0) || (b.online ? 1 : 0) - (a.online ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
}

/* The band's line: every linked device is a station, this one marked
   "You are here", plus an open slot to link the next one. */
function renderLine() {
  const ol = $("#lineStations"); ol.innerHTML = "";
  const devs = state.network && state.devices.size ? sortedDevices() : [{ me: true, name: state.device.name }];
  devs.forEach((d, i) => {
    const off = !d.me && !d.online;
    const li = el("li", "station" + (d.me ? " here" : "") + (off ? " off" : ""));
    li.style.setProperty("--i", i);
    li.innerHTML = '<span class="stop" aria-hidden="true"></span><span class="st-name">' + escapeHtml(d.name) + (off ? " (offline)" : "") + '</span>' +
      (d.me ? '<span class="st-here">You are here</span>' : "");
    ol.appendChild(li);
  });
  if (devs.length < MAX_DEVICES) {
    const li = el("li", "station empty");
    li.style.setProperty("--i", devs.length);
    const b = el("button", "st-add", '<span class="stop" aria-hidden="true"></span><span class="st-label">' + (devs.length < 2 ? "Link a device" : "Add a device") + '</span>');
    b.type = "button";
    b.setAttribute("aria-label", devs.length < 2 ? "Link a device" : "Add a device");
    b.onclick = openLinkModal;
    li.appendChild(b); ol.appendChild(li);
  }
  $("#platformSelf").textContent = state.device.name;
}

function renderDevices() {
  renderLine();
  const list = $("#devicesList"); list.innerHTML = "";
  $("#devCount").textContent = "(" + countActive() + "/" + MAX_DEVICES + ")";
  if (!state.network) { list.appendChild(emptyState("link", "Not linked yet", "Create or enter a pairing code to start a network.")); return; }
  for (const d of sortedDevices()) {
    const off = !d.me && !d.online;
    const row = el("div", "device" + (d.me ? " me" : "") + (d.banned ? " banned" : "") + (off ? " offline" : "") + (!d.me && isTrusted(d.id) ? " trusted" : ""));
    // Online but not yet confirmed: nothing transfers until the digits are compared.
    const confirming = !d.me && d.online && !d.verified && !!d.digits;
    const status = d.banned ? "Quarantined" : d.me ? "This device"
      : d.online && d.rejected ? "Codes didn't match"
      : d.online && d.identityChanged ? "Identity changed"
      : confirming ? "Compare code"
      : d.online && !d.verified ? "Needs update"
      : d.online ? "Online" : "Offline, still linked";
    const route = !d.me && d.online && peerRoute.get(d.id) ? '<span title="' + ROUTE_TITLE[peerRoute.get(d.id)] + '">' + ROUTE_LABEL[peerRoute.get(d.id)] + '</span>' : "";
    // Same six digits on both devices means nothing is sitting in between.
    const sas = !d.me && d.online && d.digits
      ? '<span class="sas" title="Both devices show these digits for this pair. If they differ, something is relaying your connection."><small>Code</small>' + escapeHtml(d.digits) + '</span>'
      : "";
    row.innerHTML =
      '<div class="dv-ic">' + (DEVICE_ICONS[d.type] || DEVICE_ICONS.desktop) + '</div>' +
      '<div class="dv-meta"><div class="dv-name">' + escapeHtml(d.name) + '</div>' +
      '<div class="dv-sub"><span>' + status + '</span><span>' + escapeHtml(d.type.charAt(0).toUpperCase() + d.type.slice(1)) + '</span>' +
      (!d.me && isTrusted(d.id) ? '<span>Trusted</span>' : "") + route + sas + '</div></div>';
    if (confirming) {
      const yes = el("button", "btn sm", "They match");
      yes.title = "The same " + d.digits + " shows on " + d.name;
      yes.onclick = () => confirmPair(d.id, true);
      const no = el("button", "btn ghost sm", "They don't match");
      no.onclick = () => confirmPair(d.id, false);
      row.append(yes, no);
    }
    // Trusting one device is safer than switching auto-accept on for everyone.
    else if (!d.me && !d.banned && !d.rejected) {
      const on = isTrusted(d.id);
      const t = el("button", "btn ghost sm", on ? "Trusted" : "Trust");
      t.title = on ? "Stop auto-accepting files from " + d.name : "Auto-accept files from " + d.name + " without a prompt";
      t.setAttribute("aria-pressed", on ? "true" : "false");
      t.onclick = () => {
        setTrusted(d.id, !on);
        toast("good", on ? "Trust removed" : "Device trusted",
          on ? "Files from " + d.name + " will ask first again." : "Files from " + d.name + " arrive without a prompt.");
      };
      row.appendChild(t);
    }
    // Permanent pairing needs an escape hatch: a device that's gone for good
    // would otherwise sit in the roster forever, consuming one of the 6 slots.
    if (off) {
      const f = el("button", "btn ghost sm", "Forget");
      f.title = "Remove " + d.name + " from this network";
      f.onclick = () => {
        state.devices.delete(d.id);
        saveRoster(); renderDevices(); renderTargets();
        toast("good", "Device forgotten", d.name + " was removed. It can pair again with the code.");
      };
      row.appendChild(f);
    }
    list.appendChild(row);
  }
}

/* The send target is picked on a short line of stations (a radiogroup):
   "" = nobody online (send queues), "*" = all online devices, else a device id. */
let sendTarget = "";
function renderTargets() {
  const box = $("#targetPicker"); box.innerHTML = "";
  const others = [...state.devices.values()].filter(canSendTo);
  const opts = others.map((d) => ({ id: d.id, name: d.name }));
  if (others.length > 1) opts.unshift({ id: "*", name: "All devices" });
  if (!opts.length) {
    sendTarget = "";
    const anyLinked = [...state.devices.values()].some((d) => !d.me);
    const unconfirmed = [...state.devices.values()].some((d) => !d.me && d.online && !d.verified && !d.rejected);
    box.appendChild(el("span", "pick-none",
      unconfirmed ? "Compare the code on each device before sending. Files you send now wait."
      : anyLinked ? "No devices online. Files you send now wait for one." : "No devices linked yet."));
    if (unconfirmed) {
      const go = el("button", "btn ghost sm", "Compare codes");
      go.type = "button";
      go.onclick = () => $('.tab[data-tab="devices"]').click();
      box.appendChild(go);
    }
    return;
  }
  // keep a choice that still exists; otherwise fall back to the first stop
  if (!opts.some((o) => o.id === sendTarget)) sendTarget = opts[0].id;
  for (const o of opts) {
    const on = o.id === sendTarget;
    const b = el("button", "pick" + (o.id === "*" ? " all" : ""));
    b.type = "button"; b.dataset.id = o.id;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;   // roving tabindex: the group is one tab stop
    b.innerHTML = '<span class="stop" aria-hidden="true"></span><span class="pick-name">' + escapeHtml(o.name) + '</span>';
    b.onclick = () => { sendTarget = o.id; renderTargets(); };
    box.appendChild(b);
  }
}
// radiogroup keys: arrows move the choice and focus together, wrapping at the ends
function onPickerKey(e) {
  const picks = $$("#targetPicker .pick");
  const i = picks.findIndex((p) => p.dataset.id === sendTarget);
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step || i < 0) return;
  e.preventDefault();
  sendTarget = picks[(i + step + picks.length) % picks.length].dataset.id;
  renderTargets();
  $('#targetPicker .pick[aria-checked="true"]').focus();
}

function renderSelected() {
  const list = $("#selectedList"); list.innerHTML = "";
  $("#sendRow").style.display = state.selected.length ? "flex" : "none";
  state.selected.forEach((f, i) => {
    const row = el("div", "file-row");
    row.innerHTML =
      '<div class="file-ic">' + escapeHtml(fileExt(f.name)) + '</div>' +
      '<div class="file-meta"><div class="file-name">' + escapeHtml(f.name) + '</div>' +
      '<div class="file-sub">' + fmtBytes(f.size) + '</div></div>';
    const x = el("button", "x-btn", X_ICON); x.title = "Remove"; x.setAttribute("aria-label", "Remove " + f.name);
    x.onclick = () => { state.selected.splice(i, 1); renderSelected(); };
    row.appendChild(x); list.appendChild(row);
  });
}

/* One line summarising everything in flight — the useful view when a batch or
   an "all devices" send is running. */
function renderAggregate() {
  const row = $("#aggRow");
  if (!row) return;
  const live = [...state.transfers.values()].filter((t) => t.status === "sending" || t.status === "receiving");
  if (live.length < 2) { row.style.display = "none"; return; }
  let total = 0, done = 0, speed = 0;
  for (const t of live) {
    total += t.size || 0;
    done += t.dir === "sent" ? (t.sent || 0) : Math.round(((t.progress || 0) / 100) * (t.size || 0));
    speed += t.speed || 0;
  }
  const pct = total ? Math.round((done / total) * 100) : 0;
  const eta = speed > 0 ? (total - done) / speed : 0;
  row.style.display = "flex";
  row.innerHTML =
    '<span>' + live.length + ' transfers</span>' +
    '<span class="agg-bar"><i style="width:' + pct + '%"></i></span>' +
    '<span class="t-rate">' + pct + '%' + (speed > 0 ? ' · ' + escapeHtml(fmtBytes(speed)) + '/s' : '') +
    (eta > 1 && isFinite(eta) ? ' · ' + escapeHtml(fmtDuration(eta)) + ' left' : '') + '</span>';
}

/* The board. Each transfer is one row: time, file, route, status. When a
   row's status changes, only its status cell flips (the split-flap move). */
const _lastStatus = new Map();
function renderTransfers() {
  const list = $("#transfersList");
  renderAggregate();
  if (!state.transfers.size && !state.outbox.length) {
    _lastStatus.clear();
    list.innerHTML = ""; list.appendChild(emptyState("list", "Nothing on the board", "Files you send or receive show up here while they travel."));
    return;
  }
  list.innerHTML = '<div class="board-cols" aria-hidden="true"><span>Time</span><span>File</span><span>Route</span><span>Status</span></div>';
  for (const q of state.outbox) {
    const row = el("div", "transfer queued");
    row.innerHTML =
      '<span class="c-time">' + clock(q.ts) + '</span>' +
      '<div class="c-file"><span class="t-name">' + escapeHtml(q.file.name) + '</span>' +
      '<span class="t-sub">Waits until a device comes online (kept until this app closes) · ' + fmtBytes(q.file.size) + '</span></div>' +
      '<span class="c-route"></span>' +
      '<div class="c-status"><span class="flap">Queued</span></div>';
    const acts = el("div", "t-actions");
    const x = el("button", "btn ghost sm", "Remove"); x.setAttribute("aria-label", "Remove " + q.file.name + " from queue");
    x.onclick = () => { state.outbox = state.outbox.filter((o) => o.id !== q.id); renderTransfers(); };
    acts.appendChild(x); row.appendChild(acts);
    list.appendChild(row);
  }
  for (const t of state.transfers.values()) {
    const bad = t.status === "failed" || t.status === "error";
    const live = t.status === "sending" || t.status === "receiving";
    const statusTxt =
      t.status === "done" ? (t.dir === "sent" ? "Delivered" : "Arrived")
      : t.status === "blocked" ? "Blocked"
      : t.status === "declined" ? "Declined"
      : bad ? "Failed"
      : t.status === "awaiting" ? "Waiting"
      : t.confirming ? "Confirming"
      : t.dir === "sent" ? "Sending" : "Receiving";
    const sub = bad ? escapeHtml(t.error || "The transfer stopped.")
      : t.status === "awaiting" ? "Waiting for " + escapeHtml(t.peer) + " to accept · " + fmtBytes(t.size)
      : (t.dir === "sent" ? "To " : "From ") + escapeHtml(t.peer) + " · " + fmtBytes(t.size);
    const route = peerRoute.get(t.dir === "sent" ? t.to : t.from);
    const flip = _lastStatus.has(t.id) && _lastStatus.get(t.id) !== t.status;
    _lastStatus.set(t.id, t.status);
    const node = el("div", "transfer" + (bad ? " failed" : "") + (t.status === "blocked" ? " blocked" : "") + (t.status === "done" ? " done" : "") + (live ? " live" : ""));
    node.dataset.tid = t.id;
    node.innerHTML =
      '<span class="c-time">' + clock(t.ts) + '</span>' +
      '<div class="c-file"><span class="t-name">' + escapeHtml(t.name) + '</span><span class="t-sub">' + sub + '</span></div>' +
      routeCell(route) +
      '<div class="c-status"><span class="flap' + (flip ? " flip" : "") + '">' + statusTxt + '</span>' +
      '<span class="t-pct">' + (live ? t.progress + "%" : "") + '</span><span class="t-rate">' + (live ? escapeHtml(rateText(t)) : "") + '</span></div>' +
      '<div class="bar"><i style="width:' + (t.status === "blocked" || bad ? 100 : t.progress) + '%"></i></div>';
    // A stalled or failed send is recoverable: resend it, or clear it away.
    if (bad) {
      const acts = el("div", "t-actions");
      if (t.dir === "sent" && t._buffer) {
        const r = el("button", "btn ghost sm", "Retry");
        r.onclick = () => { const f = t._buffer, to = t.to; state.transfers.delete(t.id); renderTransfers(); sendOneFile(f, to); };
        acts.appendChild(r);
      }
      const d = el("button", "btn ghost sm", "Dismiss");
      d.onclick = () => { state.transfers.delete(t.id); renderTransfers(); };
      acts.appendChild(d);
      node.appendChild(acts);
    }
    list.appendChild(node);
  }
  for (const id of _lastStatus.keys()) if (!state.transfers.has(id)) _lastStatus.delete(id);
}

/* In-flight progress updates fire once per 16 KB chunk. Rebuilding the whole
   list each time is thousands of DOM rebuilds for a large file, so coalesce
   per-frame and patch only the affected row's bar + percentage in place.
   Structural changes (add/remove/status) still call renderTransfers(). */
let _progressRaf = 0;
const _dirtyTransfers = new Set();
function queueProgress(tid) {
  _dirtyTransfers.add(tid);
  if (_progressRaf) return;
  _progressRaf = requestAnimationFrame(flushProgress);
}
function flushProgress() {
  _progressRaf = 0;
  const list = $("#transfersList");
  let needFull = false;
  for (const tid of _dirtyTransfers) {
    const t = state.transfers.get(tid);
    if (!t) continue;
    const row = list.querySelector('.transfer[data-tid="' + CSS.escape(tid) + '"]');
    if (!row) { needFull = true; continue; }   // row not built yet — fall back to a full render once
    const bar = row.querySelector(".bar > i");
    if (bar) bar.style.width = (t.status === "blocked" ? 100 : t.progress) + "%";
    const pctEl = row.querySelector(".t-pct");
    if (pctEl) pctEl.textContent = t.status === "blocked" ? "" : t.progress + "%";
    // mirror progress into the floating download box, if it exists
    const box = document.querySelector('.dlbox[data-tid="' + CSS.escape(tid) + '"]');
    if (box) {
      const bbar = box.querySelector(".bar > i");
      if (bbar) bbar.style.width = t.progress + "%";
      const bpct = box.querySelector(".dl-pct");
      if (bpct) bpct.textContent = t.progress + "%";
    }
    const rateEl = row.querySelector(".t-rate");
    if (rateEl) rateEl.textContent = rateText(t);
  }
  renderAggregate();
  _dirtyTransfers.clear();
  if (needFull) renderTransfers();
}

/* Finished transfers use the board's own grid (time, file, route, status).
   An entry flips the first time it is drawn after the initial render, so the
   arrival itself is the flip; entries already there at launch stay still. */
const _seenHist = new Set();
let _histPrimed = false;
function buildHistRow(h) {
  const row = el("div", "transfer done hist-row");
  const flip = _histPrimed && !_seenHist.has(h.id);
  _seenHist.add(h.id);
  // Scanning stays low-key: only an unscanned file is worth a word.
  const scan = h.scan === "unscanned" ? " · not scanned" : "";
  row.innerHTML =
    '<span class="c-time" title="' + escapeHtml(new Date(h.ts).toLocaleString()) + '">' + clock(h.ts) + '</span>' +
    '<div class="c-file"><span class="t-name">' + escapeHtml(h.name) + '</span>' +
    '<span class="t-sub">' + (h.dir === "sent" ? "To " : "From ") + escapeHtml(h.peer) + " · " + fmtBytes(h.size) + scan + '</span></div>' +
    routeCell(h.route) +
    '<div class="c-status"><span class="flap' + (flip ? " flip" : "") + '">' + (h.dir === "sent" ? "Delivered" : "Arrived") + '</span></div>';
  const acts = el("div", "t-actions");
  // Already on disk: offer to open it or show it where it landed.
  if (h.savedPath && folderSaveAvailable()) {
    const o = el("button", "btn ghost sm", "Open"); o.title = h.savedPath;
    o.onclick = () => openSaved(h.savedPath); acts.appendChild(o);
    const sh = el("button", "btn ghost sm", "Show"); sh.title = "Show in folder";
    sh.onclick = () => revealSaved(h.savedPath); acts.appendChild(sh);
  }
  if (hasCopy(h)) {
    const v = el("button", "btn ghost sm", "View"); v.onclick = () => previewHistory(h.id); acts.appendChild(v);
    const b = el("button", "btn ghost sm", "Download"); b.onclick = () => downloadHistory(h.id); acts.appendChild(b);
  }
  if (acts.childElementCount) row.appendChild(acts);
  return row;
}

const DAY_MS = 24 * 3600 * 1000;
const RECENT_MAX = 8;   // newest-first cap for the main-panel list

let histQuery = "";
function matchesQuery(h) {
  if (!histQuery) return true;
  const q = histQuery.toLowerCase();
  return String(h.name || "").toLowerCase().includes(q) || String(h.peer || "").toLowerCase().includes(q);
}

function renderHistory() {
  $("#dlCountLabel").textContent = state.settings.downloadableCopies;
  const now = Date.now();
  const recent = state.history.filter((h) => now - h.ts < DAY_MS);
  // History tab gets everything older than 24h, plus recent overflow past the
  // cap. Searching looks across the whole history, not just the older slice.
  const older = (histQuery
    ? state.history.filter(matchesQuery)
    : state.history.filter((h) => now - h.ts >= DAY_MS).concat(recent.slice(RECENT_MAX)));

  const recentList = $("#recentList"); recentList.innerHTML = "";
  const recentShown = recent.slice(0, RECENT_MAX);
  if (!recent.length) recentList.appendChild(el("div", "notice", "Nothing transferred in the past 24 hours."));
  else for (const h of recentShown) recentList.appendChild(buildHistRow(h));
  const recentDl = recentShown.filter(hasCopy);
  $("#dlAllRecentBtn").style.display = recentDl.length > 1 ? "inline-flex" : "none";
  $("#dlAllRecentBtn").onclick = () => downloadMany(recentShown);

  const list = $("#historyList"); list.innerHTML = "";
  const histDl = older.filter(hasCopy);
  $("#dlAllHistBtn").style.display = histDl.length > 1 ? "inline-flex" : "none";
  $("#dlAllHistBtn").onclick = () => downloadMany(older);
  if (!older.length) {
    list.appendChild(histQuery
      ? emptyState("clock", "No matches", 'Nothing in history matches "' + histQuery + '".')
      : emptyState("clock", "No older history", "Transfers older than 24 hours move here from the Overview board."));
    _histPrimed = true;
    return;
  }
  for (const h of older) list.appendChild(buildHistRow(h));
  _histPrimed = true;
}

function renderIncidents() {
  const list = $("#incidentsList");
  const dot = $('.tab[data-tab="incidents"] .tabdot');
  list.innerHTML = "";
  if (!state.incidents.length) { list.appendChild(emptyState("line", "No blocked files", "Files stopped by content safety scanning are listed here.")); if (dot) dot.remove(); return; }
  const tabBtn = $('.tab[data-tab="incidents"]');
  if (!dot && tabBtn) tabBtn.appendChild(el("span", "tabdot"));
  for (const inc of state.incidents) {
    const node = el("div", "incident");
    node.innerHTML =
      '<div class="i-name"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>' + escapeHtml(inc.name) + '</div>' +
      '<ul>' + inc.reasons.map((r) => "<li>" + escapeHtml(r) + "</li>").join("") + '</ul>' +
      '<div class="i-sub">Device: ' + escapeHtml(inc.peer) + ' · quarantined · ' + fmtTime(inc.ts) + '</div>';
    list.appendChild(node);
  }
}

function renderSettings() {
  $("#deviceName").value = state.device.name;
  $("#recentRange").value = state.settings.recentInMemory; $("#recentVal").textContent = state.settings.recentInMemory;
  $("#dlRange").value = state.settings.downloadableCopies; $("#dlVal").textContent = state.settings.downloadableCopies;
  $("#scanToggle").checked = state.settings.scanning;
  $("#autoToggle").checked = state.settings.autoAccept;
  $("#soundToggle").checked = state.settings.sound;
  $("#notifToggle").checked = state.settings.notifications;
  $("#autoSaveToggle").checked = state.settings.autoSave;
  $("#shrinkToggle").checked = state.settings.shrinkImages;
  if (folderSaveAvailable()) {
    $("#folderSetting").style.display = "flex";
    $("#folderPath").textContent = state.settings.saveFolder || "Your default Downloads folder";
    $("#clearFolderBtn").style.display = state.settings.saveFolder ? "inline-flex" : "none";
  }
  $("#curVersion").textContent = "v" + APP_VERSION;
}

function emptyState(icon, title, sub) {
  const icons = {
    link: '<path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 0 1 0 10h-2"/><path d="M8 12h8"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    line: '<path d="M5 12h14"/><circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="12" r="2.5"/>'
  };
  return el("div", "empty", '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (icons[icon] || "") + '</svg><div class="empty-title">' + escapeHtml(title) + '</div><div>' + escapeHtml(sub) + '</div>');
}

/* ====================================================================
   SYNCED CLIPBOARD
   --------------------------------------------------------------------
   Each confirmed device gets its own copy of the shared text, encrypted
   with that pair's session key: the Worker relays messages whenever the
   direct connection is down, and unconfirmed devices get nothing.
   Last-writer-wins by timestamp; a device gets the current clip as soon as
   it is confirmed.
   ==================================================================== */
let _clipTimer = null;
function setClipLocal(text) {
  state.clip = { text, ts: Date.now(), fromName: state.device.name };
  renderClipView(false);
  clearTimeout(_clipTimer);
  _clipTimer = setTimeout(() => {
    if (state.network) sendClip([...state.devices.values()].filter(canSendTo).map((d) => d.id));
  }, 350);  // debounce: one broadcast per pause in typing, not per keystroke
}
async function sendClip(ids) {
  const body = new TextEncoder().encode(JSON.stringify({ text: state.clip.text, ts: state.clip.ts, fromName: state.clip.fromName }));
  for (const id of ids) {
    const key = keyForPeer(id);
    if (!key) continue;
    const { iv, ct } = await Crypto.encrypt(key, body);
    Transport.send({ type: "clip", _to: id, iv, ct });
  }
}
async function onClip(msg) {
  const d = state.devices.get(msg._from);
  if (!d || typeof msg.ct !== "string") return;   // plaintext clips (1.5.0) are ignored
  const key = keyForPeer(msg._from);
  if (!key) { d.pendingClip = msg; return; }       // opened once this device is confirmed
  try { msg = JSON.parse(new TextDecoder().decode(await Crypto.decrypt(key, msg.iv, msg.ct))); }
  catch { return; }
  if (typeof msg.text !== "string") return;
  if (msg.ts && state.clip.ts && msg.ts <= state.clip.ts) return;   // stale update
  state.clip = { text: msg.text, ts: msg.ts || Date.now(), fromName: msg.fromName || "" };
  const inp = $("#clipInput");
  if (document.activeElement !== inp) inp.value = state.clip.text;  // don't fight active typing
  renderClipView(true);
}
function renderClipView(remote) {
  const view = $("#clipView");
  if (!state.clip.text) { view.hidden = true; view.innerHTML = ""; return; }
  const meta = remote && state.clip.fromName
    ? '<span class="clip-meta">from ' + escapeHtml(state.clip.fromName) + " · " + fmtTime(state.clip.ts) + "</span>"
    : "";
  view.innerHTML = meta + linkify(state.clip.text);
  view.hidden = false;
}
function openLink(url) {
  if (detectShell() === "tauri") { tauriInvoke("open_external", { url }); return; }
  window.open(url, "_blank", "noopener");
}

/* ====================================================================
   CROSS-DEVICE NOTIFICATIONS
   --------------------------------------------------------------------
   A "notify" broadcast arrives on every paired device except the sender.
   We always surface an in-app toast; if the user enabled notifications,
   permission is granted, and the app isn't already in the foreground, we
   also raise an OS/web notification whose click focuses the app on the file.
   (Delivery to fully-closed devices via FCM/web-push/APNs is a later phase;
   this path covers devices currently running or in the tray helper.)
   ==================================================================== */
function onNotify(msg) {
  // The actual recipient already gets the accept prompt (or a download box), so
  // an extra in-app toast is just noise. It still gets an OS notification when
  // the app is in the background, which is the whole point of the alert.
  const forMe = Array.isArray(msg.toIds) && msg.toIds.includes(state.device.id);
  if (!forMe) toast("info", "Incoming file", '"' + msg.name + '" from ' + (msg.fromName || "a linked device"));
  showOsNotification(msg.name, msg.fromName);
}
function showOsNotification(name, fromName) {
  if (!state.settings.notifications) return;
  if (document.visibilityState === "visible" && document.hasFocus()) return; // don't double-notify a focused app
  const body = '"' + name + '" from ' + (fromName || "a linked device");

  // Android (Capacitor): the WebView has no Notification API — use the native
  // Local Notifications plugin (exposed on the global Capacitor bridge).
  if (detectShell() === "capacitor") {
    const LN = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
    if (LN) LN.schedule({ notifications: [{ id: Date.now() % 2147483000, title: "Streamlined — incoming file", body }] }).catch(() => {});
    return;
  }

  // Web / PWA: standard Notification API (works while a page/SW is alive).
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const n = new Notification("Streamlined — incoming file", { body, icon: "pwa-192.png", tag: "sl-incoming" });
    n.onclick = () => { window.focus(); setActiveTab("history"); n.close(); };
  } catch (e) { console.warn("notification failed", e); }
}

// Ask for notification permission via the right mechanism for the shell.
async function requestNotifyPermission() {
  if (detectShell() === "capacitor") {
    const LN = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
    if (!LN) return false;
    try { const r = await LN.requestPermissions(); return r && r.display === "granted"; } catch { return false; }
  }
  if (typeof Notification === "undefined") return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission !== "default") return false;
  try { return (await Notification.requestPermission()) === "granted"; } catch { return false; }
}
let _askedNotif = false;
async function maybeRequestNotifyPermission() {
  if (_askedNotif || !state.settings.notifications) return;
  _askedNotif = true;
  const granted = await requestNotifyPermission();
  if (granted) { subscribePush(); registerFcm(); }   // web-push (PWA) / FCM (Android APK); each guards its own shell
}

/* ---- Web Push (PWA closed-app notifications) ----
   Register a push subscription with the room's Durable Object. The Worker
   wakes us with a payloadless push; the service worker fetches the filename.
   Tauri uses its background helper instead; Android native uses FCM (later). */
function urlB64ToUint8(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const base = (b64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
async function subscribePush() {
  if (detectShell() !== "web") return;                       // PWA-only path
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (!state.network) return;                                // need a room to key the subscription
  if (typeof Notification !== "undefined" && Notification.permission !== "granted") return;
  const httpBase = CONFIG.signalingUrl.replace(/^ws/, "http").replace(/\/+$/, "");
  if (!httpBase) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC) });
    await fetch(httpBase + "/subscribe?room=" + encodeURIComponent(state.network.id), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: state.device.id, subscription: sub })
    });
    // tell the SW its room + worker base so the push handler can fetch the filename
    if (reg.active) reg.active.postMessage({ type: "sl-room", room: state.network.id, base: httpBase });
  } catch (e) { console.warn("push subscribe failed", e); }
}
async function unsubscribePush() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch { /* ignore */ }
}

/* ---- FCM (native Android closed-app push) ----
   Register for FCM, then hand the device token to the room's DO so the Worker
   can wake a fully-killed APK. No-op until google-services.json is bundled and
   the Worker has FCM_SERVICE_ACCOUNT set. Android PWA users use Web Push above. */
async function registerFcm() {
  if (detectShell() !== "capacitor") return;
  if (!state.network) return;
  const PN = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;
  if (!PN) return;
  try {
    const perm = await PN.requestPermissions();
    if (perm && perm.receive !== "granted") return;
    if (!window.__slFcmWired) {
      window.__slFcmWired = true;
      PN.addListener("registration", (t) => { window.__slFcmToken = t && t.value; sendFcmToken(); });
      PN.addListener("pushNotificationReceived", (n) => {
        const t = (n && (n.title || (n.notification && n.notification.title))) || "Incoming file";
        const b = (n && (n.body || (n.notification && n.notification.body))) || "";
        toast("info", t, b);   // foreground; FCM auto-shows when backgrounded/killed
      });
    }
    if (window.__slFcmToken) sendFcmToken();   // re-register an existing token for this room
    await PN.register();
  } catch (e) { console.warn("fcm register failed", e); }
}
function sendFcmToken() {
  if (!window.__slFcmToken || !state.network) return;
  const httpBase = CONFIG.signalingUrl.replace(/^ws/, "http").replace(/\/+$/, "");
  if (!httpBase) return;
  fetch(httpBase + "/fcm-register?room=" + encodeURIComponent(state.network.id), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceId: state.device.id, token: window.__slFcmToken })
  }).catch(() => {});
}

/* ====================================================================
   IN-APP UPDATES + ROLLBACK
   --------------------------------------------------------------------
   Detection + UI are platform-agnostic (compare APP_VERSION to the latest
   GitHub tag). Applying the update is shell-specific: the web/PWA reloads to
   pull fresh assets; native shells (Tauri/Capacitor) get silent in-place
   install + true rollback in later phases — here they open the signed asset.
   ==================================================================== */
function detectShell() {
  if (typeof window === "undefined") return "web";
  if (window.__TAURI__ || window.__TAURI_INTERNALS__) return "tauri";
  if (window.Capacitor) return "capacitor";
  return "web";
}
// Call a Rust command (no-op outside the Tauri shell). withGlobalTauri exposes invoke here.
function tauriInvoke(cmd, args) {
  try {
    const inv = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    return inv ? inv(cmd, args) : Promise.resolve(undefined);
  } catch { return Promise.resolve(undefined); }
}
function semverGt(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if (pa[i] > pb[i]) return true; if (pa[i] < pb[i]) return false; }
  return false;
}
/* The Microsoft Store copy (MSIX) is updated by the Store and isn't allowed to
   replace itself; it also can't use the registry-based "launch at startup".
   It shows a plain note instead of controls that could never work. */
let storeCopy = false;

/* Desktop (direct-download build): the startup-launch setting plus the
   one-time first-run prompt that explains it. */
function setupStartupSetting() {
  $("#startupSetting").style.display = "flex";
  tauriInvoke("get_autostart").then((on) => { if (typeof on === "boolean") $("#startupToggle").checked = on; }).catch(() => {});
  $("#startupToggle").addEventListener("change", async (e) => {
    const on = e.target.checked;
    try {
      await tauriInvoke("set_autostart", { enable: on });
      toast("good", on ? "Startup enabled" : "Startup disabled", on ? "Streamlined will open quietly in the tray when you sign in." : "Streamlined will no longer launch automatically.");
    } catch (err) { e.target.checked = !on; toast("danger", "Couldn't update startup setting", String(err)); }
  });
  $("#startupYes").addEventListener("click", async () => {
    try { await tauriInvoke("set_autostart", { enable: true }); $("#startupToggle").checked = true; toast("good", "Startup enabled", "Streamlined will open quietly in the tray when you sign in."); }
    catch (err) { toast("danger", "Couldn't enable startup", String(err)); }
    closeModal($("#startupScrim"));
  });
  $("#startupNo").addEventListener("click", () => closeModal($("#startupScrim")));
  if (!localStorage.getItem("sl:askedAutostart")) {
    localStorage.setItem("sl:askedAutostart", "1");
    setTimeout(() => openModal($("#startupScrim")), 800);
  }
}

function enterStoreMode() {
  storeCopy = true;
  $("#startupSetting").style.display = "none";
  $("#checkUpdateBtn").style.display = "none";
  $("#updateActions").style.display = "none";
  $("#updateStatus").textContent = "This copy came from the Microsoft Store, which keeps it up to date automatically.";
}

async function checkForUpdates(manual) {
  if (storeCopy) return;
  const statusEl = $("#updateStatus"), actions = $("#updateActions"), applyBtn = $("#applyUpdateBtn");
  if (statusEl) statusEl.textContent = "Checking for updates…";
  try {
    const r = await fetch(UPDATE_CONFIG.releasesApi + "/latest", {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const rel = await r.json();
    const latest = String(rel.tag_name || "").replace(/^v/, "");
    state.update = { latest, url: rel.html_url, notes: rel.body || "" };
    if (latest && semverGt(latest, APP_VERSION)) {
      if (statusEl) statusEl.innerHTML = "Version <strong>v" + escapeHtml(latest) + "</strong> is available (you have v" + escapeHtml(APP_VERSION) + ").";
      if (actions) actions.style.display = "flex";
      if (applyBtn) applyBtn.style.display = "inline-flex";
      if (manual) toast("good", "Update available", "Version v" + latest + " is ready to install.");
    } else {
      if (statusEl) statusEl.textContent = "You're up to date (v" + APP_VERSION + ").";
      if (applyBtn) applyBtn.style.display = "none";
      if (manual) toast("good", "Up to date", "You're on the latest version.");
    }
  } catch (e) {
    if (statusEl) statusEl.textContent = manual ? "Couldn't reach the update server — check your connection." : "Update check unavailable.";
  }
  updateRollbackUI();
}
function applyUpdate() {
  if (storeCopy || !state.update || !state.update.latest) return;
  rememberPriorVersion(APP_VERSION);             // so we can offer rollback afterwards
  const shell = detectShell();
  if (shell === "web") {
    toast("info", "Updating", "Reloading to the latest version…");
    setTimeout(() => location.reload(), 600);    // SW (prod) fetches fresh assets
    return;
  }
  if (shell === "tauri") {
    toast("info", "Updating", "Downloading and installing the latest version… the app will relaunch.");
    tauriInvoke("run_update").catch((e) => toast("danger", "Update failed", String(e)));
    return;
  }
  // Other native shells (Android): open the signed installer for the new release.
  window.open(state.update.url || ("https://github.com/" + UPDATE_CONFIG.repo + "/releases/latest"), "_blank");
}
function rememberPriorVersion(v) { try { localStorage.setItem("sl:prevVersion", v); } catch {} }
function getPriorVersion() { try { return localStorage.getItem("sl:prevVersion"); } catch { return null; } }
function updateRollbackUI() {
  const btn = $("#rollbackBtn"), actions = $("#updateActions");
  if (!btn || storeCopy) return;
  btn.textContent = "Roll Back";
  btn.style.display = "inline-flex";
  if (actions) actions.style.display = "flex";
}
// "Roll Back" opens a picker listing every prior release; choosing one opens
// that build's signed installer page.
async function openRollbackList() {
  const list = $("#rollbackList");
  list.innerHTML = "";
  list.appendChild(el("div", "notice", "Loading earlier versions…"));
  openModal($("#rollbackScrim"));
  try {
    const r = await fetch(UPDATE_CONFIG.releasesApi + "?per_page=15", {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const rels = (await r.json())
      .filter((rel) => !rel.draft && !rel.prerelease)
      .filter((rel) => semverGt(APP_VERSION, String(rel.tag_name || "").replace(/^v/, "")));
    list.innerHTML = "";
    if (!rels.length) { list.appendChild(el("div", "notice", "No earlier versions are available to roll back to.")); return; }
    for (const rel of rels) {
      const row = el("div", "rb-row");
      const meta = el("div", "rb-meta");
      meta.innerHTML = '<div class="rb-ver">' + escapeHtml(rel.tag_name) + '</div>' +
        '<div class="rb-date">' + new Date(rel.published_at || rel.created_at).toLocaleDateString() + '</div>';
      const btn = el("button", "btn ghost sm", "Get this version");
      btn.onclick = () => { openLink(rel.html_url); closeModal($("#rollbackScrim")); };
      row.appendChild(meta); row.appendChild(btn);
      list.appendChild(row);
    }
  } catch {
    list.innerHTML = "";
    list.appendChild(el("div", "notice", "Couldn't load the release list — check your connection and try again."));
  }
}

/* ====================================================================
   UI WIRING
   ==================================================================== */
/* ---- accessible modals: move focus in on open, restore on close,
        Escape to dismiss, and trap Tab within the dialog ---- */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let lastFocused = null;
function modalFocusables(scrim) { return $$(FOCUSABLE, scrim).filter((n) => n.offsetParent !== null); }
function openModal(scrim) {
  lastFocused = document.activeElement;
  scrim.classList.add("open");
  const f = modalFocusables(scrim);
  (f[0] || scrim).focus();
}
function closeModal(scrim) {
  scrim.classList.remove("open");
  if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  lastFocused = null;
}
function handleModalKeydown(e) {
  const scrim = $(".scrim.open");
  if (!scrim) return;
  if (e.key === "Escape") {
    e.preventDefault();
    if (scrim.id === "incomingScrim") { if (currentOffer) { declineOffer(currentOffer); state.pendingOffers.delete(currentOffer.tid); } closeIncoming(); }
    else if (scrim.id === "renameScrim") settleRename(null);      // Escape = keep the default name
    else if (scrim.id === "previewScrim") closePreview();         // revokes the object URL
    else closeModal(scrim);
    return;
  }
  if (e.key === "Tab") {
    const f = modalFocusables(scrim);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
}

function setActiveTab(name, focusTab = false) {
  $$(".tab").forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("active", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
    t.tabIndex = on ? 0 : -1;                 // roving tabindex: only the active tab is tab-reachable
    if (on && focusTab) t.focus();
  });
  $$(".tabpane").forEach((p) => p.classList.toggle("hide", p.dataset.pane !== name));
  document.body.dataset.tab = name;
}

function toast(kind, title, msg, actions) {
  const t = el("div", "toast " + (kind || ""));
  const icons = { good: '<path d="M20 6 9 17l-5-5"/>', danger: '<path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>', warn: '<path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/>' };
  t.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (icons[kind] || icons.info) + '</svg><div class="t-body"><div class="t-title">' + escapeHtml(title) + '</div><div class="t-msg">' + escapeHtml(msg) + '</div></div>';
  $("#toasts").appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .3s"; setTimeout(() => t.remove(), 300); }, 4200);
}

let audioCtx = null;
function chime() {
  if (!state.settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    o.frequency.value = 880; o.type = "sine";
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.3);
    o.start(); o.stop(audioCtx.currentTime + 0.3);
  } catch { /* no-op */ }
}

/* ---- incoming prompt ---- */
let currentOffer = null;
function showIncomingPrompt(meta) {
  currentOffer = meta;
  $("#incTitle").textContent = "Incoming file";
  $("#incSub").textContent = '"' + meta.name + '" (' + fmtBytes(meta.size) + ") from " + deviceName(meta.from);
  openModal($("#incomingScrim"));
}
function closeIncoming() {
  closeModal($("#incomingScrim"));
  currentOffer = null;
  // surface the next queued offer, if any
  const next = state.pendingOffers.values().next();
  if (!next.done) setTimeout(() => { if (!currentOffer) showIncomingPrompt(next.value); }, 250);
}

/* ---- theme ---- */
function applyTheme(theme) {
  const root = document.documentElement;
  root.classList.add("theme-swap");
  root.setAttribute("data-theme", theme);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-swap")));
  state.settings.theme = theme; saveSettings();
  $("#themeIcon").innerHTML = theme === "dark"
    ? '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>'
    : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
}

/* ---- file selection ---- */
let _renameResolve = null;
function promptRename(file) {
  return new Promise((resolve) => {
    _renameResolve = resolve;   // resolves with a new name, or null to keep
    $("#renameSub").textContent = '"' + file.name + '" looks like a default name. Give it a clearer one? (optional)';
    $("#renameInput").value = file.name;
    openModal($("#renameScrim"));
    $("#renameInput").select();
  });
}
function settleRename(value) {
  closeModal($("#renameScrim"));
  const r = _renameResolve; _renameResolve = null;
  if (r) r(value);
}
function withName(f, name) { return new File([f], name, { type: f.type, lastModified: f.lastModified }); }

// Preserve a dropped folder's structure by carrying the relative path in the
// name, so "holiday/day1/a.jpg" stays distinguishable from "holiday/day2/a.jpg".
function withPathName(f, name) {
  return name === f.name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified });
}

/* Expand a drop into a flat file list, walking directories when the browser
   exposes them (Chromium/WebKit). Falls back to dt.files elsewhere. */
async function filesFromDrop(dt) {
  const entries = [...(dt.items || [])]
    .map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null))
    .filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      out.push(withPathName(f, prefix + f.name));
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, prefix + entry.name + "/");
      }
    }
  };
  for (const e of entries) await walk(e, "");
  return out.length ? out : [...dt.files];
}

/* Downscale oversized photos before sending. JPEG stays JPEG and PNG stays PNG
   so transparency is never silently flattened, and the result is only used when
   it is actually smaller. The file on disk is untouched. */
const SHRINK_MIN_BYTES = 1024 * 1024;
const SHRINK_MAX_EDGE = 2048;

async function shrinkImage(file) {
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  if (!/^image\/(jpeg|png)$/.test(file.type) || file.size < SHRINK_MIN_BYTES) return file;
  if (typeof createImageBitmap === "undefined" || typeof OffscreenCanvas === "undefined") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, SHRINK_MAX_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close && bmp.close();
    const blob = await canvas.convertToBlob({ type, quality: 0.82 });
    if (!blob || blob.size >= file.size) return file;      // no win — keep the original
    return new File([blob], file.name, { type, lastModified: file.lastModified });
  } catch { return file; }
}

const RENAME_PROMPT_LIMIT = 5;   // never interrogate someone over a whole folder

async function addFiles(fileList, opts) {
  const incoming = [...fileList];
  // A folder drop can be hundreds of files; prompting for each would be
  // unusable, so bulk adds skip straight to auto-numbering.
  const askNames = !(opts && opts.noPrompt) && incoming.length <= RENAME_PROMPT_LIMIT;
  const taken = new Set(state.selected.map((f) => f.name));
  let savedBytes = 0;
  for (let f of incoming) {
    if (state.settings.shrinkImages) {
      const small = await shrinkImage(f);
      if (small !== f) { savedBytes += f.size - small.size; f = small; }
    }
    // generic default name (image.jpg, IMG_1234, …) → offer an optional rename
    if (askNames && isGenericName(f.name)) {
      const newName = await promptRename(f);
      if (newName && newName.trim() && newName.trim() !== f.name) {
        let n = newName.trim();
        if (!/\./.test(n) && f.name.includes(".")) n += f.name.slice(f.name.lastIndexOf("."));   // keep the extension
        f = withName(f, n);
      }
    }
    // duplicates that kept the same name get numbered: image.jpg, image1.jpg, image2.jpg…
    const finalName = numberedName(f.name, taken);
    if (finalName !== f.name) f = withName(f, finalName);
    taken.add(f.name);
    state.selected.push(f);
    renderSelected();
  }
  if (savedBytes > 0) toast("good", "Photos shrunk", fmtBytes(savedBytes) + " less to send.");
  if (!state.network) toast("info", "Link a device first", "Create or enter a pairing code to choose a destination.");
}

/* ====================================================================
   INIT
   ==================================================================== */
function init() {
  loadLocal();
  // first visit (theme === null) follows the OS preference; once toggled it sticks
  const sysDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(state.settings.theme || (sysDark ? "dark" : "light"));
  if (!Crypto.ok) $("#cryptoWarn").classList.add("show");

  // logo: use logo.png if it loads, else keep the SVG mark
  const img = new Image();
  img.onload = () => { const box = $("#brandLogo"); box.innerHTML = ""; box.classList.add("has-img"); box.appendChild(img); img.alt = "Streamlined"; };
  img.src = "logo.png";
  // favicon set at runtime (public/logo.png is copied to the web root verbatim by Vite)
  const fav = document.createElement("link"); fav.rel = "icon"; fav.type = "image/png"; fav.href = "logo.png"; document.head.appendChild(fav);

  // PWA: manifest + iOS install metadata, and register the service worker.
  // Web-only; these are no-ops/harmless inside the native (Capacitor/Tauri) shells.
  const manifestLink = document.createElement("link"); manifestLink.rel = "manifest"; manifestLink.href = "manifest.webmanifest"; document.head.appendChild(manifestLink);
  const touchIcon = document.createElement("link"); touchIcon.rel = "apple-touch-icon"; touchIcon.href = "pwa-192.png"; document.head.appendChild(touchIcon);
  const iosCapable = document.createElement("meta"); iosCapable.name = "apple-mobile-web-app-capable"; iosCapable.content = "yes"; document.head.appendChild(iosCapable);
  const iosTitle = document.createElement("meta"); iosTitle.name = "apple-mobile-web-app-title"; iosTitle.content = "Streamlined"; document.head.appendChild(iosTitle);
  // Service worker: WEB/PWA ONLY, and only in production builds.
  //
  // It must never run inside the native shells. They already ship their assets
  // locally, so it buys nothing — but every release gives Vite new hashed
  // filenames, so a cached index.html would point at a stylesheet that no
  // longer exists and the app would launch completely unstyled after an update.
  // In dev it also causes stale-cache surprises and sw.js isn't served.
  const isProd = typeof import.meta !== "undefined" && import.meta.env && import.meta.env.PROD;
  if (isProd && detectShell() === "web" && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW register failed", e));
  } else if (detectShell() !== "web") {
    // Repair installs that registered one before this fix: tear it down and
    // drop its caches so the app loads the real bundled assets.
    (async () => {
      let removed = false;
      try {
        if ("serviceWorker" in navigator) {
          const rs = await navigator.serviceWorker.getRegistrations();
          removed = (await Promise.all(rs.map((r) => r.unregister()))).some(Boolean);
        }
        if (typeof caches !== "undefined") {
          const ks = await caches.keys();
          await Promise.all(ks.map((k) => caches.delete(k)));
        }
      } catch { /* nothing to clean */ }
      // If a stale worker was still serving THIS page load, its cached asset
      // list may already be wrong (that's the unstyled-after-update bug), so
      // reload once — now uncontrolled — to pick up the real files.
      if (removed && navigator.serviceWorker && navigator.serviceWorker.controller) {
        try {
          if (!sessionStorage.getItem("sl:swRepaired")) {
            sessionStorage.setItem("sl:swRepaired", "1");   // guard against a reload loop
            location.reload();
          }
        } catch { /* storage unavailable — skip the reload */ }
      }
    })();
  }

  // tabs — click to select, arrow/Home/End for roving keyboard nav (ARIA tablist pattern)
  const tabEls = $$(".tab");
  tabEls.forEach((t) => t.addEventListener("click", () => setActiveTab(t.dataset.tab)));
  $(".tabs").addEventListener("keydown", (e) => {
    const i = tabEls.indexOf(document.activeElement);
    if (i < 0) return;
    let j = i;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") j = (i + 1) % tabEls.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = (i - 1 + tabEls.length) % tabEls.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = tabEls.length - 1;
    else return;
    e.preventDefault();
    setActiveTab(tabEls[j].dataset.tab, true);
  });

  $("#targetPicker").addEventListener("keydown", onPickerKey);

  // dialog keyboard handling (Escape + focus trap) for any open modal
  document.addEventListener("keydown", handleModalKeydown);

  // wake-from-background: re-announce presence before judging anyone offline
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") onResume(); });
  window.addEventListener("focus", onResume);
  window.addEventListener("online", onResume);

  // theme
  $("#themeBtn").addEventListener("click", () => applyTheme(state.settings.theme === "dark" ? "light" : "dark"));

  // dropzone
  const dz = $("#dropzone"), fi = $("#fileInput");
  dz.addEventListener("click", () => fi.click());
  dz.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fi.click(); } });
  fi.addEventListener("change", () => { addFiles(fi.files); fi.value = ""; });
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); }));
  dz.addEventListener("drop", async (e) => {
    if (!e.dataTransfer) return;
    const files = await filesFromDrop(e.dataTransfer);   // walks dropped folders
    if (files.length) addFiles(files);
  });
  $("#pickFilesBtn").addEventListener("click", (e) => { e.stopPropagation(); fi.click(); });
  const folderIn = $("#folderInput");
  $("#pickFolderBtn").addEventListener("click", (e) => { e.stopPropagation(); folderIn.click(); });
  folderIn.addEventListener("change", () => {
    // webkitRelativePath keeps the folder structure visible in each file name
    const files = [...folderIn.files].map((f) => withPathName(f, f.webkitRelativePath || f.name));
    if (files.length) addFiles(files, { noPrompt: true });
    folderIn.value = "";
  });

  // Paste anything (a screenshot, a copied file) straight into the app.
  document.addEventListener("paste", (e) => {
    const t = e.target;
    // never hijack a paste the user aimed at a text field
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const files = [...((e.clipboardData && e.clipboardData.files) || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
    toast("good", "Added from clipboard", files.length + " file" + (files.length > 1 ? "s" : "") + " ready to send.");
  });

  // send / clear
  $("#sendBtn").addEventListener("click", sendSelected);
  $("#clearSelBtn").addEventListener("click", () => { state.selected = []; renderSelected(); });

  // link modal
  const scrim = $("#linkScrim");
  $("#linkBtn").addEventListener("click", openLinkModal);
  // Unpaired Overview: the pairing platform opens the link panel on the chosen side.
  $("#platformCreate").addEventListener("click", () => { setSeg("create"); createFreshCode(); openModal($("#linkScrim")); });
  $("#platformJoin").addEventListener("click", () => { setSeg("join"); openModal($("#linkScrim")); });
  $("#modalClose").addEventListener("click", () => { stopScan(); closeModal(scrim); });
  scrim.addEventListener("click", (e) => { if (e.target === scrim) { stopScan(); closeModal(scrim); } });
  $("#segCreate").addEventListener("click", () => { setSeg("create"); createFreshCode(); });
  $("#segJoin").addEventListener("click", () => setSeg("join"));
  $("#copyCodeBtn").addEventListener("click", () => { if (state.network) { navigator.clipboard?.writeText(state.network.code); toast("good", "Copied", "Pairing code copied to clipboard."); } });
  $("#joinBtn").addEventListener("click", doJoin);
  if (scanSupported()) {
    $("#scanBtn").style.display = "inline-flex";
    $("#scanBtn").addEventListener("click", startScan);
    $("#scanStop").addEventListener("click", stopScan);
  }
  $("#tabNoticeClose").addEventListener("click", () => { $("#tabNotice").hidden = true; });
  $("#joinCode").addEventListener("keydown", (e) => { if (e.key === "Enter") doJoin(); });
  $("#leaveBtn").addEventListener("click", leaveNetwork);

  // incoming prompt
  $("#incAccept").addEventListener("click", () => { if (currentOffer) { acceptOffer(currentOffer); state.pendingOffers.delete(currentOffer.tid); } closeIncoming(); });
  $("#incDecline").addEventListener("click", () => { if (currentOffer) { declineOffer(currentOffer); state.pendingOffers.delete(currentOffer.tid); } closeIncoming(); });

  // settings
  $("#deviceName").addEventListener("change", (e) => { state.device.name = e.target.value.trim() || defaultDeviceName(); saveDevice(); if (state.network) Transport.send({ type: "ping", device: state.device }); renderDevices(); });
  $("#recentRange").addEventListener("input", (e) => { state.settings.recentInMemory = +e.target.value; $("#recentVal").textContent = e.target.value; saveSettings(); pruneHistory(); renderHistory(); });
  $("#dlRange").addEventListener("input", (e) => { state.settings.downloadableCopies = +e.target.value; $("#dlVal").textContent = e.target.value; saveSettings(); pruneHistory(); pruneCopies(); renderHistory(); });
  $("#scanToggle").addEventListener("change", (e) => { state.settings.scanning = e.target.checked; saveSettings(); if (!e.target.checked) toast("warn", "Scanning disabled", "Outgoing files will not be checked. Not recommended."); });
  $("#autoToggle").addEventListener("change", (e) => { state.settings.autoAccept = e.target.checked; saveSettings(); });
  $("#shrinkToggle").addEventListener("change", (e) => { state.settings.shrinkImages = e.target.checked; saveSettings(); });
  $("#pickFolderSettingBtn").addEventListener("click", chooseSaveFolder);
  $("#clearFolderBtn").addEventListener("click", () => {
    state.settings.saveFolder = null; saveSettings(); renderSettings();
    tauriInvoke("clear_save_folder").catch(() => {});
    toast("good", "Folder cleared", "Received files will go to your default Downloads folder.");
  });
  $("#soundToggle").addEventListener("change", (e) => { state.settings.sound = e.target.checked; saveSettings(); });
  $("#autoSaveToggle").addEventListener("change", (e) => {
    state.settings.autoSave = e.target.checked; saveSettings();
    if (e.target.checked) toast("good", "Auto-save on", "Received files go straight to your Downloads folder.");
  });
  $("#notifToggle").addEventListener("change", async (e) => {
    state.settings.notifications = e.target.checked; saveSettings();
    if (e.target.checked) {
      const granted = await requestNotifyPermission();
      if (granted) { subscribePush(); registerFcm(); }
      else toast("warn", "Notifications blocked", "Allow notifications in your browser or OS settings to receive file alerts.");
    } else {
      unsubscribePush();
    }
  });
  $("#histSearch").addEventListener("input", (e) => { histQuery = e.target.value.trim(); renderHistory(); });
  $("#clearHistBtn").addEventListener("click", () => {
    state.history = [];
    if (Store.available()) Store.clear().catch(() => {});   // drop stored copies too
    saveHistory(); renderHistory();
    toast("good", "History cleared", "Local transfer history and stored copies removed.");
  });

  // updates panel
  $("#checkUpdateBtn").addEventListener("click", () => checkForUpdates(true));
  $("#applyUpdateBtn").addEventListener("click", applyUpdate);
  $("#rollbackBtn").addEventListener("click", openRollbackList);
  $("#rollbackClose").addEventListener("click", () => closeModal($("#rollbackScrim")));

  // file preview + rename prompts
  $("#previewClose").addEventListener("click", closePreview);
  $("#renameKeep").addEventListener("click", () => settleRename(null));
  $("#renameApply").addEventListener("click", () => settleRename($("#renameInput").value));
  $("#renameInput").addEventListener("keydown", (e) => { if (e.key === "Enter") settleRename(e.target.value); });

  // synced clipboard
  $("#clipInput").addEventListener("input", (e) => setClipLocal(e.target.value));
  $("#clipClearBtn").addEventListener("click", () => { $("#clipInput").value = ""; setClipLocal(""); });
  $("#clipView").addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    e.preventDefault();
    openLink(a.href);   // shell-aware: system browser on desktop, new tab elsewhere
  });

  // Desktop: the Store copy skips the startup setting and the self-updater;
  // the direct-download copy gets both. Everywhere else just checks for updates.
  if (detectShell() === "tauri") {
    // The native side owns the save folder; mirror it here for display. A folder
    // chosen before 1.4.4 only lived in this page, so it has to be picked again.
    tauriInvoke("get_save_folder").then((dir) => {
      if ((dir || null) !== (state.settings.saveFolder || null)) { state.settings.saveFolder = dir || null; saveSettings(); renderSettings(); }
    }).catch(() => {});
    tauriInvoke("distribution")
      .catch(() => "direct")
      .then((channel) => {
        if (channel === "store") { enterStoreMode(); return; }
        setupStartupSetting();
        checkForUpdates(false);   // silent check on launch
      });
  } else {
    checkForUpdates(false);       // silent check on launch
  }

  renderAll();
  // One orchestrated load sequence (CSS is gated on body.boot and prefers-reduced-motion).
  document.body.classList.add("boot");
  setTimeout(() => document.body.classList.remove("boot"), 1400);

  // Desktop: after the window is recreated from the tray, the webview reloads
  // fresh — rejoin the network the background helper is still holding.
  // Everywhere: fall back to the last-used pairing code so a relaunched app
  // (including an autostart boot) re-links without user action.
  // Arrived from the OS share sheet: collect what the service worker stashed.
  try {
    if (new URLSearchParams(location.search).get("shared")) {
      history.replaceState({}, "", location.pathname);
      consumeShared();
    }
  } catch { /* ignore */ }

  // Scanned or shared link: ?join=CODE joins straight away.
  let joinParam = null;
  try {
    joinParam = new URLSearchParams(location.search).get("join");
    if (joinParam) {
      joinParam = joinParam.toUpperCase();
      history.replaceState({}, "", location.pathname);   // don't re-join on refresh
    }
  } catch { /* ignore */ }
  let lastCode = null;
  try { lastCode = localStorage.getItem("sl:lastCode"); } catch { /* ignore */ }
  // A link from someone else must not silently move an already-linked device
  // onto their network, where their devices can pose as yours.
  const validJoin = !!joinParam && /^[A-Z0-9]{6}$/.test(joinParam);
  const switchOk = validJoin && (!lastCode || lastCode === joinParam ||
    window.confirm("This link joins a different network. Leave your current network and join " + joinParam + "?\n\nOnly continue if the link came from one of your own devices."));
  if (switchOk) {
    startNetwork(joinParam).then((ok) => {
      if (!ok) return;
      toast("good", "Linked", "Joined network " + joinParam + ".");
      explainBrowserTabLink(joinParam);
    });
    return;
  }

  const rejoinLast = () => {
    if (state.network) return;
    if (lastCode) startNetwork(lastCode);
    else retireIfHiddenBoot();     // nothing to rejoin: don't keep a hidden webview alive
  };
  if (detectShell() === "tauri") {
    tauriInvoke("get_active_room")
      .then((r) => { if (r && r.code && !state.network) startNetwork(r.code); else rejoinLast(); })
      .catch(rejoinLast);
  } else {
    rejoinLast();
  }
}

function openLinkModal() {
  // set the pane BEFORE opening so focus lands on a visible control
  if (!state.network && isHandheld() && scanSupported()) {
    // An unlinked phone is almost always here to JOIN a network shown on a
    // bigger screen. Opening on "create" minted a brand-new network on the
    // spot, which is the opposite of what scanning a code is for.
    setSeg("join");
  } else {
    setSeg("create");
    if (state.network) showCode(state.network.code);
    else createFreshCode();
  }
  openModal($("#linkScrim"));
}
function setSeg(which) {
  $("#segCreate").classList.toggle("active", which === "create");
  $("#segJoin").classList.toggle("active", which === "join");
  $("#createPane").classList.toggle("hide", which !== "create");
  $("#joinPane").classList.toggle("hide", which === "create");
}
let creatingNetwork = false;
async function createFreshCode() {
  if (state.network) { showCode(state.network.code); return; }
  if (creatingNetwork) return;            // guard against the async double-create race
  creatingNetwork = true;
  const code = randomCode();
  showCode(code);
  const ok = await startNetwork(code);
  creatingNetwork = false;
  if (ok) { toast("good", "Network created", "Share the code or QR with up to 5 more devices."); maybeRequestNotifyPermission(); }
}
function showCode(code) {
  $("#codeDisplay").textContent = code;
  // Always dark-on-white so the QR stays scannable in either theme.
  // Encode a link to the hosted app so ANY stock camera app can scan it and
  // land on the join screen (the old value pointed at a domain we don't own).
  try { QR.render($("#qrCanvas"), SITE_URL + "/?join=" + code, { scale: 5, dark: "#0f1729", light: "#ffffff" }); }
  catch (e) { console.warn("QR render failed", e); }
}
/* Pull files/text handed over by the share sheet (stashed by the service
   worker, since a redirect cannot carry a POST body). */
async function consumeShared() {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open("sl-share");
    const keys = await cache.keys();
    if (!keys.length) return;
    const files = [];
    let shared = null;
    for (const req of keys) {
      const res = await cache.match(req);
      if (!res) continue;
      if (req.url.endsWith("/__shared/text")) { shared = await res.json().catch(() => null); continue; }
      const name = decodeURIComponent(res.headers.get("x-share-name") || "shared-file");
      const blob = await res.blob();
      files.push(new File([blob], name, { type: blob.type || "application/octet-stream" }));
    }
    for (const req of keys) await cache.delete(req);
    if (files.length) {
      await addFiles(files, { noPrompt: files.length > 1 });
      toast("good", "Shared to Streamlined", files.length + " file" + (files.length > 1 ? "s" : "") + " ready to send.");
    }
    if (shared && (shared.text || shared.url || shared.title)) {
      const text = [shared.title, shared.text, shared.url].filter(Boolean).join("\n");
      $("#clipInput").value = text;
      setClipLocal(text);
      toast("good", "Shared text added", "It is on your synced clipboard.");
    }
  } catch (e) { console.warn("shared payload unavailable", e); }
}

/* ---- QR scanning (in-app) ----
   Any device with a camera can scan from inside the app (see scan.js for why
   that matters). A desktop shell has nothing to point at a code, so it stays
   out of the way there. */
let _scanStream = null, _scanStop = false;
function scanSupported() { return cameraAvailable() && detectShell() !== "tauri"; }

async function startScan() {
  if (!scanSupported()) return;
  const video = $("#scanVideo");
  try {
    _scanStop = false;
    _scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } }, audio: false
    });
    video.srcObject = _scanStream;
    video.setAttribute("playsinline", "");   // iOS: stay inline instead of taking over the screen
    await video.play();
    $("#scanWrap").style.display = "grid";
    $("#scanBtn").style.display = "none";
  } catch (e) {
    stopScan();
    toast("warn", "Camera unavailable", "Allow camera access for Streamlined, or type the 6-character code instead.");
    return;
  }
  let read;
  try { read = await makeQrReader(video); }
  catch (e) {
    console.warn("QR reader unavailable", e);
    stopScan();
    toast("warn", "Scanner unavailable", "Type the 6-character code shown under the QR instead.");
    return;
  }
  while (!_scanStop) {
    try {
      const code = (await read()).map(codeFromScan).find(Boolean);
      if (code) { stopScan(); $("#joinCode").value = code; doJoin(); return; }
    } catch { /* transient decode failure — keep looking */ }
    await new Promise((r) => setTimeout(r, 200));
  }
}
function stopScan() {
  _scanStop = true;
  if (_scanStream) { _scanStream.getTracks().forEach((t) => t.stop()); _scanStream = null; }
  const v = $("#scanVideo"); if (v) v.srcObject = null;
  $("#scanWrap").style.display = "none";
  if (scanSupported()) $("#scanBtn").style.display = "inline-flex";
}

function isStandalone() {
  try { return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; }
  catch { return false; }
}

/* A pairing link opened from a camera scan lands in the phone's browser. If the
   app is ALSO installed on that phone, the installed copy has separate storage
   and never hears about a link made here — so say so, plainly, instead of
   letting the tab's "Linked" badge imply the job is done. */
function explainBrowserTabLink(code) {
  if (detectShell() !== "web" || isStandalone()) return;
  if (!isHandheld()) return;
  const bar = $("#tabNotice");
  if (!bar) return;
  $("#tabNoticeText").innerHTML =
    "<strong>Linked in this browser tab.</strong> If Streamlined is also installed on this device, the installed app keeps its own separate data and is <em>not</em> linked yet. Open the app, tap <strong>Link device</strong>, then <strong>Scan QR code</strong> — or enter <strong>" + escapeHtml(code) + "</strong>.";
  bar.hidden = false;
}

async function doJoin() {
  const code = $("#joinCode").value.trim().toUpperCase();
  if (code.length !== 6) { toast("warn", "Invalid code", "Pairing codes are 6 characters."); return; }
  if (state.network && state.network.code === code) { toast("info", "Already linked", "This device is already on that network."); closeModal($("#linkScrim")); return; }
  const ok = await startNetwork(code);
  if (ok) {
    closeModal($("#linkScrim"));
    maybeRequestNotifyPermission();
    toast("good", "Linked", "Joined network " + code + ".");
    setTimeout(() => { if (countActive() > MAX_DEVICES) toast("warn", "Network full", "This network already has 6 devices."); }, 600);
  }
}

/* ---- boot (module scripts run after parse; handle both states) ---- */
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
