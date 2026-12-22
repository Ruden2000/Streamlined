---
type: object
title: Partial
description: Bytes kept from an interrupted receive, so the transfer continues by itself when the sender is back
cluster: transfer
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---
# Partial

A partial is one entry of `state.partials`, keyed by sender and file id: the bytes already received for a file whose transfer broke off, kept so the next attempt continues.

## Why this shape

Retrying a large file from zero is the common complaint, so the receiver parks what it has, and the next `accept` asks the sender to start from there. The key holds the sender too, so one device can't continue another's file.

## Shape

- Key: `from + "|" + fid`, where `fid = name|size|lastModified` is computed by the sender: `onOffer`, `fileId` in `src/app.js`
- Entry: `{ blob, received }`: `stashPartial`
- Stashed on a lost link (`interruptTransfers`), watchdog timeout, decrypt failure or a short file. A lost link stashes even zero bytes, to remember that the file was already accepted.
- Continued without a tap: when the pair is verified again, the sender re-offers with `resuming: true` (`resumeInterrupted`), and the receiver accepts at once if it holds a partial for it (`onOffer`).
- If the file had in fact arrived and only the receipt was lost, `arrived` answers `received` straight away.
- Deleted on success. Memory only, cleared on leave.

## Connected to

- **owns:** parked bytes
- **owned-by:** `state.partials`
- **joins:** [Incoming file](incoming-file.md), [Message protocol](../transport/message-protocol.md) (`fid`, `resuming`, `resumeFrom`)
- **looks-like-but-is-not:** [Saved copy](saved-copy.md), which is a finished file kept for re-download

## If you change this

- **Hits:** the sender computes `fid` and the receiver keys by it. Persisting partials would make the [Network key](../pairing/network-key.md) and storage caps matter. Covered by `test/app.test.js`.
- **Does not hit:** the sender's record, beyond `resumeFrom`.

## Surfaces

| Surface | Role |
|---|---|
| receiver | writes, reuses |
| sender | re-offers, honours `resumeFrom` |

## See

- Source: `src/app.js` (`interruptTransfers`, `resumeInterrupted`, `stashPartial`)
