---
type: object
title: Transfer record
description: "A live row on the board: one file to or from one device, with status and progress"
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: src/app.js
---

# Transfer record

A transfer record is one entry of `state.transfers`, keyed by `tid`: one file to or from one device while it is on the board. When it finishes it leaves the board and a [History entry](history-entry.md) takes its place.

## Why this shape

A failed send keeps the `File` (`_buffer`), so Retry resends without picking it again (`src/app.js:578-586`, `src/app.js:650`). A send is not "Delivered" when the last byte leaves. It waits for the receiver's `received`, because a block or a bad reassembly comes back as a decline. 1.5.0 receivers never answer, so silence for 60 s also counts (`src/app.js:644-648`).

## Shape

- Sent: `{ id, name, size, type, dir: "sent", peer, to, ts, sent, progress, status: "awaiting", scan }` plus `_buffer`, `_offerTimer`, `bin`, `resumeFrom`, `confirming`, `_ackTimer`, `speed`: `src/app.js:511-516`, `src/app.js:592-593`, `src/app.js:647-648`
- Received: `{ ..., dir: "received", from, status: "receiving", scan: "clean" }`: `src/app.js:731`
- Status path: `awaiting` → `sending` (+`confirming`) → `done`, or `receiving` → `done`. Side exits: `failed`, `declined`, `blocked` (`src/app.js:579-605`, `src/app.js:613`, `src/app.js:888`)
- `done` is shown as Delivered or Arrived: `src/app.js:1414`
- An unanswered offer fails after 30 s: `src/app.js:516`, `src/app.js:557`
- On `done` the record is removed and history is written: `src/app.js:659-668`, `src/app.js:898-905`
- Speed is smoothed and sampled at most twice a second: `src/app.js:560-576`

## Connected to

- **owns:** the File being sent (`_buffer`) until delivered or dismissed
- **owned-by:** `state.transfers` (memory, `src/state.js:20`)
- **joins:** [Incoming file](incoming-file.md) (same `tid`, receiver's bytes), [Message protocol](../transport/message-protocol.md), [History entry](history-entry.md)
- **looks-like-but-is-not:** [History entry](history-entry.md), which is the finished, persisted form with its own id

## If you change this

- **Hits:** status names are matched in `renderTransfers` (`src/app.js:1387-1457`), the guards in `failTransfer` (`src/app.js:581`), `markDelivered` (`src/app.js:661`) and `onDecline` (`src/app.js:601`), and the Retry button (`src/app.js:1439-1441`).
- **Does not hit:** stored history. Fields are copied over one by one at `src/app.js:666` and `src/app.js:905`.

## Surfaces

| Surface | Role |
|---|---|
| board (UI) | renders, Retry and dismiss |
| sender / receiver code | write status and progress |

## See

- Source: `src/app.js:470-668`
