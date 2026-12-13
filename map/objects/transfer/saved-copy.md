---
type: object
title: Saved copy
description: Re-downloadable received file in IndexedDB, encrypted with the network key and capped by a setting
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/store.js
---

# Saved copy

A saved copy is a received file kept in IndexedDB so it can be previewed or downloaded again from history. It is encrypted with the [Network key](../pairing/network-key.md).

## Why this shape

IndexedDB stores binary natively, and its quota is a share of free disk, so the setting is the limit rather than the browser (`src/store.js:9-11`). Saving runs encrypt, write, mark, prune. In a batch, one file's prune used to delete another file's fresh copy before it was marked. Copy work is now serialized, and keys still being written are never pruned (`src/app.js:939-950`).

## Shape

- Database `streamlined` v1, stores `copies` and `meta`: `src/store.js:15-35`
- Key `<roomId>:<historyId>`, value `{ iv, ct, type }`: `src/app.js:937`, `src/app.js:952-968`
- Not kept above 64 MiB; those files go to disk at arrival instead: `src/app.js:934-936`
- Count cap `settings.downloadableCopies` (default 3, `src/state.js:28`), enforced by `pruneCopies`: `src/app.js:983-1002`
- Read back by `loadCopy`, which also reads pre-1.2 inline copies: `src/app.js:970-979`

## Connected to

- **owns:** encrypted file bytes
- **owned-by:** [History entry](history-entry.md) (`hasCopy`)
- **joins:** [Network key](../pairing/network-key.md). It shares the database with [Device identity](../pairing/device-identity.md), which lives in the `meta` store.
- **looks-like-but-is-not:** [Partial](partial.md), or a file in the [Save folder](../platforms/save-folder.md)

## If you change this

- **Hits:** clearing the whole IndexedDB database also wipes the device identity, so every pair must be confirmed again. `Store.clear()` empties only `copies` (`src/store.js:57`). A `DB_VERSION` bump runs `onupgradeneeded` (`src/store.js:27-31`).
- **Does not hit:** history metadata, which lives in localStorage.

## Surfaces

| Surface | Role |
|---|---|
| history panel | preview, download, download all |
| settings | copies slider |

## See

- Source: `src/store.js`, `src/app.js:931-1002`
