---
type: object
title: Synced clipboard
description: Shared text sent to each confirmed device under its own session key; last writer wins
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: src/app.js
---

# Synced clipboard

The synced clipboard is `state.clip = { text, ts, fromName }`: one piece of shared text, sent to every confirmed device as a `clip` message.

## Why this shape

Each confirmed device gets its own copy, encrypted with that pair's [Session key](../pairing/session-key.md). Unconfirmed devices get nothing. A clip from a device that is not confirmed yet is held and opened once it is. Timestamps settle conflicts.

## Shape

- Local edit is debounced 350 ms, then sent to every sendable device: `src/app.js:1625-1632`
- Encrypted per device: `src/app.js:1633-1641`
- Receive: plaintext clips (1.5.0) are ignored. Without a key, the clip is held in `d.pendingClip`. Stale timestamps are dropped. The field is not overwritten while the person is typing: `src/app.js:1642-1655`
- On confirmation the current clip is sent and any held clip opened: `src/app.js:316-323`
- Rendered with `linkify`, which escapes first: `src/app.js:1662`, `src/util.js:39-51`
- Not persisted. Cleared on leave: `src/app.js:255`
- The comment at `src/app.js:1618-1620` says the Worker relays clips when the direct link is down. The code sends them with `Transport.send`, which uses only the data channel (`src/transport.js:281-287`). A device without a live peer link gets no clip until it reconnects.

## Connected to

- **owns:** the shared text
- **owned-by:** `state.clip` (memory)
- **joins:** [Session key](../pairing/session-key.md), [Message protocol](../transport/message-protocol.md) (`clip`)
- **looks-like-but-is-not:** a file transfer. There is no offer and no record.

## If you change this

- **Hits:** the `clip { iv, ct }` shape (older builds). The `linkify` escape is the only thing between peer text and `innerHTML` (`src/app.js:1662`).
- **Does not hit:** history, or the Worker.

## Surfaces

| Surface | Role |
|---|---|
| clipboard panel (UI) | edit, view, open links |

## See

- Source: `src/app.js:1615-1668`
