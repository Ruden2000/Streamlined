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
  async encrypt(key, bytes, aad) {
    const { iv, ct } = await this.encryptRaw(key, bytes, aad);
    return { iv: bytesToB64(iv), ct: bytesToB64(ct) };
  },
  async decrypt(key, ivB64, ctB64, aad) {
    return this.decryptRaw(key, b64ToBytes(ivB64), b64ToBytes(ctB64), aad);
  },
  /* Raw-bytes variants used by the binary wire format: no base64 round-trip,
     which keeps large payloads from being inflated ~33% and copied twice. */
  async encryptRaw(key, bytes, aad) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, ...(aad && { additionalData: aad }) }, key, bytes);
    return { iv, ct: new Uint8Array(ct) };
  },
  async decryptRaw(key, iv, ct, aad) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv, ...(aad && { additionalData: aad }) }, key, ct);
    return new Uint8Array(pt);
  },
  /* ---- device identity: one ECDSA keypair for the life of the install ---- */
  async newIdentity() {
    // Private half non-extractable: it can sign, but can't be read out of the store.
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const pub = bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
    return { privateKey: kp.privateKey, pub };
  },
  async sha256b64(str) {
    return bytesToB64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str))));
  },

  async sha256hex(str) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
};
