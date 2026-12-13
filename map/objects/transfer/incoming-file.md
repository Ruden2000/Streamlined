---
type: object
title: Incoming file
description: "Receiver-side state for a file in flight: chunks folded into a Blob, watchdog, size check"
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/app.js
---

# Incoming file

An incoming file is one entry of `state.incoming`, keyed by `tid`: the bytes of a file being received, and the checks it must pass before it counts as arrived.

## Why this shape

A long video used to be kept as thousands of typed arrays and could take the tab down. Bytes are now folded into a disk-backed Blob every 4 MB (`src/app.js:776-790`). Decryption is async while `complete` is not, so `complete` could overtake the last chunks. Each transfer now runs its chunks on one promise chain, which `complete` waits for (`src/app.js:836-848`, `src/app.js:867`).

## Shape

- `{ meta: { tid, fid, name, size, mime, from }, fid, blob, pending, pendingBytes, ordered, received, chain, _stall }`: `src/app.js:730-738`, `src/app.js:843`, `src/app.js:712`
- Accept picks up any [Partial](partial.md) for the same `fid`: `src/app.js:726-748`
- Only chunks from the device that offered the file count: `src/app.js:842`, `src/app.js:866`
- An out-of-order chunk switches the transfer to keep-everything-and-sort: `src/app.js:806`, `src/app.js:793-801`
- Watchdog: 45 s without a chunk fails the receive and keeps the bytes: `src/app.js:707-720`
- Size check: `received` must equal the offered size, or the receive fails. A short file is stashed for resume. The sender gets the `reason` (`src/app.js:870-878`).
- The receiver scans the rebuilt file again, then sends `received`: `src/app.js:882-896`

## Connected to

- **owns:** received bytes until arrival
- **owned-by:** `state.incoming` (memory, `src/state.js:21`)
- **joins:** [Binary frame](binary-frame.md), [Partial](partial.md), [Scan and quarantine](scan-and-quarantine.md), [Saved copy](saved-copy.md), [Save folder](../platforms/save-folder.md)
- **looks-like-but-is-not:** [Transfer record](transfer-record.md), which is the board row for the same `tid`

## If you change this

- **Hits:** the size check decides whether a `received` receipt goes out, so it hits the sender's Delivered state. The `fid` key hits [Partial](partial.md). `FLUSH_BYTES` trades memory against Blob churn. No unit test reaches this code, because `app.js` exports nothing.
- **Does not hit:** the chunk size. The receiver takes sizes from each payload (`src/state.js:9-10`).

## Surfaces

| Surface | Role |
|---|---|
| receiver code | writes |
| download box (UI) | shows progress (`src/app.js:751-765`, drawn at `src/ui/App.jsx:124`) |

## See

- Source: `src/app.js:678-917`
