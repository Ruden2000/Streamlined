---
type: object
title: Device identity
description: One ECDSA P-256 keypair per install that signs every handshake; the thing a person confirms once
cluster: pairing
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/crypto.js
---

# Device identity

The device identity is a long-lived ECDSA P-256 keypair (`Crypto.newIdentity`, held at runtime as `state.identity`). It vouches for each connection's throwaway key, so a person compares digits once per pair rather than once per connection.

## Why this shape

Session keys are new on every connection, so nothing about them can be confirmed once and remembered. The identity is the stable part: it signs the handshake, peers check the signature, and confirming the digits pins it. The private half is non-extractable, so it can sign but cannot be read out of IndexedDB.

## Shape

- `{ privateKey: CryptoKey (ECDSA, non-extractable, sign/verify), pub: base64 raw P-256 point }`: `newIdentity` in `src/crypto.js`
- A signature covers the code, both device ids, the identity, the throwaway key, the nonce, the peer's commitment and both WebRTC certificate fingerprints: `_signed` in `src/handshake.js`. It is checked in `onReveal`, and a malformed key counts as a failed check.
- Stored in IndexedDB `streamlined` → store `meta` → key `"identity"`: `loadIdentity` in `src/app.js`, `src/store.js`
- Loaded once per process. `identityReady ||= loadIdentity()` stops two calls from minting two identities: `src/app.js`
- With no IndexedDB (some private modes) a new identity is made every launch, and peers must confirm again: `loadIdentity`
- Sent to peers as `ik` in the handshake's second message

## Connected to

- **owns:** the signature (`sig`) in each handshake
- **owned-by:** the install. It shares the IndexedDB database with [Saved copy](../transfer/saved-copy.md).
- **joins:** [Session key](session-key.md) (signs it), [Pair digits](pair-digits.md) (pin it), [Roster](roster.md) (`pinnedIk` is a peer's identity)
- **looks-like-but-is-not:** the device id in [Device profile](device-profile.md), which is a random uuid in localStorage and not a key

## If you change this

- **Hits:** every pinned pair. Changing the curve or the export format makes each peer's `pinnedIk` stop matching, so every device shows "Device identity changed" and must be confirmed again (`settleSession` in `src/app.js`). Wiping the browser's IndexedDB has the same effect. Android's cloud backup is off so the identity can't be copied to another phone. Covered by `test/handshake.test.js`.
- **Does not hit:** [Network key](network-key.md) or history encryption. The Worker never sees the identity, because the handshake travels over the peer link.

## Surfaces

| Surface | Role |
|---|---|
| app (every shell) | writes once, reads every session |
| peers | read `ik`, verify `sig` |
| person | sees it only through the six digits |

## See

- Source: `src/crypto.js`
