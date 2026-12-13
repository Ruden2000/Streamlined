import { describe, it, expect } from "vitest";
import { createTransport, BroadcastTransport, WebRTCTransport } from "../src/transport.js";

const make = (onMessage = () => {}) =>
  new BroadcastTransport({ selfId: "self", room: "r", onMessage });

describe("createTransport factory", () => {
  it("uses BroadcastChannel when no signaling URL is set", () => {
    const t = createTransport({ selfId: "a", room: "r" });
    expect(t).toBeInstanceOf(BroadcastTransport);
  });

  it("falls back to BroadcastChannel when WebRTC is unavailable (Node)", () => {
    // RTCPeerConnection is undefined in Node, so even with a signaling URL the
    // factory must degrade rather than construct an unusable WebRTC transport.
    const t = createTransport({ selfId: "a", room: "r", signalingUrl: "ws://x" });
    expect(t).toBeInstanceOf(BroadcastTransport);
  });
});

describe("message envelope (_stamp / _deliver)", () => {
  it("stamps outgoing messages with sender id and a message id", () => {
    const t = make();
    const msg = t._stamp({ type: "hello" });
    expect(msg._from).toBe("self");
    expect(typeof msg._mid).toBe("string");
  });

  it("delivers messages from other peers", () => {
    const got = [];
    const t = make((m) => got.push(m));
    t._deliver({ type: "hello", _from: "other" });
    expect(got).toHaveLength(1);
  });

  it("ignores the device's own echoed messages", () => {
    const got = [];
    const t = make((m) => got.push(m));
    t._deliver({ type: "hello", _from: "self" });
    expect(got).toHaveLength(0);
  });

  it("de-duplicates by message id", () => {
    const got = [];
    const t = make((m) => got.push(m));
    const dup = { type: "ping", _from: "other", _mid: "abc" };
    t._deliver(dup);
    t._deliver(dup);
    expect(got).toHaveLength(1);
  });

  it("keeps the de-dupe memory bounded, forgetting the oldest ids first", () => {
    const t = make(() => {});
    for (let i = 0; i < 5000; i++) t._deliver({ type: "ping", _from: "other", _mid: "m" + i });
    expect(t.seen.size).toBeLessThanOrEqual(2000);
    expect(t.seen.has("m4999")).toBe(true);    // recent ids still de-dupe
    expect(t.seen.has("m0")).toBe(false);
  });

  it("honors unicast addressing via _to", () => {
    const got = [];
    const t = make((m) => got.push(m));
    t._deliver({ type: "x", _from: "other", _to: "someone-else" }); // not for us
    t._deliver({ type: "y", _from: "other", _to: "self" });         // for us
    expect(got.map((m) => m.type)).toEqual(["y"]);
  });
});

describe("WebRTC notify relay", () => {
  it("delivers a Worker-relayed notify and de-dupes against the P2P copy by _mid", () => {
    const got = [];
    const t = new WebRTCTransport({ selfId: "self", room: "r", signalingUrl: "ws://x", onMessage: (m) => got.push(m) });
    const relayed = { type: "notify", _from: "other", _mid: "mid-1", name: "report.pdf" };
    t._onSignal(relayed);            // arrives via the signaling socket
    t._onSignal({ ...relayed });     // same _mid arrives again via P2P
    expect(got).toHaveLength(1);
    expect(got[0].name).toBe("report.pdf");
  });
});

describe("data channel sender id", () => {
  it("takes _from from the link, not from the message", () => {
    const got = [];
    const t = new WebRTCTransport({ selfId: "self", room: "r", signalingUrl: "ws://x", onMessage: (m) => got.push(m) });
    t.peers.set("p1", { pc: null, dc: null, open: false, pending: [] });
    const dc = {};
    t._setupDc("p1", dc);
    dc.onmessage({ data: JSON.stringify({ type: "decline", tid: "t1", _from: "p2", _mid: "m1" }) });
    dc.onmessage({ data: JSON.stringify({ type: "ping", _from: "self", _mid: "m2" }) });
    dc.onmessage({ data: "null" });
    expect(got.map((m) => [m.type, m._from])).toEqual([["decline", "p1"], ["ping", "p1"]]);
  });
});

describe("route() reports the ICE path", () => {
  const statsOf = (entries) => { const m = new Map(entries.map((e) => [e.id, e])); return m; };
  const peerWith = (stats) => ({ open: true, pc: { getStats: async () => stats } });
  const make = () => new WebRTCTransport({ selfId: "self", room: "r", signalingUrl: "ws://x" });

  it("says relay when either end of the selected pair is a TURN candidate", async () => {
    const t = make();
    t.peers.set("p", peerWith(statsOf([
      { id: "T", type: "transport", selectedCandidatePairId: "CP" },
      { id: "CP", type: "candidate-pair", localCandidateId: "L", remoteCandidateId: "R" },
      { id: "L", type: "local-candidate", candidateType: "relay" },
      { id: "R", type: "remote-candidate", candidateType: "srflx" }
    ])));
    expect(await t.route("p")).toBe("relay");
  });

  it("says direct for host/srflx pairs, found via the nominated pair when no transport stat", async () => {
    const t = make();
    t.peers.set("p", peerWith(statsOf([
      { id: "CP", type: "candidate-pair", nominated: true, state: "succeeded", localCandidateId: "L", remoteCandidateId: "R" },
      { id: "L", type: "local-candidate", candidateType: "host" },
      { id: "R", type: "remote-candidate", candidateType: "srflx" }
    ])));
    expect(await t.route("p")).toBe("direct");
  });

  it("is null for an unknown or closed peer, and local for same-browser tabs", async () => {
    const t = make();
    expect(await t.route("nobody")).toBeNull();
    t.peers.set("p", { open: false, pc: { getStats: async () => new Map() } });
    expect(await t.route("p")).toBeNull();
    expect(await new BroadcastTransport({ selfId: "a", room: "r" }).route("x")).toBe("local");
  });
});
