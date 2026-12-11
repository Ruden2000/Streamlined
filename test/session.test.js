import { describe, it, expect } from "vitest";
import { Crypto } from "../src/crypto.js";

/* The pairing code used to be the encryption key outright, so recorded traffic
   was attackable offline and one leaked code exposed every past session. These
   guard the replacement: an ephemeral ECDH exchange bound to the code. */

const A = "device-a", B = "device-b";

describe("per-session keys", () => {
  it("both peers derive the SAME key from the exchange", async () => {
    const [ka, kb] = [await Crypto.newSessionKeys(), await Crypto.newSessionKeys()];
    const [pa, pb] = [await Crypto.exportPublic(ka), await Crypto.exportPublic(kb)];
    const keyA = await Crypto.deriveSessionKey(ka.privateKey, pb, "ABC123", A, B);
    const keyB = await Crypto.deriveSessionKey(kb.privateKey, pa, "ABC123", A, B);

    const msg = new TextEncoder().encode("payload");
    const { iv, ct } = await Crypto.encrypt(keyA, msg);
    expect(new TextDecoder().decode(await Crypto.decrypt(keyB, iv, ct))).toBe("payload");
  });

  it("peer id ordering does not matter", async () => {
    const [ka, kb] = [await Crypto.newSessionKeys(), await Crypto.newSessionKeys()];
    const [pa, pb] = [await Crypto.exportPublic(ka), await Crypto.exportPublic(kb)];
    // each side naturally passes its own id first
    const keyA = await Crypto.deriveSessionKey(ka.privateKey, pb, "ABC123", A, B);
    const keyB = await Crypto.deriveSessionKey(kb.privateKey, pa, "ABC123", B, A);
    const { iv, ct } = await Crypto.encrypt(keyA, new TextEncoder().encode("x"));
    await expect(Crypto.decrypt(keyB, iv, ct)).resolves.toBeTruthy();
  });

  it("a relay that does not know the pairing code derives a different key", async () => {
    const [ka, kb] = [await Crypto.newSessionKeys(), await Crypto.newSessionKeys()];
    const [pa, pb] = [await Crypto.exportPublic(ka), await Crypto.exportPublic(kb)];
    const good = await Crypto.deriveSessionKey(ka.privateKey, pb, "ABC123", A, B);
    const wrong = await Crypto.deriveSessionKey(kb.privateKey, pa, "WRONG9", A, B);
    const { iv, ct } = await Crypto.encrypt(good, new TextEncoder().encode("secret"));
    await expect(Crypto.decrypt(wrong, iv, ct)).rejects.toBeTruthy();
  });

  it("FORWARD SECRECY: a new session never reuses the previous key", async () => {
    const mk = async () => {
      const [ka, kb] = [await Crypto.newSessionKeys(), await Crypto.newSessionKeys()];
      const [pa, pb] = [await Crypto.exportPublic(ka), await Crypto.exportPublic(kb)];
      return Crypto.deriveSessionKey(ka.privateKey, pb, "ABC123", A, B);
    };
    const first = await mk(), second = await mk();          // same code, new session
    const { iv, ct } = await Crypto.encrypt(first, new TextEncoder().encode("old traffic"));
    // knowing the code is no longer enough to read an earlier session
    await expect(Crypto.decrypt(second, iv, ct)).rejects.toBeTruthy();
  });

  it("both peers show the same pair digits, and a relay in between shows different ones", async () => {
    const [ia, ib, ie] = [await Crypto.newIdentity(), await Crypto.newIdentity(), await Crypto.newIdentity()];
    const onA = await Crypto.pairDigits(ia.pub, ib.pub, "ABC123");
    const onB = await Crypto.pairDigits(ib.pub, ia.pub, "ABC123");
    expect(onA).toBe(onB);
    expect(onA).toMatch(/^\d{6}$/);
    // A relay must swap in its own identity to sign its own session key
    expect(await Crypto.pairDigits(ia.pub, ie.pub, "ABC123")).not.toBe(onA);
  });

  it("a session key verifies only under the identity, network and device that signed it", async () => {
    const id = await Crypto.newIdentity(), other = await Crypto.newIdentity();
    const pk = await Crypto.exportPublic(await Crypto.newSessionKeys());
    const sig = await Crypto.signSession(id, "ABC123", A, pk);
    expect(await Crypto.verifySession(id.pub, sig, "ABC123", A, pk)).toBe(true);
    expect(await Crypto.verifySession(other.pub, sig, "ABC123", A, pk)).toBe(false);
    expect(await Crypto.verifySession(id.pub, sig, "WRONG9", A, pk)).toBe(false);
    expect(await Crypto.verifySession(id.pub, sig, "ABC123", B, pk)).toBe(false);
    const swapped = await Crypto.exportPublic(await Crypto.newSessionKeys());
    expect(await Crypto.verifySession(id.pub, sig, "ABC123", A, swapped)).toBe(false);
    expect(await Crypto.verifySession("bm90LWEta2V5", "bm9wZQ==", "ABC123", A, pk)).toBe(false);
    expect(id.privateKey.extractable).toBe(false);
  });

  it("keys are non-extractable", async () => {
    const [ka, kb] = [await Crypto.newSessionKeys(), await Crypto.newSessionKeys()];
    const key = await Crypto.deriveSessionKey(ka.privateKey, await Crypto.exportPublic(kb), "ABC123", A, B);
    expect(key.extractable).toBe(false);
  });
});
