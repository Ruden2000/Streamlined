---
type: object
title: Session key
description: Two AES-GCM keys per connection, one each way, from a signed commit-then-reveal ECDH exchange
cluster: pairing
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/handshake.js
---
# Session key

The session keys are `d.keys = { send, recv }`: two AES-256-GCM keys that exist for one connection to one device. They come out of the handshake in `src/handshake.js`, protocol version `PROTO = 3`.

## Why this shape

Each connection makes its own throwaway ECDH key, so recorded traffic stays unreadable whatever leaks later. Three details close the ways a relay could sit in the middle:

- Each side sends a hash of its values first (the commitment) and reveals them only after the other side has committed. A relay can't search for a key that makes the [Pair digits](pair-digits.md) match.
- The identity signature covers both WebRTC certificate fingerprints, so it is worthless on any other connection.
- One key per direction means a frame can't be reflected back to its sender.

The pairing code is mixed in, but nothing relies on it being secret.

## Shape

- Messages: `{ type: "hs", step: 1, commit }`, then `{ step: 2, ik, pk, nonce, sig }`. `step: 0` means "I refused", so both screens warn: `sessionStep`, `onHandshake` in `src/app.js`
- `Handshake.start`, `onCommit`, `onReveal` in `src/handshake.js`. `onReveal` checks the commitment, then the signature, then derives the keys.
- Derivation: HKDF-SHA256 over the ECDH secret, salted with a SHA-256 of the whole transcript (code, both ids, identities, keys, nonces, fingerprints).
- Channel binding: `binding(peerId)` in `src/transport.js` reads the fingerprints from the local and remote descriptions. Without one, the handshake refuses to start.
- One session per link in `sessions`: `openSession` on link open, `closeSession` on link close, which clears `NO_SESSION` fields: `src/app.js`
- Use is gated: `keyForPeer` returns null unless the device is `verified`.

## Connected to

- **owns:** encryption of file frames and clips
- **owned-by:** the device record in [Roster](roster.md) (memory only)
- **joins:** [Device identity](device-identity.md), [Pair digits](pair-digits.md), [Binary frame](../transfer/binary-frame.md), [Synced clipboard](../transfer/synced-clipboard.md), [Peer transport](../transport/peer-transport.md)
- **looks-like-but-is-not:** [Network key](network-key.md), which is local-only and encrypts history and copies

## If you change this

- **Hits:** every device at once. Any change to the signed or hashed fields needs a new `PROTO`; a lower version on the other side shows "Needs update" and never transfers. Covered by `test/handshake.test.js` and `test/app.test.js`.
- **Does not hit:** existing pins, history, copies or the Worker.

## Surfaces

| Surface | Role |
|---|---|
| app | derives, uses, discards when the link closes |
| peers | contribute the other half |
| Worker | never sees it; the handshake runs over the data channel |

## See

- Source: `src/handshake.js`, `src/app.js` (`openSession` to `settleSession`)
