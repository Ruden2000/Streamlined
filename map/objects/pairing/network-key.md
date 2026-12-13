---
type: object
title: Network key
description: PBKDF2 key from the pairing code that scrambles local history and saved copies; never used on the wire
cluster: pairing
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/crypto.js
---

# Network key

The network key is `state.network.key`, an AES-256-GCM key derived from the pairing code. It encrypts this device's history, incidents and re-downloadable copies, and nothing that travels.

## Why this shape

It used to be the transfer key. It was demoted when per-session keys arrived (`src/crypto.js:38-41`). It now only stops casual reading of local storage. The code it comes from sits in localStorage beside it, so it does not protect against someone with the device (`src/app.js:165`, `src/store.js:9-13`).

## Shape

- PBKDF2-SHA256 over the code, fixed salt `"streamlined-v1-pairing-salt"`, 100,000 iterations, giving AES-GCM 256: `src/crypto.js:8-14`
- Made in `startNetwork`: `src/app.js:165`, `src/app.js:176`
- Encrypts history and incidents as one blob in `sl:hist:<roomId>`: `src/app.js:47-75`
- Encrypts saved copies in IndexedDB: `src/app.js:955`, `src/app.js:971`

## Connected to

- **owns:** readability of [History entry](../transfer/history-entry.md) and [Saved copy](../transfer/saved-copy.md)
- **owned-by:** [Pairing code and room](pairing-code-and-room.md)
- **joins:** none on the wire
- **looks-like-but-is-not:** [Session key](session-key.md)

## If you change this

- **Hits:** history decryption. A new salt, iteration count or KDF makes `loadHistory` fail. Its catch silently resets history and incidents to empty (`src/app.js:74`), and every saved copy reads as "stored copy unreadable" (`src/app.js:973`). Plan a migration that decrypts with the old key first.
- **Does not hit:** peers, the Worker or version skew. The key is local only, so devices may differ.

## Surfaces

| Surface | Role |
|---|---|
| app | derives on join, encrypts, decrypts |

## See

- Source: `src/crypto.js:8-14`
