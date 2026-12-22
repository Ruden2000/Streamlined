---
type: object
title: Message protocol
description: "The JSON control messages devices exchange: hello, hs, ping, offer, accept, complete, received, clip, notify and the rest"
cluster: transport
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---

# Message protocol

The message protocol is the set of device-to-device control messages, switched on `msg.type` in `handleMessage`. File bytes are not here: they travel as [Binary frame](../transfer/binary-frame.md)s.

## Why this shape

Every message is a small JSON object with a `type`, so an older build ignores types it does not know. `device.v` in `hello`, `welcome` and `ping` says which handshake a device speaks. Who may say what depends on trust: before a device is verified, only `hs`, presence, `notify`, `offer` (answered with a decline), a held `clip` and an unpinned device's `bye` do anything.

## Shape

Every message is stamped `_mid` (de-duplication) and `_from`, with `_to` for unicast (`src/transport.js:37`, `src/transport.js:47`). The handler is `handleMessage` in `src/app.js`; the functions below are in the same file.

| `type` | Fields | Sent by | Handled by |
|---|---|---|---|
| `hello` | `device` | `onPeerOpen`, `onResume` | `registerDevice`, replies `welcome` |
| `welcome`, `ping` | `device` | `handleMessage`, `sendPing` | `registerDevice` |
| `hs` | `step`, then `commit` or `ik, pk, nonce, sig` | `sessionStep` | `onHandshake` |
| `bye` | `device.id` | `leaveNetwork` | `handleMessage` |
| `offer` | `tid, fid, name, size, mime, resuming?` | `sendOneFile` | `onOffer` |
| `accept` | `tid, resumeFrom` | `acceptOffer` | `onAccept` |
| `decline` | `tid, reason?` | `declineOffer`, `tellSenderFailed`, `onOffer` | `onDecline` |
| `complete` | `tid, name, size, mime` | `streamFile` | `onComplete` (uses only `tid`) |
| `received` | `tid` | `onComplete`, `onOffer` | `markDelivered` |
| `clip` | `iv, ct` | `sendClip` | `onClip` |
| `notify` | `name, size, mime, fromName, toIds, queued?` | `announceQueued`, `sendOneFile` | `onNotify` |

On a WebRTC link, `_from` is overwritten with the data channel's peer id before delivery, so a room member cannot speak as another device (`src/transport.js:239`). Over the BroadcastChannel fallback it is still the sender's claim. `accept`, `decline` and `received` are honoured only from the device the file was offered to, and only over a verified connection.

## Connected to

- **owns:** the transfer control flow, and the envelope for the [Session key](../pairing/session-key.md) handshake
- **owned-by:** `src/app.js`
- **joins:** [Peer transport](peer-transport.md) (carries it), [Signalling room](signalling-room.md) (carries `notify` only), [Transfer record](../transfer/transfer-record.md)
- **looks-like-but-is-not:** the Worker's own messages (`join`, `peers`, `signal`, `peer-joined`, `peer-left`, `full`), which are on [Signalling room](signalling-room.md)

## If you change this

- **Hits:** adding a type means adding a case in `handleMessage`, on the right side of its `trusted` check. If it must reach a closed or tray-only device, it has to go through `notifyAll`, and the Rust helper parses only `notify` (`src-tauri/src/lib.rs:73`). Renaming a field breaks older builds: ship every platform together.
- **Does not hit:** encryption, which is per payload, or the Worker, which never parses anything but `notify`.

## Surfaces

| Surface | Role |
|---|---|
| app | sends and handles every type |
| tray helper | reads `notify` |
| Worker | relays `notify`, stores its `name` and `fromName` briefly |

## See

- Source: `src/app.js:376-405`
