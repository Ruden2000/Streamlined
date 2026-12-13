---
type: object
title: History entry
description: A finished transfer kept on this device, encrypted with the network key
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: src/app.js
---

# History entry

A history entry is one item of `state.history`: a finished send or receive, shown as Delivered or Arrived and kept per network.

## Why this shape

History and incidents are saved together as one encrypted blob, so one write keeps them consistent. Inline base64 copies used to live here, and localStorage's ~5 MB origin cap could never hold them. Copies moved to IndexedDB, and only a `hasCopy` flag stays (`src/store.js:4-7`).

## Shape

- `{ id, ts, name, size, type, dir, peer, status: "sent" | "received", scan, route, hasCopy?, savedPath?, blobB64? }`: `src/app.js:666`, `src/app.js:905`, `src/app.js:913`, `src/app.js:965`, `src/app.js:973`
- `addHistory` assigns `id` and `ts`, puts the entry first, prunes and saves: `src/app.js:924-931`
- Persisted with incidents as AES-GCM under the [Network key](../pairing/network-key.md) in `sl:hist:<roomId>`. If storage is full, the oldest inline copies are dropped and the save retried: `src/app.js:47-63`
- Cap: `max(recentInMemory, downloadableCopies)`: `src/app.js:1005-1016`. Incidents cap at 50: `src/app.js:1017-1025`
- `blobB64` is pre-1.2 and leftover. It is read at `src/app.js:973` and capped at `src/app.js:1013-1015`.

## Connected to

- **owns:** the metadata of finished transfers, and the incident list
- **owned-by:** one network
- **joins:** [Saved copy](saved-copy.md) (`hasCopy`), [Save folder](../platforms/save-folder.md) (`savedPath`), [Scan and quarantine](scan-and-quarantine.md) (incidents)
- **looks-like-but-is-not:** [Transfer record](transfer-record.md)

## If you change this

- **Hits:** `loadHistory` has no migration and takes old entries as they are (`src/app.js:72`). The renderers are `buildHistRow` and `renderHistory` (`src/app.js:1499-1569`). Changing the key or cipher empties history (see [Network key](../pairing/network-key.md)).
- **Does not hit:** peers. History is never sent.

## Surfaces

| Surface | Role |
|---|---|
| history panel (UI) | renders, previews, downloads |
| app | writes on finish |

## See

- Source: `src/app.js:47-75`, `src/app.js:921-1025`
