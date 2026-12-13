---
type: object
title: Peer transport
description: One WebRTC data channel per peer behind a small interface, with reconnect, backpressure and a same-browser fallback
cluster: transport
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/transport.js
---

# Peer transport

The peer transport is `WebRTCTransport`, wrapped by the `Transport` facade in `app.js`: one `RTCPeerConnection` and one ordered data channel per peer. `BroadcastTransport` stands in when signalling is unreachable.

## Why this shape

File bytes must go device to device, never through the server, so the Worker only brokers SDP and ICE. The app calls one interface (`send`, `sendRaw`, `notifyAll`, `bufferedAmount`, `route`, `resume`), whatever is underneath. A socket that drops after connecting used to be ignored, leaving a device "linked" while absent from its room. Every drop now reconnects with backoff (`src/transport.js:154-172`).

## Shape

- Factory: WebRTC when a signalling URL and `RTCPeerConnection` exist, else BroadcastChannel: `src/transport.js:344-348`. Facade: `src/app.js:84-109`
- Mesh: the newcomer gets `peers` and opens a connection to each (`src/transport.js:198`, `src/transport.js:206-228`). The channel is `"data"`, `ordered: true` (`src/transport.js:218`).
- Inbound split: string means JSON control message, stamped with the link's peer id as `_from`; `ArrayBuffer` means binary frame: `src/transport.js:237-241`
- `send`: data channel only (`src/transport.js:281-287`). `notifyAll`: data channel **and** the signalling socket, with one stamp so the copies de-duplicate (`src/transport.js:292-298`). `sendRaw`: binary to one peer (`src/transport.js:300-305`).
- De-duplication by `_mid`, capped at 2,000 ids: `src/transport.js:38-49`
- Backpressure: `bufferedAmount` (`src/transport.js:307-312`). The sender waits above 4 MB (`src/app.js:623`).
- Reconnect: 1 s doubling to 15 s plus jitter (`src/transport.js:174-179`). The first connect fails after 3.5 s and falls back to BroadcastChannel while it retries (`src/transport.js:139`, `src/transport.js:168-171`, `src/transport.js:190-195`). `resume()` skips the wait (`src/transport.js:183-188`).
- `route()` reports direct, relay or local from ICE stats, read-only: `src/transport.js:314-330`
- ICE servers come from the Worker's `/turn`, with STUN as the fallback: `src/config.js:47-61`
- The signalling URL is baked in at build time from `VITE_SIGNALING_URL` (`src/config.js:35`, `.env.production:3`)

## Connected to

- **owns:** link state, de-duplication, reconnect
- **owned-by:** `Transport.start` in `startNetwork` (`src/app.js:177`)
- **joins:** [Signalling room](signalling-room.md), [Message protocol](message-protocol.md), [Binary frame](../transfer/binary-frame.md)
- **looks-like-but-is-not:** `BroadcastTransport`, which is leftover: same-browser tabs only, used as the fallback (see [map/CONTEXT.md](../../CONTEXT.md))

## If you change this

- **Hits:** dropping `ordered: true` pushes every receive onto the slow buffer-and-sort path (`src/app.js:771-776`, `src/app.js:801`). The 64 KiB message ceiling bounds `CHUNK` (`src/state.js:7-11`). Changing `notifyAll` changes what the tray helper and closed devices hear. Covered by `test/transport.test.js` and `test/reconnect.test.js`.
- **Does not hit:** encryption, because payloads arrive already encrypted.

## Surfaces

| Surface | Role |
|---|---|
| app | the only caller, through the facade |
| Worker | signalling and the `notify` relay |
| STUN / TURN | path finding, relay when direct fails |

## See

- Source: `src/transport.js`
