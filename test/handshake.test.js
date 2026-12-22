import { describe, it, expect, beforeAll } from "vitest";
import { Crypto } from "../src/crypto.js";
import { Handshake } from "../src/handshake.js";

const CODE = "ABC123";
const enc = (s) => new TextEncoder().encode(s), dec = (b) => new TextDecoder().decode(b);
let ia, ib, ie;

beforeAll(async () => { [ia, ib, ie] = [await Crypto.newIdentity(), await Crypto.newIdentity(), await Crypto.newIdentity()]; });

const side = (identity, selfId, peerId, binding, code = CODE) => new Handshake({ identity, selfId, peerId, code, binding });
const pair = (fa = "FA", fb = "FB", codeB = CODE) => [side(ia, "a", "b", { self: fa, peer: fb }), side(ib, "b", "a", { self: fb, peer: fa }, codeB)];

async function run(a, b) {
  const [ca, cb] = [await a.start(), await b.start()];
  const [ra, rb] = [await a.onCommit(cb.commit), await b.onCommit(ca.commit)];
  return Promise.all([a.onReveal(rb), b.onReveal(ra)]);
}

describe("connection handshake", () => {
  it("gives both sides the same digits, each other's identity, and matching keys", async () => {
    const [atA, atB] = await run(...pair());
    expect(atA.digits).toBe(atB.digits);
    expect(atA.digits).toMatch(/^\d{6}$/);
    expect([atA.ik, atB.ik]).toEqual([ib.pub, ia.pub]);
    const { iv, ct } = await Crypto.encryptRaw(atA.keys.send, enc("hi"), enc("h"));
    expect(dec(await Crypto.decryptRaw(atB.keys.recv, iv, ct, enc("h")))).toBe("hi");
    await expect(Crypto.decryptRaw(atB.keys.recv, iv, ct, enc("other header"))).rejects.toBeTruthy();
  });

  it("uses a different, non-extractable key in each direction", async () => {
    const [atA] = await run(...pair());
    expect(atA.keys.send.extractable || atA.keys.recv.extractable).toBe(false);
    expect([atA.keys.send.usages, atA.keys.recv.usages]).toEqual([["encrypt"], ["decrypt"]]);
    const [again, other] = await run(...pair());
    const { iv, ct } = await Crypto.encryptRaw(again.keys.send, enc("x"));
    await expect(Crypto.decryptRaw(again.keys.recv, iv, ct)).rejects.toBeTruthy();
    expect(dec(await Crypto.decryptRaw(other.keys.recv, iv, ct))).toBe("x");
  });

  it("gives every connection fresh keys and digits", async () => {
    const [one] = await run(...pair()), [two, twoB] = await run(...pair());
    expect(one.digits).not.toBe(two.digits);
    const { iv, ct } = await Crypto.encryptRaw(one.keys.send, enc("old"));
    await expect(Crypto.decryptRaw(twoB.keys.recv, iv, ct)).rejects.toBeTruthy();
  });

  it("fails when the server swapped certificates to sit in the middle", async () => {
    const a = side(ia, "a", "b", { self: "FA", peer: "EVIL1" }), b = side(ib, "b", "a", { self: "FB", peer: "EVIL2" });
    await expect(run(a, b)).rejects.toThrow("bad signature");
  });

  it("fails for a different pairing code", async () => {
    await expect(run(...pair("FA", "FB", "WRONG9"))).rejects.toThrow("bad signature");
  });

  it("rejects a recorded handshake played back later", async () => {
    const [a, b] = pair();
    const cb = await b.start(), ca = await a.start();
    const recorded = await b.onCommit(ca.commit);
    const later = side(ia, "a", "b", { self: "FA", peer: "FB" });
    await later.start();
    await later.onCommit(cb.commit);
    await expect(later.onReveal(recorded)).rejects.toThrow("bad signature");
  });

  it("holds the other side to its commitment, so digits can't be searched for", async () => {
    const [a, b] = pair();
    await a.start();
    const cb = await b.start();
    await a.onCommit(cb.commit);
    const swapped = side(ie, "b", "a", { self: "FB", peer: "FA" });
    await swapped.start();
    await expect(a.onReveal(await swapped.onCommit(a.commit))).rejects.toThrow("commitment mismatch");
    await expect(a.onCommit("another")).rejects.toThrow();
  });

  it("shows different digits on each screen when a relay runs its own handshakes", async () => {
    const [atA] = await run(side(ia, "a", "b", { self: "FA", peer: "E1" }), side(ie, "b", "a", { self: "E1", peer: "FA" }));
    const [, atB] = await run(side(ie, "a", "b", { self: "E2", peer: "FB" }), side(ib, "b", "a", { self: "FB", peer: "E2" }));
    expect(atA.digits).not.toBe(atB.digits);
  });

  it("refuses its own commitment echoed back, and a link with no certificate to bind to", async () => {
    const [a] = pair();
    const { commit } = await a.start();
    await expect(a.onCommit(commit)).rejects.toThrow();
    expect(() => side(ia, "a", "b", null)).toThrow();
  });
});
