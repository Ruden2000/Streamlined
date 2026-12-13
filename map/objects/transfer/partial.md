---
type: object
title: Partial
description: Bytes kept from an interrupted receive so a retry resumes instead of restarting
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/app.js
---

# Partial

A partial is one entry of `state.partials`, keyed by file id (`fid`): the bytes already received for a file whose transfer broke off, kept so the next attempt resumes.

## Why this shape

Retrying a large file from zero is the common complaint, so the receiver parks what it has. The next `accept` asks the sender to start from that offset. The key is a stable per-file id rather than the transfer id, because a retry is a new transfer.

## Shape

- `fid = name|size|lastModified`, computed by the sender and sent in `offer`: `src/app.js:560-563`, `src/app.js:526`
- Entry: `{ blob, received, ordered }`: `src/state.js:31-33`, `src/app.js:769-774`
- Stashed on watchdog timeout, decrypt failure, or a short completion: `src/app.js:715`, `src/app.js:830`, `src/app.js:873`
- Reused by `acceptOffer`, which sends `resumeFrom = received` (`src/app.js:729-746`). The sender clamps it and starts there (`src/app.js:601`, `src/app.js:620`).
- Deleted on success: `src/app.js:879`. Memory only, cleared on leave: `src/app.js:264`
- Only an ordered receive is parked: an out-of-order one would keep `received` without the unfolded chunks, so resuming would skip bytes (`src/app.js:771`).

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

- Source: `src/app.js:768-774`
