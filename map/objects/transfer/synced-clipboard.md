---
type: object
title: Synced clipboard
description: Shared text sent to each confirmed device under its own session key; last writer wins
cluster: transfer
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---

# Synced clipboard

The synced clipboard is `state.clip = { text, ts, fromName }`: one piece of shared text, sent to every confirmed device as a `clip` message.

## Why this shape

Each confirmed device gets its own copy, encrypted with that pair's [Session key](../pairing/session-key.md). Unconfirmed devices get nothing. A clip from a device that is not confirmed yet is held and opened once it is. Timestamps settle conflicts.

## Shape

- Local edit is debounced 350 ms, then sent to every sendable device the clipboard is shared with: `src/app.js:1292-1302`
- Sharing is per device. `settings.clipOff` lists devices that neither get nor send clips; `clipShared` checks it on send, on confirmation and on receive: `src/app.js:1301-1302`, `src/app.js:1323-1328`
- Encrypted per device with that connection's sending key and the additional data `"clip"`, so a clip can't pass as a file chunk: `sendClip` in `src/app.js`
- Receive: plaintext clips (1.5.0) are ignored, and so are clips from a device the clipboard is not shared with. Without a key, the clip is held in `d.pendingClip`. Stale timestamps are dropped. The field is not overwritten while the person is typing: `src/app.js:1338-1351`
- On confirmation the current clip is sent, if shared, and any held clip opened: `src/app.js:322-329`
- Rendered with `linkify`, which escapes first: `src/ui/Clipboard.jsx:35`, `src/util.js:39-51`. The desktop pane keeps the text in a textarea and lists only `http(s)://` matches as buttons that call `openLink`: `src/ui/desk/Clipboard.jsx:8,42-46`
- The live clip is not persisted, and is cleared on leave: `src/app.js:257`
- Opt-in history (`settings.clipHistory`, off by default): up to 20 past clips in `state.clips`, saved inside the encrypted history blob with transfer history: `src/app.js:53`, `src/app.js:74`. `recordClip` folds an edit of the newest entry from the same device made within a minute into that entry: `src/app.js:1304-1318`. Turning it off empties the list: `src/app.js:1249`
- The comment at `src/app.js:1251-1253` says the Worker relays clips when the direct link is down. The code sends them with `Transport.send`, which uses only the data channel (`src/transport.js:281-287`). A device without a live peer link gets no clip until it reconnects.

## Connected to

- **owns:** the shared text
- **owned-by:** `state.clip` (memory)
- **joins:** [Session key](../pairing/session-key.md), [Message protocol](../transport/message-protocol.md) (`clip`)
- **looks-like-but-is-not:** a file transfer. There is no offer and no record.

## If you change this

- **Hits:** the `clip { iv, ct }` shape (older builds). The `linkify` escape is the only thing between peer text and `dangerouslySetInnerHTML` (`src/ui/Clipboard.jsx:35`).
- **Hits:** the history blob, when clip history is on. An older build that loads it ignores `clips` and drops them on its next save.
- **Does not hit:** the Worker.

## Surfaces

| Surface | Role |
|---|---|
| clipboard panel (UI) | edit, view, open links |

## See

- Source: `src/app.js:1248-1291`
