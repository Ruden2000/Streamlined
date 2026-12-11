/* ====================================================================
   crypto.js — AES-256-GCM via Web Crypto
   ==================================================================== */
import { bytesToB64, b64ToBytes } from "./util.js";

export const Crypto = {
  ok: !!(window.crypto && window.crypto.subtle),
  async deriveKey(code) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: enc.encode("streamlined-v1-pairing-salt"), iterations: 100000, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  },
  async encrypt(key, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes);
    return { iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) };
  },
  async decrypt(key, ivB64, ctB64) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(ivB64) }, key, b64ToBytes(ctB64));
    return new Uint8Array(pt);
  },
  /* Raw-bytes variants used by the binary wire format: no base64 round-trip,
     which keeps large payloads from being inflated ~33% and copied twice. */
  async encryptRaw(key, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes);
    return { iv, ct: new Uint8Array(ct) };
  },
  async decryptRaw(key, iv, ct) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return new Uint8Array(pt);
  },
  /* ==================================================================
     PER-SESSION KEYS (v2)
     ------------------------------------------------------------------
     The pairing code alone used to BE the key: one static AES key derived
     from ~2^30 of entropy, identical for every session. Anyone who recorded
     traffic could attack it offline, and learning the code once exposed
     everything ever sent.

     Now each device makes a throwaway ECDH keypair per session, peers swap
     public keys over the data channel, and the session key is
     HKDF(ECDH shared secret, salt = the pairing code). That means:
       • recorded traffic can't be decrypted later even if the code leaks
         (forward secrecy — the private keys never leave memory), and
       • someone relaying the handshake without the code derives a
         different key.
     The code alone does NOT stop a relay that knows it (the code travels in
     join links and QR codes). That is what the identity keys below are for:
     each session key is signed by the device's long-lived identity, and a
     person confirms the pair's six digits once, after which the identity is
     pinned.
     ================================================================== */
  async newSessionKeys() {
    return crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  },
  async exportPublic(keyPair) {
    const raw = await crypto.subtle.exportKey("raw", keyPair.publicKey);
    return bytesToB64(new Uint8Array(raw));
  },
  /* Both sides must feed HKDF the same info, so peer ids are sorted. */
  async deriveSessionKey(privateKey, peerPublicB64, code, idA, idB) {
    const peerPub = await crypto.subtle.importKey(
      "raw", b64ToBytes(peerPublicB64), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: peerPub }, privateKey, 256);
    const hkdfKey = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const enc = new TextEncoder();
    const salt = await crypto.subtle.digest("SHA-256", enc.encode("streamlined-pair:" + code));
    const info = enc.encode("streamlined-session-v2|" + [idA, idB].sort().join("|"));
    return crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(salt), info },
      hkdfKey, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  },
  /* ---- device identity: one ECDSA keypair for the life of the install ---- */
  async newIdentity() {
    // Private half non-extractable: it can sign, but can't be read out of the store.
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const pub = bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
    return { privateKey: kp.privateKey, pub };
  },
  /* What a signature covers: the session key, for this network, from this device. */
  _helloBytes(code, deviceId, sessionPub) {
    return new TextEncoder().encode("streamlined-hello-v1|" + code + "|" + deviceId + "|" + sessionPub);
  },
  async signSession(identity, code, deviceId, sessionPub) {
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.privateKey, this._helloBytes(code, deviceId, sessionPub));
    return bytesToB64(new Uint8Array(sig));
  },
  async verifySession(identityPub, sig, code, deviceId, sessionPub) {
    try {
      const key = await crypto.subtle.importKey("raw", b64ToBytes(identityPub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64ToBytes(sig), this._helloBytes(code, deviceId, sessionPub));
    } catch { return false; }   // malformed key or signature is just a failed check
  },
  /* Six digits both devices show for a pair. Built from the two identities, so
     they stay the same every session and only need comparing once. */
  async pairDigits(identityA, identityB, code) {
    const tag = new Uint8Array(await crypto.subtle.digest(
      "SHA-256", new TextEncoder().encode("streamlined-pair-v1|" + code + "|" + [identityA, identityB].sort().join("|"))));
    const n = ((tag[0] << 16) | (tag[1] << 8) | tag[2]) % 1000000;
    return String(n).padStart(6, "0");
  },

  async sha256hex(str) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
};
