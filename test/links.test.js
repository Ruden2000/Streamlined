import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { WebRTCTransport } from "../src/transport.js";

let pcs, nets, answers;
class FakePC {
  constructor() {
    this.connectionState = "new"; this.signalingState = "stable";
    this.localDescription = this.remoteDescription = null; this.offers = []; pcs.push(this);
  }
  createDataChannel() { this.channel = { send() {}, bufferedAmount: 0 }; return this.channel; }
  async createOffer(o) { this.offers.push(o || {}); return { type: "offer", sdp: "a=fingerprint:sha-256 PC" + pcs.indexOf(this) + "\r\nn=" + this.offers.length }; }
  async createAnswer() { return { type: "answer", sdp: "a=fingerprint:sha-256 PC" + pcs.indexOf(this) + "\r\n" }; }
  async setLocalDescription(d) { this.localDescription = d; this.signalingState = d.type === "offer" ? "have-local-offer" : "stable"; }
  async setRemoteDescription(d) { this.remoteDescription = d; this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable"; }
  async addIceCandidate() {}
  close() { this.connectionState = "closed"; }
  state(s) { this.connectionState = s; this.onconnectionstatechange(); }
}
class FakeWS {
  constructor() { this.readyState = 0; this.sent = []; nets.push(this); }
  send(d) { this.sent.push(d); if (d === "ping" && answers) queueMicrotask(() => this.onmessage && this.onmessage({ data: "pong" })); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen(); }
  recv(m) { this.onmessage({ data: typeof m === "string" ? m : JSON.stringify(m) }); }
  signals() { return this.sent.filter((d) => d !== "ping").map((d) => JSON.parse(d)).filter((m) => m.type === "signal").map((m) => m.data); }
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const events = [];
let t;
async function joined(selfId, peers) {
  t = new WebRTCTransport({ selfId, room: "r", signalingUrl: "ws://x", onOpen: (p) => events.push("open " + p), onClose: (p) => events.push("close " + p), onReplaced: () => events.push("replaced"), onFull: () => events.push("full") });
  t.start(); nets[0].open(); nets[0].recv({ type: "peers", peers });
  await settle();
  return nets[0];
}
const openLink = (id) => { const p = t.peers.get(id); p.pc.signalingState = "stable"; p.pc.state("connected"); p.dc.onopen(); return p; };

beforeEach(() => { answers = true; pcs = []; nets = []; events.length = 0; vi.useFakeTimers(); globalThis.WebSocket = FakeWS; globalThis.RTCPeerConnection = FakePC; });
afterEach(() => { t.stop(); vi.useRealTimers(); delete globalThis.WebSocket; delete globalThis.RTCPeerConnection; });

describe("keeping a link up", () => {
  it("restarts ICE on the same connection after a dropout instead of closing it", async () => {
    await joined("a", ["b"]);
    const p = openLink("b");
    p.pc.state("disconnected");
    await vi.advanceTimersByTimeAsync(3000);
    expect(p.pc.offers.at(-1)).toEqual({ iceRestart: true });
    p.pc.signalingState = "stable"; p.pc.state("connected");
    await vi.advanceTimersByTimeAsync(20000);
    expect(t.peers.get("b")).toBe(p);
    expect(events).toEqual(["open b"]);
  });

  it("asks the side that made the link to restart it", async () => {
    const ws = await joined("a", []);
    ws.recv({ type: "peer-joined", id: "b" });
    ws.recv({ type: "signal", from: "b", data: { cid: "c1", sdp: { type: "offer", sdp: "a=fingerprint:sha-256 REMOTE\r\n" } } });
    await settle();
    const p = t.peers.get("b"); p.dc = {}; t._setupDc("b", p.dc); openLink("b");
    p.pc.state("disconnected");
    await vi.advanceTimersByTimeAsync(3000);
    expect(ws.signals().at(-1)).toEqual({ cid: "c1", restart: true });
    expect(t.binding("b").peer).toBe("sha-256 remote");
  });

  it("gives up on a dead link after a while and builds a new one", async () => {
    await joined("a", ["b"]);
    openLink("b").pc.state("failed");
    await vi.advanceTimersByTimeAsync(18000);
    expect(events).toEqual(["open b", "close b"]);
    expect(pcs.length).toBe(2);
  });

  it("keeps trying a device that is in the room but never connects", async () => {
    await joined("a", ["b"]);
    await vi.advanceTimersByTimeAsync(75000);
    expect(pcs.length).toBeGreaterThan(2);
    nets[0].recv({ type: "peer-left", id: "b" });
    const n = pcs.length;
    await vi.advanceTimersByTimeAsync(120000);
    expect(pcs.length).toBe(n);
  });

  it("does not cut a working link because the other side lost its signalling socket", async () => {
    const ws = await joined("a", ["b"]);
    openLink("b");
    ws.recv({ type: "peer-left", id: "b" });
    expect(t.peers.has("b")).toBe(true);
    expect(events).toEqual(["open b"]);
  });

  it("keeps using open links while the signalling server is down", async () => {
    await joined("a", ["b"]);
    const p = openLink("b"), sent = [];
    p.dc.send = (d) => sent.push(JSON.parse(d).type);
    nets[0].onclose();
    await vi.advanceTimersByTimeAsync(30000);
    t.send({ type: "ping" });
    expect(t.fallback).toBeNull();
    expect(sent).toEqual(["ping"]);
  });

  it("settles two offers that cross: the lower id's stands", async () => {
    const offer = { cid: "theirs", sdp: { type: "offer", sdp: "x" } };
    let ws = await joined("a", ["b"]);
    const mine = t.peers.get("b");
    ws.recv({ type: "signal", from: "b", data: offer }); await settle();
    expect(t.peers.get("b")).toBe(mine);
    t.stop(); nets = []; pcs = [];
    ws = await joined("z", ["b"]);
    ws.recv({ type: "signal", from: "b", data: offer }); await settle();
    expect(t.peers.get("b").cid).toBe("theirs");
    expect(ws.signals().at(-1).sdp.type).toBe("answer");
  });
});

describe("keeping the signalling socket honest", () => {
  it("notices a socket that died silently and reconnects", async () => {
    await joined("a", []);
    answers = false;
    await vi.advanceTimersByTimeAsync(45000);
    expect(nets.length).toBeGreaterThan(1);
  });

  it("checks the socket at once when the app wakes", async () => {
    await joined("a", []);
    answers = false;
    t.resume();
    await vi.advanceTimersByTimeAsync(5000);
    expect(nets.length).toBe(2);
  });

  it("stays on a server that never answers pings", async () => {
    answers = false;
    t = new WebRTCTransport({ selfId: "a", room: "r", signalingUrl: "ws://x" });
    t.start(); nets[0].open();
    await vi.advanceTimersByTimeAsync(120000);
    expect(nets.length).toBe(1);
  });

  it("yields to a newer window until this one is used again", async () => {
    await joined("a", []);
    nets[0].onclose({ code: 4001 });
    await vi.advanceTimersByTimeAsync(60000);
    expect(events).toEqual(["replaced"]);
    expect(nets.length).toBe(1);
    t.resume();
    expect(nets.length).toBe(2);
  });

  it("fetches new relay credentials before the old ones run out", async () => {
    const refreshIce = vi.fn(async () => [{ urls: "turn:new" }]);
    t = new WebRTCTransport({ selfId: "a", room: "r", signalingUrl: "ws://x", refreshIce, iceFresh: true });
    t.start(); nets[0].open();
    await vi.advanceTimersByTimeAsync(11 * 3600e3);
    expect(refreshIce).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 3600e3);
    expect(refreshIce).toHaveBeenCalledTimes(1);
    expect(t.iceServers).toEqual([{ urls: "turn:new" }]);
  });
});
