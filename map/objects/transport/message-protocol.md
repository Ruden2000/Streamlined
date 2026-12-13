---
type: object
title: Message protocol
description: "The JSON control messages devices exchange: hello, ping, offer, accept, complete, received, clip, notify and the rest"
cluster: transport
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/app.js
---

# Message protocol

The message protocol is the set of device-to-device control messages, switched on `msg.type` in `handleMessage`. File bytes are not here: they travel as [Binary frame](../transfer/binary-frame.md)s.

## Why this shape

Every message is a small JSON object with a `type`, so an older build ignores types it does not know and keeps working. Capabilities are negotiated in a reply rather than assumed: the receiver says `bin: 1` in `accept`, and only then does the sender use binary frames (`src/app.js:530-534`, `src/app.js:595`).

## Shape

Every message is stamped `_mid` (de-duplication) and `_from`, with `_to` for unicast (`src/transport.js:37`, `src/transport.js:47`). The handler is at `src/app.js:374-400`.

| `type` | Fields | Sent at | Handled at |
|---|---|---|---|
| `hello` | `device` | `src/app.js:144`, `src/app.js:233` | registers, replies `welcome`: `src/app.js:376-380` |
| `welcome`, `ping` | `device` | `src/app.js:379`, `src/app.js:207` | `src/app.js:381-384` |
| `bye` | `device.id` | `src/app.js:249` | removes from roster: `src/app.js:385-389` |
| `offer` | `tid, fid, name, size, mime` | `src/app.js:521` | `src/app.js:683-698` |
| `accept` | `tid, bin, resumeFrom` | `src/app.js:738-742` | `src/app.js:591-599` |
| `decline` | `tid, reason?` | `src/app.js:687`, `src/app.js:761`, `src/app.js:819` | `src/app.js:600-608` |
| `chunk` (leftover) | `tid, iv, ct, off, total` | `src/app.js:635` | `src/app.js:854-856` |
| `complete` | `tid, name, size, mime` | `src/app.js:646` | `src/app.js:858-912` |
| `received` | `tid` | `src/app.js:891` | `src/app.js:398` |
| `clip` | `iv, ct` | `src/app.js:1267` | `src/app.js:1270-1281` |
| `notify` | `name, size, mime, fromName, toIds, queued?` | `src/app.js:429-434`, `src/app.js:488-491` | `src/app.js:1298-1305` |

On a WebRTC link, `_from` is overwritten with the data channel's peer id before delivery, so a room member cannot speak as another device (`src/transport.js:239`). Over the BroadcastChannel fallback it is still the sender's claim. `accept` and `decline` are honoured only from the device the file was offered to (`src/app.js:593`, `src/app.js:602`).

## Connected to

- **owns:** the handshake and transfer control flow
- **owned-by:** `src/app.js`
- **joins:** [Peer transport](peer-transport.md) (carries it), [Signalling room](signalling-room.md) (carries `notify` only), [Transfer record](../transfer/transfer-record.md)
- **looks-like-but-is-not:** the Worker's own messages (`join`, `peers`, `signal`, `peer-joined`, `peer-left`, `full`), which are on [Signalling room](signalling-room.md)

## If you change this

- **Hits:** adding a type means adding a case at `src/app.js:375`. If it must reach a closed or tray-only device, it has to go through `notifyAll`, and the Rust helper parses only `notify` (`src-tauri/src/lib.rs:73`). Renaming a field breaks older builds: ship every platform together.
- **Does not hit:** encryption, which is per payload, or the Worker, which never parses anything but `notify`.

## Surfaces

| Surface | Role |
|---|---|
| app | sends and handles every type |
| tray helper | reads `notify` |
| Worker | relays `notify`, stores its `name` and `fromName` briefly |

## See

- Source: `src/app.js:371-400`
