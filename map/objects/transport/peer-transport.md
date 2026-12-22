---
type: object
title: Peer transport
description: One WebRTC data channel per peer behind a small interface, repaired in place when it drops, with backpressure and a same-browser fallback
cluster: transport
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/transport.js
---
# Peer transport

The peer transport is `WebRTCTransport` in `src/transport.js`, wrapped by the `Transport` facade in `src/app.js`: one `RTCPeerConnection` and one ordered data channel per peer. `BroadcastTransport` stands in when signalling has never been reachable.

## Why this shape

File bytes must go device to device, never through the server, so the Worker only brokers SDP and ICE. The two layers fail separately and heal separately: losing the signalling socket must not stop links that work, and losing a link must not need a person. Every connection attempt carries an id (`cid`), so a late message from a dead attempt can't disturb its replacement.

## Shape

- Mesh: a device connects to the members it is told about (`peers`). Whoever makes the offer is the `initiator`. If both offer at once, the lower id's offer stands: `_connect`, `_handleSignal`
- A new link gets 20 s to open. After a failure it is retried from 1 s, doubling to 60 s: `_retryLater`
- Healing: 2.5 s after "disconnected", the initiator sends an ICE-restart offer; the other side asks for one with `{ restart: true }`. After 15 s the link is dropped and rebuilt: `_onLinkState`, `_heal`
- `peer-left` closes only a link that never opened. An open link outlives a member's lost socket.
- Signalling keep-alive: text `ping` every 20 s, answered `pong`. A missing pong drops the socket, but only once this server has answered one, so an older Worker still works: `_beat`, `_ping`. On resume the check takes 3 s: `_probe`
- Reconnect of the socket: 1 s doubling to 15 s plus jitter; `resume()` skips the wait and repairs sick links: `_scheduleReconnect`
- Takeover: `join` says `takeover: true`. A socket closed with code 4001 (`REPLACED`) stops retrying until this window is used again.
- TURN credentials are fetched again after 12 h, or on the next beat if the first fetch failed: `_beat`, `fetchIceServers` in `src/config.js`
- `binding(peerId)`: the certificate fingerprints of both ends, for the [Session key](../pairing/session-key.md)
- `send` and `sendRaw` use the data channel only. `notifyAll` uses the data channel **and** the signalling socket, with one stamp so the copies de-duplicate by `_mid`.
- Inbound: a string is a JSON control message, stamped with the link's peer id as `_from`; an `ArrayBuffer` is a binary frame: `_setupDc`
- Backpressure: `bufferedAmount`; the sender waits above 4 MB. `route()` reports direct, relay or local, read-only.
- The signalling URL is baked in at build time from `VITE_SIGNALING_URL` (`.env.production`)

## Connected to

- **owns:** link state, de-duplication, reconnect
- **owned-by:** `Transport.start` in `startNetwork` (`src/app.js`)
- **joins:** [Signalling room](signalling-room.md), [Message protocol](message-protocol.md), [Binary frame](../transfer/binary-frame.md)
- **looks-like-but-is-not:** `BroadcastTransport`, which is leftover: same-browser tabs only, used as the fallback (see [map/CONTEXT.md](../../CONTEXT.md))

## If you change this

- **Hits:** dropping `ordered: true` fails every transfer, because chunks must arrive in order. The 64 KiB message ceiling bounds `CHUNK` (`src/state.js`) and the Worker drops signalling messages above it. Changing `notifyAll` changes what the tray helper and closed devices hear. Covered by `test/links.test.js`, `test/transport.test.js` and `test/reconnect.test.js`.
- **Does not hit:** encryption, because payloads arrive already encrypted.

## Surfaces

| Surface | Role |
|---|---|
| app | the only caller, through the facade |
| Worker | signalling and the `notify` relay |
| STUN / TURN | path finding, relay when direct fails |

## See

- Source: `src/transport.js`
