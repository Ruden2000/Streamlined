import { bytesToB64, b64ToBytes } from "./util.js";
import { Crypto } from "./crypto.js";

export const PROTO = 3;

const P256 = { name: "ECDH", namedCurve: "P-256" };
const ECDSA = { name: "ECDSA", hash: "SHA-256" };
const bytes = (s) => new TextEncoder().encode(s);
const pack = (...fields) => JSON.stringify(fields);

const commitment = (id, p) => Crypto.sha256b64(pack("streamlined-v3-commit", id, p.ik, p.pk, p.nonce));

export class Handshake {
  constructor({ identity, code, selfId, peerId, binding }) {
    if (!binding || !binding.self || !binding.peer) throw new Error("no channel binding");
    Object.assign(this, { identity, code, selfId, peerId, binding });
  }

  async start() {
    this.keys = await crypto.subtle.generateKey(P256, false, ["deriveBits"]);
    this.mine = {
      ik: this.identity.pub,
      pk: bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", this.keys.publicKey))),
      nonce: bytesToB64(crypto.getRandomValues(new Uint8Array(32)))
    };
    this.commit = await commitment(this.selfId, this.mine);
    return { step: 1, commit: this.commit };
  }

  _signed(from, to, p, theirCommit, fpFrom, fpTo) {
    return bytes(pack("streamlined-v3-sign", this.code, from, to, p.ik, p.pk, p.nonce, theirCommit, fpFrom, fpTo));
  }

  async onCommit(commit) {
    if (this.peerCommit) throw new Error("commitment already received");
    if (typeof commit !== "string" || commit === this.commit) throw new Error("bad commitment");
    this.peerCommit = commit;
    const { self, peer } = this.binding;
    const sig = await crypto.subtle.sign(ECDSA, this.identity.privateKey,
      this._signed(this.selfId, this.peerId, this.mine, commit, self, peer));
    return { step: 2, ...this.mine, sig: bytesToB64(new Uint8Array(sig)) };
  }

  async onReveal({ ik, pk, nonce, sig }) {
    const theirs = { ik, pk, nonce };
    if (!this.peerCommit) throw new Error("revealed before committing");
    if (await commitment(this.peerId, theirs) !== this.peerCommit) throw new Error("commitment mismatch");
    const { self, peer } = this.binding;
    const verifyKey = await crypto.subtle.importKey("raw", b64ToBytes(ik), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify(ECDSA, verifyKey, b64ToBytes(sig),
      this._signed(this.peerId, this.selfId, theirs, this.commit, peer, self))) throw new Error("bad signature");

    const sides = [[this.selfId, this.mine, self], [this.peerId, theirs, peer]]
      .map(([id, p, fp]) => [id, p.ik, p.pk, p.nonce, fp])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const transcript = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(pack("streamlined-v3", this.code, ...sides))));
    const peerKey = await crypto.subtle.importKey("raw", b64ToBytes(pk), P256, false, []);
    const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: peerKey }, this.keys.privateKey, 256);
    const root = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey", "deriveBits"]);
    this.keys = null;
    const hkdf = (...info) => ({ name: "HKDF", hash: "SHA-256", salt: transcript, info: bytes(pack(...info)) });
    const key = (from, to, use) => crypto.subtle.deriveKey(hkdf("key", from, to), root, { name: "AES-GCM", length: 256 }, false, [use]);
    const [send, recv, sas] = await Promise.all([
      key(this.selfId, this.peerId, "encrypt"),
      key(this.peerId, this.selfId, "decrypt"),
      crypto.subtle.deriveBits(hkdf("digits"), root, 64)
    ]);
    const digits = String(new DataView(sas).getBigUint64(0) % 1000000n).padStart(6, "0");
    return { ik, keys: { send, recv }, digits };
  }
}
