---
type: object
title: Device identity
description: One ECDSA P-256 keypair per install that signs each session key; the thing a person confirms once
cluster: pairing
universe: live
status: verified
verified: 2026-12-12 @ c44975b
entity: src/crypto.js
---

# Device identity

The device identity is a long-lived ECDSA P-256 keypair (`Crypto.newIdentity`, held at runtime as `state.identity`). It vouches for each session's throwaway key, so a person compares digits once per pair rather than once per session.

## Why this shape

Session keys are new every launch, so nothing about them can be confirmed once and remembered. The identity is the stable part: it signs the session key, peers check the signature, and the six digits are built from the two identities. The private half is non-extractable, so it can sign but cannot be read out of IndexedDB.

## Shape

- `{ privateKey: CryptoKey (ECDSA, non-extractable, sign/verify), pub: base64 raw P-256 point }`: `src/crypto.js:77-82`
- A signature covers `"streamlined-hello-v1|" + code + "|" + deviceId + "|" + sessionPub`: `src/crypto.js:84-90`. It is checked at `src/crypto.js:91-96`, and a malformed key counts as a failed check.
- Stored in IndexedDB `streamlined` → store `meta` → key `"identity"`: `src/app.js:129-140`, `src/store.js:15-18`
- Loaded once per process. `identityReady ||= loadIdentity()` stops two calls from minting two identities: `src/app.js:128`, `src/app.js:172`
- With no IndexedDB (some private modes) a new identity is made every launch, and peers must confirm again: `src/app.js:136-139`
- Sent to peers as `ik` inside the device profile, next to `pk` and `sig`: `src/app.js:119-125`

## Connected to

- **owns:** the signature (`sig`) over this session's key
- **owned-by:** the install. It shares the IndexedDB database with [Saved copy](../transfer/saved-copy.md).
- **joins:** [Session key](session-key.md) (signs it), [Pair digits](pair-digits.md) (input), [Roster](roster.md) (`pinnedIk` is a peer's identity)
- **looks-like-but-is-not:** the device id in [Device profile](device-profile.md), which is a random uuid in localStorage and not a key

## If you change this

- **Hits:** every pinned pair. Changing the curve, the export format or the hello string makes each peer's `pinnedIk` stop matching, so every device shows "Device identity changed" and must be confirmed again (`src/app.js:307-309`). [Pair digits](pair-digits.md) change too. Wiping the browser's IndexedDB has the same effect. Covered by `test/session.test.js`.
- **Does not hit:** [Network key](network-key.md) or history encryption. The Worker never sees the identity, because hello travels over the peer link.

## Surfaces

| Surface | Role |
|---|---|
| app (every shell) | writes once, reads every session |
| peers | read `ik`, verify `sig` |
| person | sees it only through the six digits |

## See

- Source: `src/crypto.js`
