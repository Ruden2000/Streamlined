---
type: object
title: Partial
description: Bytes kept from an interrupted receive so a retry resumes instead of restarting
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: src/app.js
---

# Partial

A partial is one entry of `state.partials`, keyed by file id (`fid`): the bytes already received for a file whose transfer broke off, kept so the next attempt resumes.

## Why this shape

Retrying a large file from zero is the common complaint, so the receiver parks what it has. The next `accept` asks the sender to start from that offset. The key is a stable per-file id rather than the transfer id, because a retry is a new transfer.

## Shape

- `fid = name|size|lastModified`, computed by the sender and sent in `offer`: `src/app.js:552-555`, `src/app.js:518`
- Entry: `{ blob, received, ordered }`: `src/state.js:31-33`, `src/app.js:771-776`
- Stashed on watchdog timeout, decrypt failure, or a short completion: `src/app.js:707`, `src/app.js:832`, `src/app.js:875`
- Reused by `acceptOffer`, which sends `resumeFrom = received` (`src/app.js:721-738`). The sender clamps it and starts there (`src/app.js:593`, `src/app.js:612`).
- Deleted on success: `src/app.js:881`. Memory only, cleared on leave: `src/app.js:260`
- Gap: `stashPartial` folds pending chunks only on the ordered path (`src/app.js:774`, `src/app.js:787`). A partial from an out-of-order transfer keeps `received`, but not the unfolded chunks, so a resume would skip bytes it never kept. Ordered channels make this path rare (`src/transport.js:218`).

## Connected to

- **owns:** parked bytes
- **owned-by:** `state.partials`
- **joins:** [Incoming file](incoming-file.md), [Message protocol](../transport/message-protocol.md) (`fid`, `resumeFrom`)
- **looks-like-but-is-not:** [Saved copy](saved-copy.md), which is a finished file kept for re-download

## If you change this

- **Hits:** the `fid` formula exists on both sides, so the sender computes it and the receiver keys by it. Persisting partials would make the [Network key](../pairing/network-key.md) and storage caps matter.
- **Does not hit:** the sender's record, beyond `resumeFrom`.

## Surfaces

| Surface | Role |
|---|---|
| receiver | writes, reuses |
| sender | honours `resumeFrom` |

## See

- Source: `src/app.js:770-776`
