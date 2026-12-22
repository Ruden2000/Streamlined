/* ====================================================================
   transport.js — message transport behind one interface.
   --------------------------------------------------------------------
   Two backends, same API:
     • WebRTCTransport     — real peer-to-peer DataChannels over WebRTC,
                             using a WebSocket signaling server only to
                             exchange SDP/ICE. File bytes go P2P; the
                             server never sees content. Mesh up to 6.
     • BroadcastTransport  — same-browser tabs via BroadcastChannel
                             (localStorage fallback). Used when no
                             signaling URL is configured, or as automatic
                             fallback if the signaling socket won't open.

   Interface (createTransport returns an object):
     start()                  begin connecting
     send(msg)                msg._to set => unicast; else broadcast
     bufferedAmount(peerId)   bytes queued (for backpressure); 0 if N/A
     stop()                   tear down

   Callbacks (passed in opts):
     onMessage(msg)           a peer message arrived (already _from-stamped)
     onOpen(peerId|null)      a peer link opened (null = "announce broadly")
     onClose(peerId)          a peer link closed
     onFull()                 the room already has its six devices
     onReplaced()             another window took over this device's place
   ==================================================================== */
import { uid } from "./util.js";

const CONNECT_MS = 20000;
const HEAL_AFTER_MS = 2500;
const HEAL_GIVE_UP_MS = 15000;
const RETRY_MAX_MS = 60000;
const BEAT_MS = 20000;
const PROBE_MS = 3000;
const SOCKET_OPEN_MS = 8000;
const ICE_MAX_AGE_MS = 12 * 3600 * 1000;
export const REPLACED = 4001;

const fingerprint = (desc) =>
  [...new Set([...((desc && desc.sdp) || "").matchAll(/^a=fingerprint:(\S+ \S+)/gim)].map((m) => m[1].toLowerCase()))].sort().join(",");

class BaseTransport {
  constructor(opts) {
    this.selfId = opts.selfId;
    this.room = opts.room;
    this.onMessage = opts.onMessage || (() => {});
    this.onBinary = opts.onBinary || (() => {});
    this.onOpen = opts.onOpen || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.seen = new Set();
  }
  _stamp(msg) { msg._mid = uid(); msg._from = this.selfId; return msg; }
  _deliver(msg) {
    if (!msg || msg._from === this.selfId) return;
    if (msg._mid) {
      if (this.seen.has(msg._mid)) return;
      this.seen.add(msg._mid);
      // Duplicates arrive seconds apart (P2P vs Worker copy); pings alone would
      // otherwise grow this forever. A Set iterates oldest-first.
      if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
    }
    if (msg._to && msg._to !== this.selfId) return;
    this.onMessage(msg);
  }
  bufferedAmount() { return 0; }
  // Raw ArrayBuffer to one peer. File payloads take this path so they are not
  // inflated ~33% by base64 or copied through JSON.
  sendRaw() { return false; }
  isLive() { return true; }   // local-only backends are always reachable
  async route() { return "local"; }   // same-browser tabs: no network path at all
  binding() { return { self: "local", peer: "local" }; }
  resume() {}
  // Default: a broadcast notify is just a normal broadcast (BroadcastChannel
  // backend). WebRTCTransport overrides this to also cross the signaling socket.
  notifyAll(msg) { this.send(msg); }
}

/* -------------------- BroadcastChannel (same browser) -------------------- */
export class BroadcastTransport extends BaseTransport {
  start() {
    const ch = "sl-net-" + this.room;
    if (typeof BroadcastChannel !== "undefined") {
      this.bc = new BroadcastChannel(ch);
      this.bc.onmessage = (e) => {
        const d = e.data;
        if (d && d.__bin) {
          if (d._from !== this.selfId && (!d._to || d._to === this.selfId)) this.onBinary(d._from, d.buf);
          return;
        }
        this._deliver(d);
      };
      this.mode = "bc";
    } else {
      this.lsKey = "sl:bus:" + ch;
      this._onStorage = (e) => { if (e.key === this.lsKey && e.newValue) this._deliver(JSON.parse(e.newValue)); };
      window.addEventListener("storage", this._onStorage);
      this.mode = "ls";
    }
    setTimeout(() => this.onOpen(null), 0); // announce broadly once ready
  }
  send(msg) {
    this._stamp(msg);
    if (this.mode === "bc") this.bc.postMessage(msg);
    else localStorage.setItem(this.lsKey, JSON.stringify(msg));
  }
  sendRaw(peerId, buf) {
    if (this.mode !== "bc") return false;
    this.bc.postMessage({ __bin: 1, _from: this.selfId, _to: peerId, buf });
    return true;
  }
  stop() {
    if (this.bc) { this.bc.close(); this.bc = null; }
    if (this._onStorage) { window.removeEventListener("storage", this._onStorage); this._onStorage = null; }
  }
}

/* -------------------- WebRTC (real cross-device) -------------------- */
export class WebRTCTransport extends BaseTransport {
  constructor(opts) {
    super(opts);
    this.signalingUrl = opts.signalingUrl;
    this.iceServers = opts.iceServers || [{ urls: "stun:stun.l.google.com:19302" }];
    this.refreshIce = opts.refreshIce || null;
    this._iceAt = opts.iceFresh ? Date.now() : 0;
    this.peers = new Map();        // peerId -> { pc, dc, open, pending: [], cid, initiator }
    this.members = new Set();
    this._retryTimers = new Map();
    this._tries = new Map();
    this._signalChains = new Map();
    this.fallback = null;          // BroadcastTransport if signaling fails
    this._opened = false;
    this._everOpened = false;
    this._replaced = false;
    this._serverPongs = false;
    this._awaitingPong = false;
    this._retries = 0;
    this._reTimer = null;
    this.onLive = opts.onLive || (() => {});   // (bool) signalling reachable?
    this.onFull = opts.onFull || (() => {});
    this.onReplaced = opts.onReplaced || (() => {});
  }

  /* Is the signalling socket actually up right now? "Linked" in the UI used to
     mean "we once connected", which is how a suspended phone could sit there
     claiming to be linked while being absent from the room entirely. */
  isLive() { return !!(this.ws && this.ws.readyState === 1); }

  start() {
    this._stopped = false;
    this._beatTimer = setInterval(() => this._beat(), BEAT_MS);
    this._connectSignaling();
  }

  _beat() {
    if (this.refreshIce && !this._refreshing && Date.now() - this._iceAt > ICE_MAX_AGE_MS) {
      this._refreshing = true;
      this.refreshIce()
        .then((servers) => { if (servers) { this.iceServers = servers; this._iceAt = Date.now(); } })
        .catch(() => {})
        .finally(() => { this._refreshing = false; });
    }
    if (!this.isLive()) return;
    if (this._serverPongs && this._awaitingPong) return this._onDrop();
    this._ping();
  }
  _ping() {
    this._awaitingPong = true;
    try { this.ws.send("ping"); } catch { this._onDrop(); }
  }
  _probe() {
    if (!this.isLive() || !this._serverPongs || this._probeTimer) return;
    this._ping();
    this._probeTimer = setTimeout(() => {
      this._probeTimer = null;
      if (this._awaitingPong && this.isLive()) this._onDrop();
    }, PROBE_MS);
  }

  // NOTE: distinct from _connect(peerId, cid) below, which builds a
  // peer connection. These are different layers; do not merge the names.
  _connectSignaling() {
    if (this._stopped) return;
    // room rides in the URL so a Cloudflare Worker can route to the right
    // Durable Object before accepting the socket (the Node dev server ignores it)
    const sep = this.signalingUrl.includes("?") ? "&" : "?";
    const url = this.signalingUrl + sep + "room=" + encodeURIComponent(this.room);
    let ws;
    try { ws = new WebSocket(url); }
    catch { return this._onDrop(); }
    this.ws = ws;
    // If the socket never opens (no server reachable), treat it as a drop.
    clearTimeout(this._failTimer);
    this._failTimer = setTimeout(() => { if (!this._opened) this._onDrop(); }, SOCKET_OPEN_MS);
    ws.onopen = () => {
      this._opened = this._everOpened = true;
      this._retries = 0;
      this._awaitingPong = false;
      clearTimeout(this._failTimer);
      ws.send(JSON.stringify({ type: "join", room: this.room, id: this.selfId, takeover: true }));
      this._ping();
      // Signalling is back: the same-browser stand-in is no longer needed.
      if (this.fallback) { try { this.fallback.stop(); } catch {} this.fallback = null; }
      this.onLive(true);
    };
    ws.onmessage = (e) => {
      this._awaitingPong = false;
      if (e.data === "pong") { this._serverPongs = true; return; }
      try { this._onSignal(JSON.parse(e.data)); } catch {}
    };
    ws.onerror = () => this._onDrop();
    ws.onclose = (e) => {
      if (e && e.code === REPLACED) { this._replaced = true; this.onReplaced(); }
      this._onDrop();
    };
  }

  /* Any loss of the signalling socket — first-connect failure, a network
     change, or the OS suspending the app — lands here. Previously a socket
     that dropped AFTER connecting was simply ignored, so the device stayed
     "linked" forever while silently absent from its room. */
  _onDrop() {
    if (this._stopped) return;
    clearTimeout(this._failTimer);
    clearTimeout(this._probeTimer); this._probeTimer = null;
    this._opened = false;
    if (this.ws) {
      try { this.ws.onopen = this.ws.onmessage = this.ws.onerror = this.ws.onclose = null; this.ws.close(); } catch {}
      this.ws = null;
    }
    this.onLive(false);
    // Never reached the server at all: fall back to same-browser messaging so
    // two tabs still work — but keep retrying the real socket underneath.
    if (!this._everOpened && !this.fallback) this._useFallback();
    this._scheduleReconnect();
  }

  _scheduleReconnect() {
    if (this._stopped || this._replaced || this._reTimer) return;
    const step = Math.min(this._retries++, 5);
    const delay = Math.min(1000 * Math.pow(2, step), 15000) + Math.floor(Math.random() * 400);
    this._reTimer = setTimeout(() => { this._reTimer = null; this._connectSignaling(); }, delay);
  }

  /* Called when the app returns to the foreground or the network comes back:
     don't sit through the backoff, retry immediately. */
  resume() {
    if (this._stopped) return;
    this._tries.clear();
    if (this.isLive()) {
      this._probe();
      this._relink();
      return;
    }
    if (this.ws && !this._replaced) return;
    this._replaced = false;
    clearTimeout(this._reTimer); this._reTimer = null;
    this._retries = 0;
    this._connectSignaling();
  }

  _relink() {
    for (const [pid, peer] of [...this.peers]) if (peer.sick) this._heal(pid, peer);
    for (const pid of this.members) this._ensure(pid);
  }

  _useFallback() {
    if (this.fallback || this._stopped) return;
    console.warn("[transport] signaling unreachable — using BroadcastChannel (same-browser only) while retrying");
    this.fallback = new BroadcastTransport({ selfId: this.selfId, room: this.room, onMessage: this.onMessage, onBinary: this.onBinary, onOpen: this.onOpen, onClose: this.onClose });
    this.fallback.start();
  }

  _onSignal(m) {
    if (m.type === "peers") { this.members = new Set(m.peers); this._relink(); }
    else if (m.type === "peer-joined") { this.members.add(m.id); this._retryLater(m.id, 5000); }
    else if (m.type === "peer-left") {
      this.members.delete(m.id);
      const p = this.peers.get(m.id);
      if (p && !p.open) this._closePeer(m.id);
    }
    else if (m.type === "signal") {
      const run = (this._signalChains.get(m.from) || Promise.resolve())
        .then(() => this._handleSignal(m.from, m.data))
        .catch((e) => console.warn("signal failed", e));
      this._signalChains.set(m.from, run);
    }
    else if (m.type === "full") { console.warn("[transport] room full"); this.onFull(); }
    else if (m.type === "notify") { this._deliver(m); }  // Worker-relayed; _mid de-dupes vs the P2P copy
  }

  _ensure(peerId) {
    if (this._stopped || !this.isLive() || !this.members.has(peerId) || this.peers.has(peerId)) return;
    this._connect(peerId, null);
  }

  _retryLater(peerId, atLeast = 0) {
    if (this._stopped || !this.members.has(peerId) || this.peers.has(peerId) || this._retryTimers.has(peerId)) return;
    const n = this._tries.get(peerId) || 0;
    this._tries.set(peerId, n + 1);
    const wait = Math.max(atLeast, Math.min(1000 * 2 ** n, RETRY_MAX_MS))
      + (this.selfId < peerId ? 0 : 1500) + Math.floor(Math.random() * 400);
    this._retryTimers.set(peerId, setTimeout(() => { this._retryTimers.delete(peerId); this._ensure(peerId); }, wait));
  }

  _connect(peerId, theirCid) {
    clearTimeout(this._retryTimers.get(peerId)); this._retryTimers.delete(peerId);
    const initiator = theirCid === null;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer = { pc, dc: null, open: false, pending: [], cid: initiator ? uid() : theirCid, initiator, sick: false };
    this.peers.set(peerId, peer);
    peer.timer = setTimeout(() => { if (!peer.open) this._closePeer(peerId, peer); }, CONNECT_MS);

    pc.onicecandidate = (e) => { if (e.candidate) this._signal(peerId, { cid: peer.cid, candidate: e.candidate }); };
    pc.onconnectionstatechange = () => this._onLinkState(peerId, peer);

    if (initiator) {
      const dc = pc.createDataChannel("data", { ordered: true });
      this._setupDc(peerId, dc);
      this._offer(peerId, peer);
    } else {
      pc.ondatachannel = (e) => this._setupDc(peerId, e.channel);
    }
    return peer;
  }

  async _offer(peerId, peer, options) {
    try {
      await peer.pc.setLocalDescription(await peer.pc.createOffer(options));
      this._signal(peerId, { cid: peer.cid, sdp: peer.pc.localDescription });
    } catch (e) { console.warn("offer failed", e); }
  }

  _onLinkState(peerId, peer) {
    if (this.peers.get(peerId) !== peer) return;
    const st = peer.pc.connectionState;
    if (st === "connected") {
      peer.sick = false;
      clearTimeout(peer.healTimer); clearTimeout(peer.giveUp); peer.giveUp = null;
    } else if (st === "disconnected") {
      peer.sick = true;
      clearTimeout(peer.healTimer);
      peer.healTimer = setTimeout(() => this._heal(peerId, peer), HEAL_AFTER_MS);
    } else if (st === "failed") {
      peer.sick = true;
      if (peer.open) this._heal(peerId, peer); else this._closePeer(peerId, peer);
    } else if (st === "closed") this._closePeer(peerId, peer);
  }

  _heal(peerId, peer) {
    if (this.peers.get(peerId) !== peer || !peer.sick) return;
    if (!peer.giveUp) peer.giveUp = setTimeout(() => this._closePeer(peerId, peer), HEAL_GIVE_UP_MS);
    this._probe();
    if (!peer.initiator) this._signal(peerId, { cid: peer.cid, restart: true });
    else if (peer.pc.signalingState === "stable") this._offer(peerId, peer, { iceRestart: true });
  }

  _setupDc(peerId, dc) {
    dc.binaryType = "arraybuffer";
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.dc = dc;
    dc.onopen = () => {
      if (this.peers.get(peerId) !== peer) return;
      peer.open = true;
      clearTimeout(peer.timer);
      this._tries.delete(peerId);
      this.onOpen(peerId);
    };
    dc.onclose = () => { peer.open = false; this._closePeer(peerId, peer); };
    dc.onmessage = (e) => {
      if (this.peers.get(peerId) !== peer) return;
      // Control messages are JSON strings; file payloads arrive as raw binary.
      if (typeof e.data === "string") { try { const m = JSON.parse(e.data); m._from = peerId; this._deliver(m); } catch {} }
      else this.onBinary(peerId, e.data);
    };
  }

  async _handleSignal(from, data) {
    if (this._stopped || !from || !data) return;
    let peer = this.peers.get(from);
    const stale = peer && data.cid && data.cid !== peer.cid;
    if (data.restart) {
      if (peer && !stale && peer.initiator && peer.pc.signalingState === "stable") await this._offer(from, peer, { iceRestart: true });
    } else if (data.sdp && data.sdp.type === "offer") {
      if (peer && (stale || !data.cid)) {
        if (peer.initiator && !peer.open && this.selfId < from) {
          if (peer.pc.localDescription) this._signal(from, { cid: peer.cid, sdp: peer.pc.localDescription });
          return;
        }
        // A new offer for a peer we already hold means their side restarted
        // (app resumed, network changed). Replace the stale connection rather
        // than applying the offer to a dead one.
        this._closePeer(from, peer); peer = null;
      }
      if (!peer) peer = this._connect(from, data.cid);
      else if (peer.initiator || (peer.pc.remoteDescription && peer.pc.remoteDescription.sdp === data.sdp.sdp)) return;
      await peer.pc.setRemoteDescription(data.sdp);
      await this._flushCandidates(peer);
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      this._signal(from, { cid: peer.cid, sdp: peer.pc.localDescription });
    } else if (data.sdp) {
      if (!peer || stale || peer.pc.signalingState !== "have-local-offer") return;
      await peer.pc.setRemoteDescription(data.sdp);
      await this._flushCandidates(peer);
    } else if (data.candidate && peer && !stale) {
      if (peer.pc.remoteDescription && peer.pc.remoteDescription.type) {
        try { await peer.pc.addIceCandidate(data.candidate); } catch {}
      } else peer.pending.push(data.candidate);
    }
  }

  async _flushCandidates(peer) {
    for (const c of peer.pending.splice(0)) { try { await peer.pc.addIceCandidate(c); } catch {} }
  }

  _signal(to, data) {
    if (this.isLive()) this.ws.send(JSON.stringify({ type: "signal", to, from: this.selfId, data }));
  }

  _closePeer(peerId, only) {
    const p = this.peers.get(peerId);
    if (!p || (only && p !== only)) return;
    clearTimeout(p.timer); clearTimeout(p.healTimer); clearTimeout(p.giveUp);
    this.peers.delete(peerId);
    try { p.pc.close(); } catch {}
    this.onClose(peerId);
    this._retryLater(peerId);
  }

  binding(peerId) {
    if (this.fallback) return this.fallback.binding();
    const p = this.peers.get(peerId);
    if (!p) return null;
    const self = fingerprint(p.pc.localDescription), peer = fingerprint(p.pc.remoteDescription);
    return self && peer ? { self, peer } : null;
  }

  send(msg) {
    if (this.fallback) return this.fallback.send(msg);
    this._stamp(msg);
    const data = JSON.stringify(msg);
    if (msg._to) { const p = this.peers.get(msg._to); if (p && p.open) p.dc.send(data); }
    else for (const p of this.peers.values()) if (p.open) p.dc.send(data);
  }

  // Broadcast a message over P2P AND the signaling socket (one stamp, so the
  // Worker-relayed copy de-dupes against the P2P copy by _mid). The signaling
  // path is what reaches other devices' minimal background helpers.
  notifyAll(msg) {
    if (this.fallback) return this.fallback.send(msg);
    this._stamp(msg);
    const data = JSON.stringify(msg);
    for (const p of this.peers.values()) if (p.open) p.dc.send(data);
    if (this.isLive()) this.ws.send(data);
  }

  sendRaw(peerId, buf) {
    if (this.fallback) return this.fallback.sendRaw(peerId, buf);
    const p = this.peers.get(peerId);
    if (!p || !p.open || !p.dc) return false;
    try { p.dc.send(buf); return true; } catch { return false; }
  }

  bufferedAmount(peerId) {
    if (this.fallback) return 0;
    if (peerId && peerId !== "*") { const p = this.peers.get(peerId); return p && p.dc ? p.dc.bufferedAmount : 0; }
    let max = 0; for (const p of this.peers.values()) if (p.dc) max = Math.max(max, p.dc.bufferedAmount);
    return max;
  }

  // "direct" or "relay" (TURN) for a peer's live connection, read from the
  // selected ICE candidate pair; null while unknown. Read-only: it never
  // influences routing, it only reports what ICE chose.
  async route(peerId) {
    if (this.fallback) return "local";
    const p = this.peers.get(peerId);
    if (!p || !p.open || !p.pc || !p.pc.getStats) return null;
    try {
      const stats = await p.pc.getStats();
      let pair = null;
      stats.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId) || pair; });
      if (!pair) stats.forEach((s) => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s; });
      if (!pair) return null;
      const ends = [stats.get(pair.localCandidateId), stats.get(pair.remoteCandidateId)];
      return ends.some((c) => c && c.candidateType === "relay") ? "relay" : "direct";
    } catch { return null; }
  }

  stop() {
    this._stopped = true;
    clearInterval(this._beatTimer);
    clearTimeout(this._failTimer);
    clearTimeout(this._probeTimer);
    clearTimeout(this._reTimer); this._reTimer = null;
    for (const t of this._retryTimers.values()) clearTimeout(t);
    this._retryTimers.clear();
    this.members.clear();
    if (this.fallback) { this.fallback.stop(); this.fallback = null; }
    if (this.ws) { try { this.ws.onclose = this.ws.onerror = null; this.ws.close(); } catch {} this.ws = null; }
    const links = [...this.peers.values()];
    this.peers.clear();
    for (const p of links) { clearTimeout(p.timer); clearTimeout(p.healTimer); clearTimeout(p.giveUp); }
    setTimeout(() => { for (const p of links) { try { p.pc.close(); } catch {} } }, 250);
  }
}

/* -------------------- factory -------------------- */
export function createTransport(opts) {
  const hasWebRTC = typeof RTCPeerConnection !== "undefined";
  if (opts.signalingUrl && hasWebRTC) return new WebRTCTransport(opts);
  return new BroadcastTransport(opts);
}
