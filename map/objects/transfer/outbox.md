---
type: object
title: Outbox
description: Files queued in memory while no confirmed device is online; alerts other devices once, drains when one appears
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: src/app.js
---

# Outbox

The outbox is `state.outbox`: files waiting because no confirmed device was online when they were sent.

## Why this shape

A device resting in its tray helper, or a phone with the app closed, is exactly who the alert is for. Queueing sends one `notify` per batch, so those devices hear about it. Both queue paths used to skip the alert (`src/app.js:421-426`).

## Shape

- Item: `{ id, file, ts, notified }`: `src/state.js:19`, `src/app.js:447`, `src/app.js:496`
- Filled when no target is picked (`src/app.js:443-450`) or the target went unsendable (`src/app.js:491-499`)
- One alert per batch, `queued: true`: `src/app.js:427-436`
- Drained by `flushOutbox` once any device is sendable: `src/app.js:459-468`. That runs from `registerDevice` (`src/app.js:281`) and `onConfirmed` (`src/app.js:318`).
- Drain sends every item to `"*"`, meaning every sendable device (`src/app.js:467`). Items do not record the device they were queued for (`src/app.js:447`, `src/app.js:496`).
- Memory only: lost on restart (`src/app.js:456-458`) and cleared on leave (`src/app.js:260`)

## Connected to

- **owns:** queued `File` objects
- **owned-by:** `state.outbox`
- **joins:** [Roster](../pairing/roster.md) (who is sendable), [Signalling room](../transport/signalling-room.md) (the alert)
- **looks-like-but-is-not:** [Partial](partial.md), which is receiver-side bytes

## If you change this

- **Hits:** the queued alert reaches the tray helper and push. Keeping a target per item means changing both push sites and the drain loop.
- **Does not hit:** storage. Nothing is persisted.

## Surfaces

| Surface | Role |
|---|---|
| sender | queues, drains |
| board (UI) | shows queued rows |

## See

- Source: `src/app.js:421-468`
