---
type: object
title: Transfer record
description: "A live row on the board: one file to or from one device, with status and progress"
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/app.js
---

# Transfer record

A transfer record is one entry of `state.transfers`, keyed by `tid`: one file to or from one device while it is on the board. When it finishes it leaves the board and a [History entry](history-entry.md) takes its place.

## Why this shape

A failed send keeps the `File` (`_buffer`), so Retry resends without picking it again (`src/app.js:581-589`, `src/app.js:653`). A send is not "Delivered" when the last byte leaves. It waits for the receiver's `received`, because a block or a bad reassembly comes back as a decline. 1.5.0 receivers never answer, so silence for 60 s also counts (`src/app.js:647-651`).

## Shape

- Sent: `{ id, name, size, type, dir: "sent", peer, to, ts, sent, progress, status: "awaiting", scan }` plus `_buffer`, `_offerTimer`, `bin`, `resumeFrom`, `confirming`, `_ackTimer`, `speed`: `src/app.js:514-519`, `src/app.js:595-596`, `src/app.js:650-651`
- Received: `{ ..., dir: "received", from, status: "receiving", scan: "clean" }`: `src/app.js:734`
- Status path: `awaiting` → `sending` (+`confirming`) → `done`, or `receiving` → `done`. Side exits: `failed`, `declined`, `blocked` (`src/app.js:582-608`, `src/app.js:616`, `src/app.js:881`)
- `done` is shown as Delivered or Arrived: `src/ui/rows.jsx:8`
- An unanswered offer fails after 30 s: `src/app.js:519`, `src/app.js:560`
- On `done` the record is removed and history is written: `src/app.js:662-671`, `src/app.js:891-898`
- Speed is smoothed and sampled at most twice a second: `src/app.js:563-579`

## Connected to

- **owns:** the File being sent (`_buffer`) until delivered or dismissed
- **owned-by:** `state.transfers` (memory, `src/state.js:20`)
- **joins:** [Incoming file](incoming-file.md) (same `tid`, receiver's bytes), [Message protocol](../transport/message-protocol.md), [History entry](history-entry.md)
- **looks-like-but-is-not:** [History entry](history-entry.md), which is the finished, persisted form with its own id

## If you change this

- **Hits:** status names are matched in `statusOf` and `TransferRow` (`src/ui/rows.jsx:5-62`), the guards in `failTransfer` (`src/app.js:584`), `markDelivered` (`src/app.js:664`) and `onDecline` (`src/app.js:604`), and the Retry button (`src/ui/rows.jsx:55`, `retryTransfer` at `src/app.js:1192-1197`).
- **Does not hit:** stored history. Fields are copied over one by one at `src/app.js:669` and `src/app.js:898`.

## Surfaces

| Surface | Role |
|---|---|
| board (UI) | renders, Retry and dismiss |
| sender / receiver code | write status and progress |

## See

- Source: `src/app.js:472-671`
