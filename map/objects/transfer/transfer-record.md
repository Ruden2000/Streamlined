---
type: object
title: Transfer record
description: "A live row on the board: one file to or from one device, with status and progress"
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ c44975b
entity: src/app.js
---

# Transfer record

A transfer record is one entry of `state.transfers`, keyed by `tid`: one file to or from one device while it is on the board. When it finishes it leaves the board and a [History entry](history-entry.md) takes its place.

## Why this shape

A failed send keeps the `File` (`_buffer`), so Retry resends without picking it again (`src/app.js:577-585`, `src/app.js:649`). A send is not "Delivered" when the last byte leaves. It waits for the receiver's `received`, because a block or a bad reassembly comes back as a decline. 1.5.0 receivers never answer, so silence for 60 s also counts (`src/app.js:643-647`).

## Shape

- Sent: `{ id, name, size, type, dir: "sent", peer, to, ts, sent, progress, status: "awaiting", scan }` plus `_buffer`, `_offerTimer`, `bin`, `resumeFrom`, `confirming`, `_ackTimer`, `speed`: `src/app.js:510-515`, `src/app.js:591-592`, `src/app.js:646-647`
- Received: `{ ..., dir: "received", from, status: "receiving", scan: "clean" }`: `src/app.js:730`
- Status path: `awaiting` → `sending` (+`confirming`) → `done`, or `receiving` → `done`. Side exits: `failed`, `declined`, `blocked` (`src/app.js:578-604`, `src/app.js:612`, `src/app.js:877`)
- `done` is shown as Delivered or Arrived: `src/ui/rows.jsx:8`
- An unanswered offer fails after 30 s: `src/app.js:515`, `src/app.js:556`
- On `done` the record is removed and history is written: `src/app.js:658-667`, `src/app.js:887-894`
- Speed is smoothed and sampled at most twice a second: `src/app.js:559-575`

## Connected to

- **owns:** the File being sent (`_buffer`) until delivered or dismissed
- **owned-by:** `state.transfers` (memory, `src/state.js:20`)
- **joins:** [Incoming file](incoming-file.md) (same `tid`, receiver's bytes), [Message protocol](../transport/message-protocol.md), [History entry](history-entry.md)
- **looks-like-but-is-not:** [History entry](history-entry.md), which is the finished, persisted form with its own id

## If you change this

- **Hits:** status names are matched in `statusOf` and `TransferRow` (`src/ui/rows.jsx:5-62`), the guards in `failTransfer` (`src/app.js:580`), `markDelivered` (`src/app.js:660`) and `onDecline` (`src/app.js:600`), and the Retry button (`src/ui/rows.jsx:55`, `retryTransfer` at `src/app.js:1188-1193`).
- **Does not hit:** stored history. Fields are copied over one by one at `src/app.js:665` and `src/app.js:894`.

## Surfaces

| Surface | Role |
|---|---|
| board (UI) | renders, Retry and dismiss |
| sender / receiver code | write status and progress |

## See

- Source: `src/app.js:469-667`
