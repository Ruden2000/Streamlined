---
type: object
title: Message protocol
description: "The JSON control messages devices exchange: hello, ping, offer, accept, complete, received, clip, notify and the rest"
cluster: transport
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/app.js
---

# Message protocol

The message protocol is the set of device-to-device control messages, switched on `msg.type` in `handleMessage`. File bytes are not here: they travel as [Binary frame](../transfer/binary-frame.md)s.

## Why this shape

Every message is a small JSON object with a `type`, so an older build ignores types it does not know and keeps working. Capabilities are negotiated in a reply rather than assumed: the receiver says `bin: 1` in `accept`, and only then does the sender use binary frames (`src/app.js:535-539`, `src/app.js:600`).

## Shape

Every message is stamped `_mid` (de-duplication) and `_from`, with `_to` for unicast (`src/transport.js:37`, `src/transport.js:47`). The handler is at `src/app.js:379-405`.

| `type` | Fields | Sent at | Handled at |
|---|---|---|---|
| `hello` | `device` | `src/app.js:144`, `src/app.js:234` | registers, replies `welcome`: `src/app.js:381-385` |
| `welcome`, `ping` | `device` | `src/app.js:384`, `src/app.js:208` | `src/app.js:386-389` |
| `bye` | `device.id` | `src/app.js:250` | removes from roster: `src/app.js:390-394` |
| `offer` | `tid, fid, name, size, mime` | `src/app.js:526` | `src/app.js:688-703` |
| `accept` | `tid, bin, resumeFrom` | `src/app.js:743-747` | `src/app.js:596-604` |
| `decline` | `tid, reason?` | `src/app.js:692`, `src/app.js:766`, `src/app.js:824` | `src/app.js:605-613` |
| `chunk` (leftover) | `tid, iv, ct, off, total` | `src/app.js:640` | `src/app.js:859-861` |
| `complete` | `tid, name, size, mime` | `src/app.js:651` | `src/app.js:863-917` |
| `received` | `tid` | `src/app.js:896` | `src/app.js:403` |
| `clip` | `iv, ct` | `src/app.js:1272` | `src/app.js:1275-1286` |
| `notify` | `name, size, mime, fromName, toIds, queued?` | `src/app.js:434-439`, `src/app.js:493-496` | `src/app.js:1303-1310` |

On a WebRTC link, `_from` is overwritten with the data channel's peer id before delivery, so a room member cannot speak as another device (`src/transport.js:239`). Over the BroadcastChannel fallback it is still the sender's claim. `accept` and `decline` are honoured only from the device the file was offered to (`src/app.js:598`, `src/app.js:607`).

## Connected to

- **owns:** the handshake and transfer control flow
- **owned-by:** `src/app.js`
- **joins:** [Peer transport](peer-transport.md) (carries it), [Signalling room](signalling-room.md) (carries `notify` only), [Transfer record](../transfer/transfer-record.md)
- **looks-like-but-is-not:** the Worker's own messages (`join`, `peers`, `signal`, `peer-joined`, `peer-left`, `full`), which are on [Signalling room](signalling-room.md)

## If you change this

- **Hits:** adding a type means adding a case at `src/app.js:380`. If it must reach a closed or tray-only device, it has to go through `notifyAll`, and the Rust helper parses only `notify` (`src-tauri/src/lib.rs:73`). Renaming a field breaks older builds: ship every platform together.
- **Does not hit:** encryption, which is per payload, or the Worker, which never parses anything but `notify`.

## Surfaces

| Surface | Role |
|---|---|
| app | sends and handles every type |
| tray helper | reads `notify` |
| Worker | relays `notify`, stores its `name` and `fromName` briefly |

## See

- Source: `src/app.js:376-405`
