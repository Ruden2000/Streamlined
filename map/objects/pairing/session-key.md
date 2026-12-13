---
type: object
title: Session key
description: Per-pair AES-GCM key from a throwaway ECDH exchange salted by the pairing code; encrypts every file chunk and clip
cluster: pairing
universe: live
status: verified
verified: 2026-12-12 @ c44975b
entity: src/crypto.js
---

# Session key

The session key is the per-pair AES-256-GCM key held on each device record as `d.sessionKey`. It is derived from a throwaway ECDH P-256 keypair made at network start (`state.network.keys`).

## Why this shape

The pairing code alone used to be the key: one static key for every session, open to offline attack and fully exposed if the code leaked. Now each launch makes a fresh keypair. Recorded traffic stays unreadable even if the code leaks later, and a relay that lacks the code derives a different key. The code does not stop a relay that knows it, which is why the [Device identity](device-identity.md) signs this key (`src/crypto.js:35-55`).

## Shape

- Keypair: ECDH P-256, made per `startNetwork`, never stored: `src/crypto.js:56-62`, `src/app.js:169-176`
- Derivation: HKDF-SHA256 over the ECDH bits, with salt `SHA-256("streamlined-pair:" + code)` and info `"streamlined-session-v2|" + sorted device ids`, giving AES-GCM 256: `src/crypto.js:64-75`. The ids are sorted so both sides feed HKDF the same info.
- Derived only after the peer's identity signature checks out. An unsigned (pre-1.5.1) or forged key gets no session key: `src/app.js:286-298`
- A new `pk` from a peer (the peer restarted) clears `sessionKey`, `verified` and `digits` until the new key checks out: `src/app.js:275-278`
- Released for use only on a confirmed pair: `keyForPeer` returns null unless `verified`: `src/app.js:324-327`

## Connected to

- **owns:** encryption of file chunks, legacy chunks and clips
- **owned-by:** the device record in [Roster](roster.md) (memory only)
- **joins:** [Device identity](device-identity.md), [Pairing code and room](pairing-code-and-room.md) (salt), [Binary frame](../transfer/binary-frame.md), [Synced clipboard](../transfer/synced-clipboard.md)
- **looks-like-but-is-not:** [Network key](network-key.md), which is local-only and encrypts history and copies

## If you change this

- **Hits:** sending (`src/app.js:609`, `src/app.js:626`, `src/app.js:630`), receiving (`src/app.js:846`, `src/app.js:851`), and clips (`src/app.js:1260-1271`). Changing the salt or info means a device on the older build derives a different key, every chunk fails, and the receiver reports "Could not decrypt" (`src/app.js:818-825`). Ship every platform together. Covered by `test/session.test.js`.
- **Does not hit:** [Pair digits](pair-digits.md), which come from identities and do not move. History and copies are not touched, and neither is the Worker.

## Surfaces

| Surface | Role |
|---|---|
| app | derives, uses, discards on restart |
| peers | contribute the other half |
| Worker | never sees it |

## See

- Source: `src/crypto.js:35-75`
