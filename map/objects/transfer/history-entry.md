---
type: object
title: History entry
description: A finished transfer kept on this device, encrypted with the network key
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/app.js
---

# History entry

A history entry is one item of `state.history`: a finished send or receive, shown as Delivered or Arrived and kept per network.

## Why this shape

History and incidents are saved together as one encrypted blob, so one write keeps them consistent. Inline base64 copies used to live here, and localStorage's ~5 MB origin cap could never hold them. Copies moved to IndexedDB, and only a `hasCopy` flag stays (`src/store.js:4-7`).

## Shape

- `{ id, ts, name, size, type, dir, peer, status: "sent" | "received", scan, route, hasCopy?, savedPath?, blobB64? }`: `src/app.js:669`, `src/app.js:898`, `src/app.js:906`, `src/app.js:958`, `src/app.js:966`
- `addHistory` assigns `id` and `ts`, puts the entry first, prunes and saves: `src/app.js:917-924`
- Persisted with incidents as AES-GCM under the [Network key](../pairing/network-key.md) in `sl:hist:<roomId>`. If storage is full, the oldest inline copies are dropped and the save retried: `src/app.js:47-63`
- Cap: `max(recentInMemory, downloadableCopies)`: `src/app.js:998-1009`. Incidents cap at 50: `src/app.js:1010-1018`
- `blobB64` is pre-1.2 and leftover. It is read at `src/app.js:966` and capped at `src/app.js:1006-1008`.

## Connected to

- **owns:** the metadata of finished transfers, and the incident list
- **owned-by:** one network
- **joins:** [Saved copy](saved-copy.md) (`hasCopy`), [Save folder](../platforms/save-folder.md) (`savedPath`), [Scan and quarantine](scan-and-quarantine.md) (incidents)
- **looks-like-but-is-not:** [Transfer record](transfer-record.md)

## If you change this

- **Hits:** `loadHistory` has no migration and takes old entries as they are (`src/app.js:72`). The views are `historyView` (`src/app.js:1161-1169`) and `HistRow` (`src/ui/rows.jsx:63-87`). Changing the key or cipher empties history (see [Network key](../pairing/network-key.md)).
- **Does not hit:** peers. History is never sent.

## Surfaces

| Surface | Role |
|---|---|
| history panel (UI) | renders, previews, downloads |
| app | writes on finish |

## See

- Source: `src/app.js:47-75`, `src/app.js:914-1018`
