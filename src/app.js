/* ====================================================================
   app.js — networking, transfer, history, and the actions the UI calls.
   Messages travel over transport.js (WebRTC DataChannels, the signalling
   Worker as relay, BroadcastChannel between tabs of one browser).
   ==================================================================== */
import { el, fmtBytes, fmtDuration, uid, isGenericName, numberedName, bytesToB64, b64ToBytes } from "./util.js";
import { state, MAX_DEVICES, CHUNK } from "./state.js";
import { Crypto } from "./crypto.js";
import { Handshake, PROTO } from "./handshake.js";
import { Scanner } from "./scanner.js";
import { createTransport } from "./transport.js";
import { CONFIG, fetchIceServers, APP_VERSION, UPDATE_CONFIG, VAPID_PUBLIC } from "./config.js";
import { ui, emit } from "./ui/store.js";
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
const wideQuery = typeof matchMedia === "function" ? matchMedia("(min-width: 901px)") : null;
function markUi() {
  const root = document.documentElement;
  if (!isHandheld() || (wideQuery && wideQuery.matches)) root.dataset.ui = "desk";
  else delete root.dataset.ui;
}
if (typeof document !== "undefined" && document.documentElement) {
  markUi();
  if (wideQuery) wideQuery.addEventListener("change", markUi);
}
function defaultDeviceName() { const a = ["Swift","Quiet","Bright","Cobalt","Amber","Nimbus","Lunar","Coral"]; const t = detectType(); return a[Math.floor(Math.random() * a.length)] + " " + t.charAt(0).toUpperCase() + t.slice(1); }

async function saveHistory() {
  if (!state.network || !Crypto.ok) return;
  // "size permitting": if localStorage is full, shed the OLDEST stored file
  // copies one at a time and retry, so metadata always survives.
  for (;;) {
    try {
      const payload = JSON.stringify({ history: state.history, incidents: state.incidents, clips: state.clips });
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
    if (!raw) { state.history = []; state.incidents = []; state.clips = []; return; }
    const { iv, ct } = JSON.parse(raw);
    const pt = await Crypto.decrypt(state.network.key, iv, ct);
    const obj = JSON.parse(new TextDecoder().decode(pt));
    state.history = obj.history || [];
    state.incidents = obj.incidents || [];
    state.clips = Array.isArray(obj.clips) ? obj.clips.filter((c) => c && typeof c.text === "string") : [];
  } catch (e) { console.warn("history load failed", e); state.history = []; state.incidents = []; state.clips = []; }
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
  hooks: () => ({ onMessage: handleMessage, onBinary: onBinaryFrame, onOpen: onPeerOpen, onClose: onPeerClose }),
  async start(room) {
    const fresh = await fetchIceServers();   // STUN + short-lived TURN from the Worker
    if (!state.network || state.network.id !== room) return;
    this.active = createTransport({
      selfId: state.device.id,
      room,
      signalingUrl: CONFIG.signalingUrl,
      iceServers: fresh || CONFIG.iceServers,
      iceFresh: !!fresh,
      refreshIce: fetchIceServers,
      ...this.hooks(),
      onLive: (live) => { emit(); if (live) onResume(); },
      onFull: () => toast("warn", "Network full", "This network already has " + MAX_DEVICES + " devices online, so this one can't connect."),
      onReplaced: () => toast("info", "Open in another window", "Streamlined is connected in a newer window on this device. Click here to use this one instead.")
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
  binding(peerId) { return this.active ? this.active.binding(peerId) : null; },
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
  return { id: state.device.id, name: state.device.name, type: state.device.type, v: PROTO };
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
  if (!peerId) { Transport.send({ type: "hello", device: dev }); return; }
  Transport.send({ type: "hello", _to: peerId, device: dev });
  openSession(peerId);
  Transport.route(peerId).then((r) => { if (r) { peerRoute.set(peerId, r); emit(); } });
}
function onPeerClose(peerId) {
  // link dropped ≠ unlinked: keep the device in the roster, just mark Offline
  closeSession(peerId);
  const d = state.devices.get(peerId);
  if (d && !d.me) d.online = false;
  peerRoute.delete(peerId);
  interruptTransfers(peerId);
  emit();
}

/* ====================================================================
   NETWORKING — create / join / presence
   ==================================================================== */
// 32-symbol alphabet divides 256 evenly, so byte % 32 has no modulo bias.
function randomCode() { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => A[b % 32]).join(""); }

async function startNetwork(code) {
  if (!Crypto.ok) { toast("danger", "Encryption unavailable", "Run via http://localhost — see README."); return false; }
  code = code.toUpperCase();
  if (state.network && state.network.code === code) { emit(); return true; } // already on it
  const id = (await Crypto.sha256hex("streamlined:" + code)).slice(0, 16);
  const key = await Crypto.deriveKey(code);           // history scrambling only: the code sits in localStorage beside it
  state.identity = await (identityReady ||= loadIdentity());   // one shared load: two calls must not mint two identities
  if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; } // clean up any prior network
  Transport.stop();
  sessions.clear();
  const pushReady = state.network ? resetPush() : Promise.resolve();
  state.network = { code, id, key };
  await loadHistory();
  state.devices.clear();   // drop any previous network's roster from the UI
  state.devices.set(state.device.id, { ...state.device, lastSeen: Date.now(), online: true, banned: false, me: true });
  loadRoster();            // restore paired devices (shown Offline until they reappear)
  await Transport.start(id);        // fetches ICE servers, then connects; peers greeted on link open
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
    pushReady.then(subscribePush);   // register this room for closed-app web-push (if already permitted)
  } else if (detectShell() === "capacitor") {
    pushReady.then(registerFcm);     // register this room for native Android FCM (if permitted + configured)
  }
  emit();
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
  emit();     // reflect the live socket state as it changes
  sendPing();
  const now = Date.now();
  if (now < graceUntil) return;      // just woke up — peers haven't had a chance to answer yet
  let changed = false;
  // silent peers go Offline but STAY in the roster — pairing is permanent
  // until the user leaves the network or removes the app.
  for (const [, d] of state.devices) { if (!d.me && d.online && now - d.lastSeen > PRESENCE_TIMEOUT_MS) { d.online = false; changed = true; } }
  if (changed) { emit(); }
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
  emit();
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
  renderClipView(false);
  Transport.stop();
  sessions.clear();
  resetPush();
  state.pendingOffers.clear();
  if (currentOffer) closeIncoming();
  ui.dlboxes = [];
  state.network = null; state.devices.clear(); state.transfers.clear(); state.incoming.clear();
  state.outbox = []; state.partials.clear(); arrived.clear();
  state.history = []; state.incidents = []; state.clips = [];
  emit();
  toast("good", "Left network", "This device is no longer linked.");
}

function registerDevice(d) {
  if (!d || !d.id || d.id === state.device.id) return;
  const known = state.devices.has(d.id);
  if (!known && countActive() >= MAX_DEVICES) { return; } // network full — ignore
  const prev = state.devices.get(d.id) || {};
  const wasOnline = !!prev.online;
  // A peer writes its own profile, so take only the fields a profile has: a spread
  // let it set our local flags (verified, me, pinnedIk...) on itself.
  const profile = { id: d.id, name: String(d.name || "Device").slice(0, 60), type: DEVICE_TYPES.includes(d.type) ? d.type : "desktop" };
  if (prev.pinnedIk && !prev.verified) { profile.name = prev.name; profile.type = prev.type; }
  const next = { ...prev, ...profile, proto: Number(d.v) || 0, lastSeen: Date.now(), online: true, banned: prev.banned || false, insecure: !!sessions.get(d.id)?.failed };
  state.devices.set(d.id, next);
  if (next.proto >= PROTO && !sessions.has(d.id)) openSession(d.id);
  if (!known || prev.name !== next.name || prev.type !== next.type) saveRoster();
  if (!known || !wasOnline || prev.proto !== next.proto) { emit(); flushOutbox(); }
}
function countActive() { return state.devices.size; }

const sessions = new Map();
const NO_SESSION = { keys: null, verified: false, digits: null, digitsFor: null, identityChanged: false, rejected: false, insecure: false };

function openSession(peerId) {
  const s = { hs: null, commit: null, chain: null };
  sessions.set(peerId, s);
  const d = state.devices.get(peerId);
  if (d) Object.assign(d, NO_SESSION);
  sessionStep(peerId, s, async () => {
    s.hs = new Handshake({
      identity: state.identity, code: state.network.code, selfId: state.device.id, peerId, binding: Transport.binding(peerId)
    });
    return s.hs.start();
  });
  return s;
}
function closeSession(peerId) {
  sessions.delete(peerId);
  const d = state.devices.get(peerId);
  if (d && !d.me) Object.assign(d, NO_SESSION);
}

function sessionStep(peerId, s, work) {
  s.chain = Promise.resolve(s.chain).then(async () => {
    if (s.failed || sessions.get(peerId) !== s) return;
    try {
      const reply = await work();
      if (reply && sessions.get(peerId) === s) Transport.send({ type: "hs", _to: peerId, ...reply });
    } catch (e) {
      s.failed = true;
      console.warn("handshake with " + peerId + " failed", e);
      if (sessions.get(peerId) !== s) return;
      Transport.send({ type: "hs", _to: peerId, step: 0 });
      const d = state.devices.get(peerId);
      if (!d) return;
      Object.assign(d, NO_SESSION, { insecure: true });
      emit();
      toast("danger", "Connection not secure", d.name + " couldn't prove who it is, so nothing transfers with it. Something may be interfering with the connection.");
    }
  });
}

function onHandshake(msg) {
  if (!state.network) return;
  const from = msg._from;
  let s = sessions.get(from);
  if (msg.step === 1) {
    if (s && s.commit === msg.commit) return;
    if (!s || s.commit) s = openSession(from);
    s.commit = msg.commit;
    sessionStep(from, s, () => s.hs.onCommit(msg.commit));
  } else if (msg.step === 0) {
    if (s && !s.failed) sessionStep(from, s, () => { throw new Error("refused by the other device"); });
  } else if (s) {
    sessionStep(from, s, async () => settleSession(from, await s.hs.onReveal(msg)));
  }
}

/* A pair is usable only after a person confirmed its digits once (pinnedIk). */
function settleSession(peerId, { ik, keys, digits }) {
  const d = state.devices.get(peerId);
  if (!d) return;
  const verified = !!d.pinnedIk && d.pinnedIk === ik;
  const rejected = !verified && rejectedIdentities.has(ik);
  Object.assign(d, NO_SESSION, {
    keys, digitsFor: ik, verified, rejected,
    digits: rejected ? null : digits,   // already said no this session: don't ask again
    identityChanged: !rejected && !!d.pinnedIk && !verified
  });
  if (d.identityChanged) toast("danger", "Device identity changed",
    d.name + " is presenting a different identity. Nothing transfers until you compare the code on both devices again.");
  emit();
  if (verified) onConfirmed(d);
}

/* A device just became usable: drain the queue and swap clipboards. */
function onConfirmed(d) {
  resumeInterrupted(d.id);
  flushOutbox();
  if (state.clip.text && clipShared(d.id)) sendClip([d.id]);
  const held = d.pendingClip;
  d.pendingClip = null;
  if (held) onClip(held);
}

function keyForPeer(peerId) {
  const d = state.devices.get(peerId);
  return d && d.verified ? d.keys : null;
}

function canSendTo(d) { return !d.me && !d.banned && d.online && d.verified; }

/* The person compared the six digits on both screens. */
function confirmPair(peerId, match) {
  const d = state.devices.get(peerId);
  if (!d || !d.digitsFor) return;
  if (match) {
    Object.assign(d, { pinnedIk: d.digitsFor, verified: !!d.keys, identityChanged: false });
    saveRoster(); emit();
    if (d.verified) onConfirmed(d);
    toast("good", "Device confirmed", d.name + " can send and receive now.");
    return;
  }
  // Deleting the device didn't hold: its next ping re-added it and asked again.
  rejectedIdentities.add(d.digitsFor);
  Object.assign(d, { rejected: true, digits: null, verified: false, identityChanged: false });
  emit();
  toast("danger", "Codes didn't match", "Something may be relaying the connection to " + d.name +
    ". Nothing will transfer with it. Restart the app to compare again, or link again from a code or QR you made yourself.");
}
// Identities the person said didn't match; until restart, so a mis-tap can be undone.
const rejectedIdentities = new Set();
const CLIP_AAD = new TextEncoder().encode("clip");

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
  const from = msg._from;
  switch (msg.type) {
    case "hs":          onHandshake(msg); return;
    case "notify":      onNotify(msg); return;
    case "hello":
    case "welcome":
    case "ping":
      if (!msg.device || msg.device.id !== from) return;
      registerDevice(msg.device);
      // respond so the newcomer learns about us
      if (msg.type === "hello") Transport.send({ type: "welcome", _to: from, device: selfDevice() });
      return;
  }
  const s = sessions.get(from);
  if (s) await s.chain;
  const d = state.devices.get(from);
  const trusted = !!d && !!d.verified;
  switch (msg.type) {
    case "bye":
      // an explicit "bye" means the device chose to leave — unlink it fully
      if (d && !d.me && (trusted || !d.pinnedIk)) { state.devices.delete(from); saveRoster(); emit(); }
      return;
    case "clip":        onClip(msg); return;
    case "offer":       await onOffer(msg); return;
  }
  if (!trusted) return;
  switch (msg.type) {
    case "accept":      onAccept(msg); break;
    case "decline":     onDecline(msg); break;
    case "complete":    await onComplete(msg); break;
    case "received":    markDelivered(msg.tid, from); break;
  }
}

function markBanned(deviceId) {
  const d = state.devices.get(deviceId);
  if (d) { d.banned = true; saveRoster(); }
  if (deviceId === state.device.id) {
    state.device.banned = true;
    toast("danger", "Device quarantined", "This device attempted to send blocked content and is blocked from sending until the app restarts.");
  }
  emit();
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
  const targetId = currentTarget();
  if (!targetId) {
    // no device online right now — queue locally and auto-send on reconnect
    state.selected = []; emit();
    announceQueued(files, "*");
    for (const f of files) state.outbox.push({ id: uid(), file: f, to: "*", ts: Date.now(), notified: true });
    emit();
    toast("info", "Queued", files.length + " file" + (files.length > 1 ? "s are" : " is") + " waiting. Your other devices have been alerted — sending starts as soon as one opens Streamlined.");
    return;
  }
  state.selected = []; emit();
  for (const file of files) await sendOneFile(file, targetId);
}

async function sendFilesTo(targetId, files) {
  const held = state.selected;
  state.selected = [];
  ui.sendTarget = targetId;
  await addFiles(files);
  await sendSelected();
  state.selected = held.concat(state.selected);
  emit();
}

// Fires when a device comes online: drain the offline queue to every
// currently-online device. Files live in memory only, so the queue does not
// survive an app restart (noted in the queued row's status text).
function flushOutbox() {
  if (!state.outbox.length) return;
  // Only drain once somebody can actually receive, otherwise sendOneFile just
  // re-queues each item and we churn (and spam toasts).
  const anyone = [...state.devices.values()].some(canSendTo);
  const ready = (it) => it.to === "*" ? anyone : canSendTo(state.devices.get(it.to) || {});
  const items = state.outbox.filter(ready);
  if (!items.length) return;
  state.outbox = state.outbox.filter((it) => !ready(it));
  emit();
  toast("good", "Device online", "Sending " + items.length + " queued file" + (items.length > 1 ? "s" : "") + "…");
  (async () => { for (const it of items) await sendOneFile(it.file, it.to, { notified: !!it.notified }); })();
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
    state.outbox.push({ id: uid(), file, to: targetId, ts: Date.now(), notified: true });
    emit();
    toast("warn", "Waiting for a device", '"' + file.name + '" is queued. Your other devices have been alerted — it sends as soon as ' +
      (targetId === "*" ? "one opens Streamlined." : deviceName(targetId) + " is back."));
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
    rec.resuming = !!(opts && opts.resuming);
    emit();
    Transport.send({ type: "offer", _to: to, tid, fid: fileId(file), name: rec.name, size: rec.size, mime: rec.type, resuming: rec.resuming });
  }
}

/* ====================================================================
   BINARY WIRE FORMAT (v3)
   --------------------------------------------------------------------
   [uint32 LE header length][UTF-8 JSON header][12-byte IV][raw ciphertext]

   File payloads used to be base64'd into a JSON message, which inflated every
   byte by a third and forced two extra copies. The header stays JSON (it is
   tiny and easy to evolve); the ciphertext rides as raw bytes. The header is
   authenticated with the chunk, so its transfer id and offset can't be altered.
   ==================================================================== */
async function sealFrame(key, header, plain) {
  const hdr = new TextEncoder().encode(JSON.stringify(header));
  const { iv, ct } = await Crypto.encryptRaw(key, plain, hdr);
  const payload = new Uint8Array(iv.length + ct.length);
  payload.set(iv); payload.set(ct, iv.length);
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
    const hdr = new Uint8Array(buf, 4, hlen), body = new Uint8Array(buf, 4 + hlen);
    return { header, open: (key) => Crypto.decryptRaw(key, body.subarray(0, 12), body.subarray(12), hdr) };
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
}

// Mark a send as failed but KEEP the file in memory so "Retry" can resend it.
function failTransfer(tid, reason) {
  const rec = state.transfers.get(tid);
  if (!rec || rec.status === "done" || rec.status === "blocked") return;
  clearTimeout(rec._offerTimer); clearTimeout(rec._ackTimer);
  rec.status = "failed"; rec.confirming = false;
  rec.error = reason || "Transfer failed";
  emit();
}

function interruptTransfers(peerId) {
  for (const rec of [...state.transfers.values()]) {
    if (rec.dir !== "sent" || rec.to !== peerId || (rec.status !== "sending" && rec.status !== "awaiting")) continue;
    failTransfer(rec.id, "Connection lost. It continues when " + rec.peer + " is back.");
    rec.interrupted = true;
  }
  for (const [tid, meta] of [...state.pendingOffers]) if (meta.from === peerId) {
    state.pendingOffers.delete(tid);
    if (currentOffer && currentOffer.tid === tid) closeIncoming();
  }
  for (const [tid, inc] of [...state.incoming]) if (inc.meta.from === peerId) {
    Promise.resolve(inc.chain).then(() => {
      if (state.incoming.get(tid) !== inc) return;
      clearReceiveWatchdog(tid);
      stashPartial(tid, true);
      state.incoming.delete(tid);
      failTransfer(tid, "Connection lost. It continues when " + deviceName(peerId) + " is back.");
      finishDownloadBox(tid, "failed");
    });
  }
}
function resumeInterrupted(peerId) {
  const again = [...state.transfers.values()].filter((r) => r.dir === "sent" && r.to === peerId && r.interrupted && r.status === "failed" && r._buffer);
  for (const rec of again) state.transfers.delete(rec.id);
  (async () => { for (const rec of again) await sendOneFile(rec._buffer, rec.to, { notified: true, resuming: true }); })();
}

async function onAccept(msg) {
  const rec = state.transfers.get(msg.tid);
  if (!rec) { Transport.send({ type: "decline", _to: msg._from, tid: msg.tid, reason: "That offer expired" }); return; }
  if (rec.dir !== "sent" || msg._from !== rec.to || rec.status === "sending") return;
  clearTimeout(rec._offerTimer);
  rec.resumeFrom = Math.max(0, Math.min(msg.resumeFrom || 0, rec.size));
  if (rec.resumeFrom) toast("info", "Resuming", '"' + rec.name + '" continues from ' + fmtBytes(rec.resumeFrom) + ".");
  await streamFile(rec);
}
function onDecline(msg) {
  const inc = state.incoming.get(msg.tid);
  if (inc && inc.meta.from === msg._from) {
    clearReceiveWatchdog(msg.tid);
    state.incoming.delete(msg.tid);
    failTransfer(msg.tid, String(msg.reason || "The sender stopped"));
    finishDownloadBox(msg.tid, "failed");
    return;
  }
  const rec = state.transfers.get(msg.tid);
  if (!rec || rec.dir !== "sent" || msg._from !== rec.to) return;
  // A reason means the receiver gave up mid-transfer: keep it retryable.
  if (msg.reason && (rec.status === "sending" || rec.status === "awaiting")) { failTransfer(msg.tid, String(msg.reason)); return; }
  rec.status = "declined"; emit();
  toast("warn", "Declined", '"' + rec.name + '" was declined by ' + rec.peer + ".");
  setTimeout(() => { state.transfers.delete(msg.tid); emit(); }, 2500);
}

async function streamFile(rec) {
  const file = rec._buffer;
  if (!file) return;
  const total = file.size, keys = keyForPeer(rec.to);   // this connection's keys
  if (!keys) { failTransfer(rec.id, rec.peer + " isn't confirmed on this device right now"); return; }
  let offset = rec.resumeFrom || 0, yielded = 0;
  rec.status = "sending";
  emit();   // the receiver accepted: flip the status cell once; progress after this is patched in place
  try {
    while (offset < total) {
      const slice = file.slice(offset, offset + CHUNK);
      const buf = new Uint8Array(await slice.arrayBuffer());
      // backpressure: don't outrun the DataChannel's send buffer
      while (Transport.bufferedAmount(rec.to) > 4 * 1024 * 1024) await new Promise((r) => setTimeout(r, 20));
      // If the peer vanishes mid-stream, stop instead of "sending" into a void
      // at 100% while nothing arrives.
      if (rec.status !== "sending") return;
      const frame = await sealFrame(keys.send, { t: "c", tid: rec.id, off: offset, total }, buf);
      if (rec.status !== "sending") return;
      if (!Transport.sendRaw(rec.to, frame)) throw new Error("Lost connection to " + rec.peer);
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
    // bad reassembly comes back as a decline.
    rec.confirming = true; emit();
    rec._ackTimer = setTimeout(() => failTransfer(rec.id, rec.peer + " never confirmed it arrived"), RECEIPT_WAIT_MS);
  } catch (e) {
    // keep _buffer so the row's Retry button can resend without re-picking
    console.warn("send failed", e);
    failTransfer(rec.id, e && e.message ? e.message : "Transfer failed");
    toast("danger", "Transfer failed", rec.name);
  }
}

const RECEIPT_WAIT_MS = 5 * 60_000;

function markDelivered(tid, from) {
  const rec = state.transfers.get(tid);
  if (!rec || rec.dir !== "sent" || rec.to !== from) return;
  if (!(rec.status === "sending" && rec.confirming) && !(rec.status === "awaiting" && rec.resuming)) return;
  clearTimeout(rec._ackTimer); clearTimeout(rec._offerTimer);
  // Leaves the live board at once; its history row flips in as "Delivered", keeping the route.
  rec.status = "done"; rec.progress = 100; rec._buffer = null;
  state.transfers.delete(rec.id); emit();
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
  saveSettings(); emit();
}

async function onOffer(msg) {
  if (state.device.banned) return;
  const from = state.devices.get(msg._from);
  if (!from || !from.verified) {
    Transport.send({ type: "decline", _to: msg._from, tid: msg.tid, reason: "The receiving device hasn't confirmed this device's code yet" });
    return;
  }
  const meta = { tid: msg.tid, fid: msg.fid ? msg._from + "|" + msg.fid : null, name: String(msg.name), size: Number(msg.size) || 0, mime: String(msg.mime || ""), from: msg._from };
  if (msg.resuming && arrived.has(meta.fid)) { Transport.send({ type: "received", _to: meta.from, tid: meta.tid }); return; }
  const interrupted = meta.fid && state.partials.get(meta.fid);
  // Global auto-accept, or this one device marked as trusted.
  if (state.settings.autoAccept || isTrusted(msg._from) || (msg.resuming && interrupted)) { acceptOffer(meta); return; }
  state.pendingOffers.set(msg.tid, meta);
  // Only one prompt fits on screen. A second offer used to overwrite the first,
  // which then could never be accepted or declined - it just timed out on the
  // sender. Extra offers now wait their turn.
  showNextOffer();
}
const arrived = new Set();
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
  if (meta.fid) for (const t of [...state.transfers.values()]) if (t.fid === meta.fid && t.status === "failed") state.transfers.delete(t.id);
  state.incoming.set(meta.tid, {
    meta,
    fid: meta.fid || null,
    blob: part ? part.blob : null,        // bytes already folded to disk-backed storage
    pending: [],
    pendingBytes: 0,
    received: part ? part.received : 0
  });
  const rec = { id: meta.tid, fid: meta.fid, name: meta.name, size: meta.size, type: meta.mime, dir: "received", peer: deviceName(meta.from), from: meta.from, ts: Date.now(), progress: 0, status: "receiving", scan: "clean" };
  state.transfers.set(meta.tid, rec); emit();
  showDownloadBox(rec);
  armReceiveWatchdog(meta.tid);
  Transport.send({
    type: "accept", _to: meta.from, tid: meta.tid,
    resumeFrom: (part ? part.received : 0)
  });
}

/* ---- floating, dismissible download progress box (one per incoming file) ---- */
function showDownloadBox(rec) {
  ui.dlboxes = [...ui.dlboxes, { tid: rec.id, name: rec.name, status: "receiving" }];
  emit();
}
function dismissDownloadBox(tid) {
  ui.dlboxes = ui.dlboxes.filter((b) => b.tid !== tid);
  emit();
}
function finishDownloadBox(tid, status) {
  const box = ui.dlboxes.find((b) => b.tid === tid);
  if (!box) return;
  box.status = status;
  emit();
  setTimeout(() => dismissDownloadBox(tid), status === "done" ? 2500 : 3500);
}
function declineOffer(meta) { Transport.send({ type: "decline", _to: meta.from, tid: meta.tid }); }

/* Keep what we already have so a retry can resume rather than restart. */
function stashPartial(tid, evenEmpty) {
  const inc = state.incoming.get(tid);
  if (!inc || !inc.fid || (inc.received <= 0 && !evenEmpty)) return;
  flushPending(inc);                       // fold before parking it
  state.partials.set(inc.fid, { blob: inc.blob, received: inc.received });
}

/* Incoming bytes are folded into a Blob every few megabytes instead of being
   kept as thousands of live typed arrays. Browsers back large Blobs with disk,
   so a big file no longer has to fit in RAM — which is what previously made a
   long video able to take the whole tab down. Chunks arrive in order on an
   ordered DataChannel; one that doesn't continue the file fails the transfer. */
const FLUSH_BYTES = 4 * 1024 * 1024;

function flushPending(inc) {
  if (!inc.pending.length) return;
  const parts = inc.pending;
  inc.blob = inc.blob ? new Blob([inc.blob, ...parts]) : new Blob(parts);
  inc.pending = [];
  inc.pendingBytes = 0;
}

/* Collapse whatever we hold into one Blob, whatever path we took. */
function finalizeIncoming(inc, mime) {
  const type = mime || "application/octet-stream";
  flushPending(inc);
  return inc.blob ? new Blob([inc.blob], { type }) : new Blob([], { type });
}

function ingestChunk(tid, off, bytes, total) {
  const inc = state.incoming.get(tid);
  if (!inc) return;
  if (off !== inc.received || off + bytes.length > inc.meta.size) throw new Error("chunk does not continue the file");
  inc.pending.push(bytes);
  inc.pendingBytes += bytes.length;
  inc.received += bytes.length;
  if (inc.pendingBytes >= FLUSH_BYTES) flushPending(inc);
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

/* Binary payload frames. */
function onBinaryFrame(peerId, buf) {
  const f = decodeFrame(buf);
  if (!f || !f.header || f.header.t !== "c") return;
  const { tid, off, total } = f.header;
  const keys = keyForPeer(peerId);
  if (!keys) return;
  state.devices.get(peerId).lastSeen = Date.now();
  queueChunk(tid, peerId, async () => [off, await f.open(keys.recv), total]);
}

async function onComplete(msg) {
  const inc = state.incoming.get(msg.tid);
  const rec = state.transfers.get(msg.tid);
  if (!inc || !rec || inc.meta.from !== msg._from) return;
  await inc.chain;                                    // every chunk already sent is in
  if (state.incoming.get(msg.tid) !== inc) return;    // a chunk failed meanwhile
  clearReceiveWatchdog(msg.tid);
  const { name, size, mime } = inc.meta;
  // A short file must not be saved and confirmed as delivered.
  if (inc.received !== size) {
    tellSenderFailed(msg.tid, "The file arrived incomplete");
    stashPartial(msg.tid);
    state.incoming.delete(msg.tid);
    failTransfer(msg.tid, "Arrived incomplete");
    finishDownloadBox(msg.tid, "failed");
    return;
  }
  const blob = finalizeIncoming(inc, mime);

  // Defense in depth: receiver re-scans the reassembled plaintext.
  const fileForScan = new File([blob], name, { type: mime });
  const verdict = await Scanner.scan(fileForScan);
  if (!verdict.allowed) {
    rec.status = "blocked"; rec.scan = "blocked"; emit();
    finishDownloadBox(msg.tid, "blocked");
    logIncident(fileForScan, verdict, msg._from);
    markBanned(msg._from);
    tellSenderFailed(msg.tid, "Blocked by the receiving device's scanner");
    state.incoming.delete(msg.tid);
    setTimeout(() => { state.transfers.delete(msg.tid); emit(); }, 3500);
    return;
  }

  if (inc.fid) { state.partials.delete(inc.fid); arrived.add(inc.fid); }
  Transport.send({ type: "received", _to: msg._from, tid: msg.tid });
  // Leaves the live board at once; its history row flips in as "Arrived", keeping the route.
  rec.status = "done"; rec.progress = 100;
  state.transfers.delete(msg.tid); emit();
  finishDownloadBox(msg.tid, "done");
  // The file arrived intact; only the re-downloadable COPY is optional, so a
  // read failure must not sink the whole delivery.
  const entry = addHistory({ name: name, size: size, type: mime, dir: "received", peer: rec.peer, status: "received", scan: "clean", route: peerRoute.get(rec.from) });
  saveCopy(entry.id, blob);   // encrypted, in IndexedDB, capped by the setting
  // A nominated folder means "always put files there"; otherwise honour the
  // auto-save switch and use the normal download path.
  // deliverFile falls back to a normal download when the folder write can't
  // happen (too large, folder gone), so the file is never left nowhere.
  if (state.settings.saveFolder && folderSaveAvailable()) {
    deliverFile(blob, ownFolderFor(rec.from) + name).then((res) => {
      if (res.path) { entry.savedPath = res.path; saveHistory(); emit(); }
    });
  } else if (state.settings.autoSave) saveBlobToDisk(blob, name);
  state.incoming.delete(msg.tid);
  chime();
  toast("good", "File received", name);
}

/* ====================================================================
   HISTORY + INCIDENTS
   ==================================================================== */
function addHistory(entry) {
  entry.id = uid(); entry.ts = Date.now();
  state.history.unshift(entry);
  pruneHistory();
  saveHistory();
  emit();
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
    if (h) { h.hasCopy = true; saveHistory(); emit(); }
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
  emit();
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
  const t = h.type || "";
  const kind = t.startsWith("image/") ? "image" : t.startsWith("video/") ? "video" : t.startsWith("audio/") ? "audio"
    : t === "application/pdf" ? "pdf"
    : (t.startsWith("text/") || /(json|xml|javascript|csv)/.test(t) || /\.(txt|md|csv|json|log|js|css|html?|xml)$/i.test(h.name)) ? "text" : "none";
  if (_previewUrl) URL.revokeObjectURL(_previewUrl);
  _previewUrl = kind === "text" || kind === "none" ? null : URL.createObjectURL(blob);
  ui.preview = { title: h.name, kind, url: _previewUrl, text: kind === "text" ? (await blob.text()).slice(0, 200000) : "" };
  openModal("preview");
}
function closePreview() {
  closeModal();
  if (_previewUrl) { URL.revokeObjectURL(_previewUrl); _previewUrl = null; }
  ui.preview = null;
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

function ownFolderFor(id) {
  if (!(state.settings.ownFolder || []).includes(id)) return "";
  let n = deviceName(id).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").replace(/[. ]+$/, "").trim();
  if (!n) n = "Device";
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n += " device";
  return n + "/";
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
    saveSettings(); emit();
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
    h.savedPath = res.path; saveHistory(); emit();
    toast("good", "Saved", h.name + " to " + state.settings.saveFolder);
  }
}

function deviceName(id) { const d = state.devices.get(id); return d ? d.name : "Unknown device"; }

const DEVICE_TYPES = ["desktop", "laptop", "mobile", "tablet"];

function sortedDevices() {
  return [...state.devices.values()]
    .sort((a, b) => (b.me ? 1 : 0) - (a.me ? 1 : 0) || (b.online ? 1 : 0) - (a.online ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
}

function isLive() { return Transport.isLive(); }

let _progressTimer = 0;
function queueProgress() {
  if (!_progressTimer) _progressTimer = setTimeout(() => { _progressTimer = 0; emit(); }, 100);
}

function targetOptions() {
  const others = [...state.devices.values()].filter(canSendTo);
  const opts = others.map((d) => ({ id: d.id, name: d.name }));
  if (others.length > 1) opts.unshift({ id: "*", name: "All devices" });
  return opts;
}
function currentTarget() {
  const opts = targetOptions();
  const want = ui.sendTarget || state.settings.lastTarget;
  return opts.some((o) => o.id === want) ? want : (opts[0] ? opts[0].id : "");
}
function chooseTarget(id) {
  ui.sendTarget = id;
  state.settings.lastTarget = id; saveSettings();
  emit();
}

const DAY_MS = 24 * 3600 * 1000;
const RECENT_MAX = 8;

function historyView() {
  const now = Date.now();
  const q = ui.histQuery.toLowerCase();
  const recent = state.history.filter((h) => now - h.ts < DAY_MS);
  const older = q
    ? state.history.filter((h) => String(h.name || "").toLowerCase().includes(q) || String(h.peer || "").toLowerCase().includes(q))
    : state.history.filter((h) => now - h.ts >= DAY_MS).concat(recent.slice(RECENT_MAX));
  return { recent: recent.slice(0, RECENT_MAX), older };
}
function setHistQuery(q) { ui.histQuery = q.trim(); emit(); }

function toggleTrust(id) {
  const d = state.devices.get(id);
  if (!d) return;
  const on = isTrusted(id);
  setTrusted(id, !on);
  toast("good", on ? "Trust removed" : "Device trusted",
    on ? "Files from " + d.name + " will ask first again." : "Files from " + d.name + " arrive without a prompt.");
}
function forgetDevice(id) {
  const d = state.devices.get(id);
  if (!d) return;
  state.devices.delete(id);
  saveRoster(); emit();
  toast("good", "Device forgotten", d.name + " was removed. It can pair again with the code.");
}

function removeSelected(i) { state.selected.splice(i, 1); emit(); }
function clearSelected() { state.selected = []; emit(); }
function removeQueued(id) { state.outbox = state.outbox.filter((o) => o.id !== id); emit(); }
function dismissTransfer(id) { state.transfers.delete(id); emit(); }
function retryTransfer(id) {
  const t = state.transfers.get(id);
  if (!t || !t._buffer) return;
  state.transfers.delete(id); emit();
  sendOneFile(t._buffer, t.to, { resuming: !!t.interrupted });
}

function renameDevice(name) {
  state.device.name = name.trim() || defaultDeviceName();
  saveDevice();
  if (state.network) Transport.send({ type: "ping", device: selfDevice() });
  emit();
}
async function setSetting(key, value) {
  state.settings[key] = value;
  saveSettings();
  if (key === "recentInMemory") pruneHistory();
  if (key === "downloadableCopies") { pruneHistory(); pruneCopies(); }
  if (key === "scanning" && !value) toast("warn", "Scanning disabled", "Outgoing files will not be checked. Not recommended.");
  if (key === "clipHistory") { if (value) recordClip(state.clip); else state.clips = []; saveHistory(); }
  if (key === "autoSave" && value) toast("good", "Auto-save on", "Received files go straight to your Downloads folder.");
  emit();
  if (key === "notifications") {
    if (!value) { resetPush(); return; }
    if (await requestNotifyPermission()) { subscribePush(); registerFcm(); }
    else toast("warn", "Notifications blocked", "Allow notifications in your browser or OS settings to receive file alerts.");
  }
}
function clearSaveFolder() {
  state.settings.saveFolder = null; saveSettings(); emit();
  tauriInvoke("clear_save_folder").catch(() => {});
  toast("good", "Folder cleared", "Received files will go to your default Downloads folder.");
}
function clearHistory() {
  state.history = [];
  if (Store.available()) Store.clear().catch(() => {});
  saveHistory(); emit();
  toast("good", "History cleared", "Local transfer history and stored copies removed.");
}
function copyCode() {
  if (!state.network) return;
  navigator.clipboard?.writeText(state.network.code);
  toast("good", "Copied", "Pairing code copied to clipboard.");
}
function startPairing(which) {
  setSeg(which);
  if (which === "create") createFreshCode();
  openModal("link");
}
function closeTabNotice() { ui.tabNotice = null; emit(); }
function toggleTheme() { applyTheme(state.settings.theme === "dark" ? "light" : "dark"); }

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
    if (state.network) sendClip(clipPeers());
    recordClip(state.clip);
  }, 350);  // debounce: one broadcast per pause in typing, not per keystroke
}
function clipShared(id) { return !(state.settings.clipOff || []).includes(id); }
function clipPeers() { return [...state.devices.values()].filter((d) => canSendTo(d) && clipShared(d.id)).map((d) => d.id); }

const CLIPS_MAX = 20;
const CLIP_MERGE_MS = 60 * 1000;
function recordClip(c) {
  if (!state.settings.clipHistory || !state.network || !c.text.trim()) return;
  const top = state.clips[0];
  if (top && top.text === c.text) return;
  const edited = top && (c.text.startsWith(top.text) || top.text.startsWith(c.text));
  if (edited && top.fromName === c.fromName && c.ts - top.ts < CLIP_MERGE_MS) state.clips.shift();
  state.clips = state.clips.filter((x) => x.text !== c.text);
  state.clips.unshift({ text: c.text.slice(0, 20000), ts: c.ts, fromName: c.fromName });
  state.clips.length = Math.min(state.clips.length, CLIPS_MAX);
  saveHistory(); emit();
}
function reuseClip(ts) {
  const c = state.clips.find((x) => x.ts === ts);
  if (c) setClipLocal(c.text);
}
function forgetClip(ts) { state.clips = state.clips.filter((x) => x.ts !== ts); saveHistory(); emit(); }
function clearClips() { state.clips = []; saveHistory(); emit(); }
function toggleDevicePref(key, id) {
  const list = state.settings[key] || [];
  state.settings[key] = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  saveSettings(); emit();
  if (key === "clipOff" && clipShared(id) && state.clip.text) sendClip([id]);
}
async function sendClip(ids) {
  const body = new TextEncoder().encode(JSON.stringify({ text: state.clip.text, ts: state.clip.ts, fromName: state.clip.fromName }));
  for (const id of ids) {
    const key = keyForPeer(id);
    if (!key) continue;
    const { iv, ct } = await Crypto.encrypt(key.send, body, CLIP_AAD);
    Transport.send({ type: "clip", _to: id, iv, ct });
  }
}
async function onClip(msg) {
  const d = state.devices.get(msg._from);
  if (!d || typeof msg.ct !== "string") return;   // plaintext clips (1.5.0) are ignored
  if (!clipShared(d.id)) return;
  const key = keyForPeer(msg._from);
  if (!key) { d.pendingClip = msg; return; }       // opened once this device is confirmed
  try { msg = JSON.parse(new TextDecoder().decode(await Crypto.decrypt(key.recv, msg.iv, msg.ct, CLIP_AAD))); }
  catch { return; }
  if (typeof msg.text !== "string") return;
  if (msg.ts && state.clip.ts && msg.ts <= state.clip.ts) return;   // stale update
  state.clip = { text: msg.text, ts: msg.ts || Date.now(), fromName: msg.fromName || "" };
  renderClipView(true);
  recordClip(state.clip);
}
function renderClipView(remote) { ui.clipFrom = remote; emit(); }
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
    if (reg.active) reg.active.postMessage({ type: "sl-room", room: state.network.id, base: httpBase, device: state.device.id });
  } catch (e) { console.warn("push subscribe failed", e); }
}
async function unsubscribePush() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
    if (sub) await sub.unsubscribe();
  } catch { /* ignore */ }
}
async function resetPush() {
  await unsubscribePush();
  const PN = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;
  window.__slFcmToken = null;
  if (PN) { try { await PN.unregister(); } catch { /* ignore */ } }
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
  ui.startup.available = true;
  emit();
  tauriInvoke("get_autostart").then((on) => { if (typeof on === "boolean") { ui.startup.on = on; emit(); } }).catch(() => {});
  if (!localStorage.getItem("sl:askedAutostart")) {
    localStorage.setItem("sl:askedAutostart", "1");
    setTimeout(() => openModal("startup"), 800);
  }
}
async function setStartup(on) {
  try {
    await tauriInvoke("set_autostart", { enable: on });
    ui.startup.on = on;
    emit();
    toast("good", on ? "Startup enabled" : "Startup disabled", on ? "Streamlined will open quietly in the tray when you sign in." : "Streamlined will no longer launch automatically.");
  } catch (err) { toast("danger", "Couldn't update startup setting", String(err)); }
}
function answerStartup(yes) {
  closeModal();
  if (yes) setStartup(true);
}

function enterStoreMode() {
  storeCopy = true;
  ui.startup.available = false;
  ui.update.store = true;
  ui.update.status = "This copy came from the Microsoft Store, which keeps it up to date automatically.";
  emit();
}

async function checkForUpdates(manual) {
  if (storeCopy) return;
  ui.update.status = "Checking for updates…";
  ui.update.latest = null;
  emit();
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
      ui.update.latest = latest;
      ui.update.status = "Version v" + latest + " is available (you have v" + APP_VERSION + ").";
      if (manual) toast("good", "Update available", "Version v" + latest + " is ready to install.");
    } else {
      ui.update.status = "You're up to date (v" + APP_VERSION + ").";
      if (manual) toast("good", "Up to date", "You're on the latest version.");
    }
  } catch {
    ui.update.status = manual ? "Couldn't reach the update server — check your connection." : "Update check unavailable.";
  }
  updateRollbackUI();
}
function applyUpdate() {
  if (storeCopy || !state.update || !state.update.latest) return;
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
function updateRollbackUI() {
  if (storeCopy) return;
  ui.update.rollback = true;
  emit();
}
// "Roll Back" opens a picker listing every prior release; choosing one opens
// that build's signed installer page.
async function openRollbackList() {
  ui.rollback = { loading: true, rels: [], error: false };
  openModal("rollback");
  try {
    const r = await fetch(UPDATE_CONFIG.releasesApi + "?per_page=15", {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const rels = (await r.json())
      .filter((rel) => !rel.draft && !rel.prerelease)
      .filter((rel) => semverGt(APP_VERSION, String(rel.tag_name || "").replace(/^v/, "")));
    ui.rollback = {
      loading: false, error: false,
      rels: rels.map((rel) => ({ tag: rel.tag_name, url: rel.html_url, date: new Date(rel.published_at || rel.created_at).toLocaleDateString() }))
    };
  } catch {
    ui.rollback = { loading: false, rels: [], error: true };
  }
  emit();
}

/* ====================================================================
   UI WIRING
   ==================================================================== */
function openModal(name) { ui.modal = name; emit(); }
function closeModal() { ui.modal = null; emit(); }
function dismissModal() {
  if (ui.modal === "incoming") answerOffer(false);
  else if (ui.modal === "rename") settleRename(null);
  else if (ui.modal === "preview") closePreview();
  else if (ui.modal === "link") { stopScan(); closeModal(); }
  else closeModal();
}

function setActiveTab(name) { ui.tab = name; emit(); }
if (typeof window !== "undefined") window.__slQuick = () => setActiveTab("overview");

let _toastId = 0;
function toast(kind, title, msg) {
  const id = ++_toastId;
  ui.toasts = [...ui.toasts, { id, kind, title, msg }];
  emit();
  setTimeout(() => { ui.toasts = ui.toasts.filter((t) => t.id !== id); emit(); }, 4200);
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
  ui.offer = { name: meta.name, size: meta.size, from: deviceName(meta.from) };
  openModal("incoming");
}
function answerOffer(accept) {
  if (currentOffer) { (accept ? acceptOffer : declineOffer)(currentOffer); state.pendingOffers.delete(currentOffer.tid); }
  closeIncoming();
}
function closeIncoming() {
  closeModal();
  currentOffer = null;
  ui.offer = null;
  if (state.pendingOffers.size) setTimeout(showNextOffer, 250);
}
function showNextOffer() {
  if (currentOffer || ui.modal === "rename") return;
  const next = state.pendingOffers.values().next();
  if (!next.done) showIncomingPrompt(next.value);
}

/* ---- theme ---- */
function applyTheme(theme) {
  const root = document.documentElement;
  root.classList.add("theme-swap");
  root.setAttribute("data-theme", theme);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-swap")));
  state.settings.theme = theme; saveSettings();
  emit();
}

/* ---- file selection ---- */
let _renameResolve = null;
function promptRename(file) {
  if (currentOffer) return Promise.resolve(null);
  return new Promise((resolve) => {
    _renameResolve = resolve;
    ui.rename = { sub: '"' + file.name + '" looks like a default name. Give it a clearer one? (optional)', value: file.name };
    openModal("rename");
  });
}
function settleRename(value) {
  closeModal();
  const r = _renameResolve; _renameResolve = null;
  if (r) r(value);
  showNextOffer();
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
    emit();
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

  // wake-from-background: re-announce presence before judging anyone offline
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") onResume(); });
  window.addEventListener("focus", onResume);
  window.addEventListener("online", onResume);
  window.addEventListener("hashchange", () => { if (/[?&#]join=/.test(location.hash)) location.reload(); });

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

  // Desktop: the Store copy skips the startup setting and the self-updater;
  // the direct-download copy gets both. Everywhere else just checks for updates.
  if (detectShell() === "tauri") {
    // The native side owns the save folder; mirror it here for display. A folder
    // chosen before 1.4.4 only lived in this page, so it has to be picked again.
    tauriInvoke("get_save_folder").then((dir) => {
      if ((dir || null) !== (state.settings.saveFolder || null)) { state.settings.saveFolder = dir || null; saveSettings(); emit(); }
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

  emit();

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

  // Scanned or shared link: #?join=CODE joins straight away (older links used ?join=).
  let joinParam = null;
  try {
    joinParam = new URLSearchParams(location.search).get("join") || new URLSearchParams(location.hash.replace(/^#\??/, "")).get("join");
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
  openModal("link");
}
function setSeg(which) { ui.seg = which; emit(); }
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
function showCode(code) { ui.code = code; emit(); }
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

function beginScan() { ui.scanning = true; emit(); }
async function startScan(video) {
  if (!scanSupported() || !video) return;
  try {
    _scanStop = false;
    _scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } }, audio: false
    });
    video.srcObject = _scanStream;
    video.setAttribute("playsinline", "");
    await video.play();
  } catch {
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
      if (code) { stopScan(); doJoin(code); return; }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
}
function stopScan() {
  _scanStop = true;
  if (_scanStream) { _scanStream.getTracks().forEach((t) => t.stop()); _scanStream = null; }
  if (ui.scanning) { ui.scanning = false; emit(); }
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
  ui.tabNotice = code;
  emit();
}

async function doJoin(raw) {
  const code = String(raw || "").trim().toUpperCase();
  if (code.length !== 6) { toast("warn", "Invalid code", "Pairing codes are 6 characters."); return; }
  if (state.network && state.network.code === code) { toast("info", "Already linked", "This device is already on that network."); closeModal(); return; }
  const ok = await startNetwork(code);
  if (ok) {
    closeModal();
    maybeRequestNotifyPermission();
    toast("good", "Linked", "Joined network " + code + ".");
    setTimeout(() => { if (countActive() > MAX_DEVICES) toast("warn", "Network full", "This network already has 6 devices."); }, 600);
  }
}

/* ---- boot (module scripts run after parse; handle both states) ---- */
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();

export {
  state, ui, MAX_DEVICES, APP_VERSION, DAY_MS, peerRoute, isLive,
  deviceName, sortedDevices, canSendTo, countActive, isTrusted, hasCopy, rateText, folderSaveAvailable, scanSupported,
  targetOptions, currentTarget, chooseTarget, historyView, setHistQuery,
  sendSelected, sendFilesTo, addFiles, reuseClip, forgetClip, clearClips, toggleDevicePref, clipShared, ownFolderFor, filesFromDrop, withPathName, removeSelected, clearSelected,
  removeQueued, dismissTransfer, retryTransfer,
  confirmPair, toggleTrust, forgetDevice, leaveNetwork,
  previewHistory, closePreview, downloadHistory, downloadMany, openSaved, revealSaved,
  chooseSaveFolder, clearSaveFolder, clearHistory, renameDevice, setSetting,
  setClipLocal, openLink, toggleTheme, setActiveTab,
  openLinkModal, startPairing, setSeg, createFreshCode, doJoin, copyCode, beginScan, startScan, stopScan,
  answerOffer, settleRename, closeModal, dismissModal, closeTabNotice, dismissDownloadBox,
  checkForUpdates, applyUpdate, openRollbackList, setStartup, answerStartup,
  handleMessage, Transport, promptRename
};
