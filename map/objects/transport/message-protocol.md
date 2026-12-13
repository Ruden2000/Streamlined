---
type: object
title: Message protocol
description: "The JSON control messages devices exchange: hello, ping, offer, accept, complete, received, clip, notify and the rest"
cluster: transport
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: src/app.js
---

# Message protocol

The message protocol is the set of device-to-device control messages, switched on `msg.type` in `handleMessage`. File bytes are not here: they travel as [Binary frame](../transfer/binary-frame.md)s.

## Why this shape

Every message is a small JSON object with a `type`, so an older build ignores types it does not know and keeps working. Capabilities are negotiated in a reply rather than assumed: the receiver says `bin: 1` in `accept`, and only then does the sender use binary frames (`src/app.js:527-531`, `src/app.js:592`).

## Shape

Every message is stamped `_mid` (de-duplication) and `_from`, with `_to` for unicast (`src/transport.js:37`, `src/transport.js:47`). The handler is at `src/app.js:375-401`.

| `type` | Fields | Sent at | Handled at |
|---|---|---|---|
| `hello` | `device` | `src/app.js:144`, `src/app.js:233` | registers, replies `welcome`: `src/app.js:377-381` |
| `welcome`, `ping` | `device` | `src/app.js:380`, `src/app.js:207` | `src/app.js:382-385` |
| `bye` | `device.id` | `src/app.js:249` | removes from roster: `src/app.js:386-390` |
| `offer` | `tid, fid, name, size, mime` | `src/app.js:518` | `src/app.js:680-695` |
| `accept` | `tid, bin, resumeFrom` | `src/app.js:735-739` | `src/app.js:588-596` |
| `decline` | `tid, reason?` | `src/app.js:684`, `src/app.js:768`, `src/app.js:826` | `src/app.js:597-605` |
| `chunk` (leftover) | `tid, iv, ct, off, total` | `src/app.js:632` | `src/app.js:861-863` |
| `complete` | `tid, name, size, mime` | `src/app.js:643` | `src/app.js:865-919` |
| `received` | `tid` | `src/app.js:898` | `src/app.js:399` |
| `clip` | `iv, ct` | `src/app.js:1639` | `src/app.js:1642-1655` |
| `notify` | `name, size, mime, fromName, toIds, queued?` | `src/app.js:430-435`, `src/app.js:486-489` | `src/app.js:1680-1687` |

`_from` on a JSON message is the sender's own claim: the transport passes it through without checking it against the link (`src/transport.js:37`, `src/transport.js:239`). Only binary frames carry the real link id (`src/transport.js:240`, `src/app.js:853-857`). `decline` does not check `_from` at all (`src/app.js:597-605`).

## Connected to

- **owns:** the handshake and transfer control flow
- **owned-by:** `src/app.js`
- **joins:** [Peer transport](peer-transport.md) (carries it), [Signalling room](signalling-room.md) (carries `notify` only), [Transfer record](../transfer/transfer-record.md)
- **looks-like-but-is-not:** the Worker's own messages (`join`, `peers`, `signal`, `peer-joined`, `peer-left`, `full`), which are on [Signalling room](signalling-room.md)

## If you change this

- **Hits:** adding a type means adding a case at `src/app.js:376`. If it must reach a closed or tray-only device, it has to go through `notifyAll`, and the Rust helper parses only `notify` (`src-tauri/src/lib.rs:73`). Renaming a field breaks older builds: ship every platform together.
- **Does not hit:** encryption, which is per payload, or the Worker, which never parses anything but `notify`.

## Surfaces

| Surface | Role |
|---|---|
| app | sends and handles every type |
| tray helper | reads `notify` |
| Worker | relays `notify`, stores its `name` and `fromName` briefly |

## See

- Source: `src/app.js:372-401`
