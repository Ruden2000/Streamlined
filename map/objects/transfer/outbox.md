---
type: object
title: Outbox
description: Files queued in memory while no confirmed device is online; alerts other devices once, drains when one appears
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/app.js
---

# Outbox

The outbox is `state.outbox`: files waiting because no confirmed device was online when they were sent.

## Why this shape

A device resting in its tray helper, or a phone with the app closed, is exactly who the alert is for. Queueing sends one `notify` per batch, so those devices hear about it. Both queue paths used to skip the alert (`src/app.js:425-430`).

## Shape

- Item: `{ id, file, to, ts, notified }`. `to` is the chosen device id, or `"*"` when nobody was sendable: `src/state.js:19`, `src/app.js:451`, `src/app.js:503`
- Filled when there is no sendable target, so `currentTarget()` returns "" (`src/app.js:1157-1160`, `src/app.js:447-454`) or the target went unsendable (`src/app.js:498-507`)
- One alert per batch, `queued: true`: `src/app.js:431-440`
- Drained by `flushOutbox` once any device is sendable: `src/app.js:463-475`. That runs from `registerDevice` (`src/app.js:285`) and `onConfirmed` (`src/app.js:322`).
- Drain: an item for `"*"` goes once anyone is sendable; an item for one device waits for that device and then goes only to it (`src/app.js:463-475`). The queued row names the device it waits for (`src/ui/rows.jsx:29`).
- Memory only: lost on restart (`src/app.js:460-462`) and cleared on leave (`src/app.js:264`)

## Connected to

- **owns:** queued `File` objects
- **owned-by:** `state.outbox`
- **joins:** [Roster](../pairing/roster.md) (who is sendable), [Signalling room](../transport/signalling-room.md) (the alert)
- **looks-like-but-is-not:** [Partial](partial.md), which is receiver-side bytes

## If you change this

- **Hits:** the queued alert reaches the tray helper and push. A new queue path must set `to`, or the drain never matches it.
- **Does not hit:** storage. Nothing is persisted.

## Surfaces

| Surface | Role |
|---|---|
| sender | queues, drains |
| board (UI) | shows queued rows |

## See

- Source: `src/app.js:425-475`
