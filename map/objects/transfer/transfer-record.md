---
type: object
title: Transfer record
description: "A live row on the board: one file to or from one device, with status and progress"
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/app.js
---

# Transfer record

A transfer record is one entry of `state.transfers`, keyed by `tid`: one file to or from one device while it is on the board. When it finishes it leaves the board and a [History entry](history-entry.md) takes its place.

## Why this shape

A failed send keeps the `File` (`_buffer`), so Retry resends without picking it again (`src/app.js:586-594`, `src/app.js:658`). A send is not "Delivered" when the last byte leaves. It waits for the receiver's `received`, because a block or a bad reassembly comes back as a decline. 1.5.0 receivers never answer, so silence for 60 s also counts (`src/app.js:652-656`).

## Shape

- Sent: `{ id, name, size, type, dir: "sent", peer, to, ts, sent, progress, status: "awaiting", scan }` plus `_buffer`, `_offerTimer`, `bin`, `resumeFrom`, `confirming`, `_ackTimer`, `speed`: `src/app.js:519-524`, `src/app.js:600-601`, `src/app.js:655-656`
- Received: `{ ..., dir: "received", from, status: "receiving", scan: "clean" }`: `src/app.js:739`
- Status path: `awaiting` → `sending` (+`confirming`) → `done`, or `receiving` → `done`. Side exits: `failed`, `declined`, `blocked` (`src/app.js:587-613`, `src/app.js:621`, `src/app.js:886`)
- `done` is shown as Delivered or Arrived: `src/ui/rows.jsx:8`
- An unanswered offer fails after 30 s: `src/app.js:524`, `src/app.js:565`
- On `done` the record is removed and history is written: `src/app.js:667-676`, `src/app.js:896-903`
- Speed is smoothed and sampled at most twice a second: `src/app.js:568-584`

## Connected to

- **owns:** the File being sent (`_buffer`) until delivered or dismissed
- **owned-by:** `state.transfers` (memory, `src/state.js:20`)
- **joins:** [Incoming file](incoming-file.md) (same `tid`, receiver's bytes), [Message protocol](../transport/message-protocol.md), [History entry](history-entry.md)
- **looks-like-but-is-not:** [History entry](history-entry.md), which is the finished, persisted form with its own id

## If you change this

- **Hits:** status names are matched in `statusOf` and `TransferRow` (`src/ui/rows.jsx:5-62`), the guards in `failTransfer` (`src/app.js:589`), `markDelivered` (`src/app.js:669`) and `onDecline` (`src/app.js:609`), and the Retry button (`src/ui/rows.jsx:55`, `retryTransfer` at `src/app.js:1197-1202`).
- **Does not hit:** stored history. Fields are copied over one by one at `src/app.js:674` and `src/app.js:903`.

## Surfaces

| Surface | Role |
|---|---|
| board (UI) | renders, Retry and dismiss |
| sender / receiver code | write status and progress |

## See

- Source: `src/app.js:477-676`
