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
   ==================================================================== */
import { uid } from "./util.js";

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
    this.peers = new Map();        // peerId -> { pc, dc, open, pending: [] }
    this.fallback = null;          // BroadcastTransport if signaling fails
    this._opened = false;
    this._retries = 0;
    this._reTimer = null;
    this.onLive = opts.onLive || (() => {});   // (bool) signalling reachable?
  }

  /* Is the signalling socket actually up right now? "Linked" in the UI used to
     mean "we once connected", which is how a suspended phone could sit there
     claiming to be linked while being absent from the room entirely. */
  isLive() { return !!(this.ws && this.ws.readyState === 1); }

  start() {
    this._stopped = false;
    this._connectSignaling();
  }

  // NOTE: distinct from _connect(peerId, initiator) below, which builds a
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
    this._failTimer = setTimeout(() => { if (!this._opened) this._onDrop(); }, 3500);
    ws.onopen = () => {
      this._opened = true;
      this._retries = 0;
      clearTimeout(this._failTimer);
      ws.send(JSON.stringify({ type: "join", room: this.room, id: this.selfId }));
      // Signalling is back: the same-browser stand-in is no longer needed.
      if (this.fallback) { try { this.fallback.stop(); } catch {} this.fallback = null; }
      this.onLive(true);
    };
    ws.onmessage = (e) => { try { this._onSignal(JSON.parse(e.data)); } catch {} };
    ws.onerror = () => this._onDrop();
    ws.onclose = () => this._onDrop();
  }

  /* Any loss of the signalling socket — first-connect failure, a network
     change, or the OS suspending the app — lands here. Previously a socket
     that dropped AFTER connecting was simply ignored, so the device stayed
     "linked" forever while silently absent from its room. */
  _onDrop() {
    if (this._stopped) return;
    clearTimeout(this._failTimer);
    const everOpened = this._opened;
    this._opened = false;
    if (this.ws) {
      try { this.ws.onopen = this.ws.onmessage = this.ws.onerror = this.ws.onclose = null; this.ws.close(); } catch {}
      this.ws = null;
    }
    this.onLive(false);
    // Never reached the server at all: fall back to same-browser messaging so
    // two tabs still work — but keep retrying the real socket underneath.
    if (!everOpened && !this.fallback) this._useFallback();
    this._scheduleReconnect();
  }

  _scheduleReconnect() {
    if (this._stopped || this._reTimer) return;
    const step = Math.min(this._retries++, 5);
    const delay = Math.min(1000 * Math.pow(2, step), 15000) + Math.floor(Math.random() * 400);
    this._reTimer = setTimeout(() => { this._reTimer = null; this._connectSignaling(); }, delay);
  }

  /* Called when the app returns to the foreground or the network comes back:
     don't sit through the backoff, retry immediately. */
  resume() {
    if (this._stopped || this.isLive()) return;
    clearTimeout(this._reTimer); this._reTimer = null;
    this._retries = 0;
    this._connectSignaling();
  }

  _useFallback() {
    if (this.fallback || this._stopped) return;
    console.warn("[transport] signaling unreachable — using BroadcastChannel (same-browser only) while retrying");
    this.fallback = new BroadcastTransport({ selfId: this.selfId, room: this.room, onMessage: this.onMessage, onBinary: this.onBinary, onOpen: this.onOpen, onClose: this.onClose });
    this.fallback.start();
  }

  _onSignal(m) {
    if (m.type === "peers") { for (const pid of m.peers) this._connect(pid, true); }
    else if (m.type === "signal") { this._handleSignal(m.from, m.data); }
    else if (m.type === "peer-left") { this._closePeer(m.id); }
    else if (m.type === "full") { console.warn("[transport] room full"); }
    else if (m.type === "notify") { this._deliver(m); }  // Worker-relayed; _mid de-dupes vs the P2P copy
    // "peer-joined" is informational; the newcomer initiates, so we wait.
  }

  _connect(peerId, initiator) {
    if (this.peers.has(peerId)) return this.peers.get(peerId);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer = { pc, dc: null, open: false, pending: [] };
    this.peers.set(peerId, peer);

    pc.onicecandidate = (e) => { if (e.candidate) this._signal(peerId, { candidate: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(pc.connectionState)) this._closePeer(peerId);
    };

    if (initiator) {
      const dc = pc.createDataChannel("data", { ordered: true });
      this._setupDc(peerId, dc);
      pc.createOffer()
        .then((o) => pc.setLocalDescription(o))
        .then(() => this._signal(peerId, { sdp: pc.localDescription }))
        .catch((e) => console.warn("offer failed", e));
    } else {
      pc.ondatachannel = (e) => this._setupDc(peerId, e.channel);
    }
    return peer;
  }

  _setupDc(peerId, dc) {
    dc.binaryType = "arraybuffer";
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.dc = dc;
    dc.onopen = () => { peer.open = true; this.onOpen(peerId); };
    dc.onclose = () => { peer.open = false; };
    dc.onmessage = (e) => {
      // Control messages are JSON strings; file payloads arrive as raw binary.
      if (typeof e.data === "string") { try { const m = JSON.parse(e.data); m._from = peerId; this._deliver(m); } catch {} }
      else this.onBinary(peerId, e.data);
    };
  }

  async _handleSignal(from, data) {
    let peer = this.peers.get(from);
    if (data.sdp) {
      // A new offer for a peer we already hold means their side restarted
      // (app resumed, network changed). Replace the stale connection rather
      // than applying the offer to a dead one.
      if (data.sdp.type === "offer" && peer) { this._closePeer(from); peer = null; }
      if (!peer) peer = this._connect(from, false);
      await peer.pc.setRemoteDescription(data.sdp);
      // flush any ICE candidates that arrived before the remote description
      for (const c of peer.pending.splice(0)) { try { await peer.pc.addIceCandidate(c); } catch {} }
      if (data.sdp.type === "offer") {
        const ans = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(ans);
        this._signal(from, { sdp: peer.pc.localDescription });
      }
    } else if (data.candidate) {
      if (peer && peer.pc.remoteDescription && peer.pc.remoteDescription.type) {
        try { await peer.pc.addIceCandidate(data.candidate); } catch {}
      } else if (peer) {
        peer.pending.push(data.candidate);
      }
    }
  }

  _signal(to, data) {
    if (this.ws && this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify({ type: "signal", to, from: this.selfId, data }));
  }

  _closePeer(peerId) {
    const p = this.peers.get(peerId);
    if (!p) return;
    try { p.pc.close(); } catch {}
    this.peers.delete(peerId);
    this.onClose(peerId);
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
    if (this.ws && this.ws.readyState === this.ws.OPEN) this.ws.send(data);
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
    clearTimeout(this._failTimer);
    clearTimeout(this._reTimer); this._reTimer = null;
    if (this.fallback) { this.fallback.stop(); this.fallback = null; }
    if (this.ws) { try { this.ws.close(); } catch {} this.ws = null; }
    for (const p of this.peers.values()) { try { p.pc.close(); } catch {} }
    this.peers.clear();
  }
}

/* -------------------- factory -------------------- */
export function createTransport(opts) {
  const hasWebRTC = typeof RTCPeerConnection !== "undefined";
  if (opts.signalingUrl && hasWebRTC) return new WebRTCTransport(opts);
  return new BroadcastTransport(opts);
}
