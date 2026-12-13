---
type: object
title: Signalling room
description: "One Durable Object per room id: admits up to six peers, relays SDP/ICE, fans out notify to peers and listeners"
cluster: transport
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: server/cloudflare/worker.js
---

# Signalling room

The signalling room is the `SignalingRoom` Durable Object, one per room id. It introduces devices to each other and relays the `notify` alert. File bytes never pass through it.

## Why this shape

The server holds as little as possible: a hashed room id, device ids, SDP and ICE in passing, and the last alert's file name for at most five minutes, one copy per woken device, each handed over once (`server/cloudflare/worker.js:17-19`, `server/cloudflare/worker.js:67-78`). The desktop tray helper joins as a "listener", so it hears alerts without joining the WebRTC mesh or using a slot (`server/cloudflare/worker.js:89-97`).

## Shape

- Routing: `idFromName(room)` from `?room=`: `server/cloudflare/worker.js:270-284`. The binding is in `server/cloudflare/wrangler.toml`.
- Hibernatable sockets with attachment `{ id, role, lastPush }`: `server/cloudflare/worker.js:85`, `server/cloudflare/worker.js:120`, `server/cloudflare/worker.js:124`, `server/cloudflare/worker.js:147`
- `join`: a peer gets `peers`, and the others get `peer-joined`. `full` when six others are present, or six listeners: `server/cloudflare/worker.js:110-126`
- `signal`: relayed to the target id: `server/cloudflare/worker.js:127-130`
- `notify`: sent to every other socket including listeners. Pushes are throttled to one per 2 s per socket, and the name is stored for `/last-notify`: `server/cloudflare/worker.js:131-152`
- Close or error: `peer-left` (listeners excepted): `server/cloudflare/worker.js:205-211`
- HTTP: `/subscribe`, `/fcm-register` and `/last-notify` go to the room's Durable Object (`server/cloudflare/worker.js:43-78`). `/turn` mints short-lived TURN credentials (`server/cloudflare/worker.js:219-242`).
- Rate limit: 30 a minute per client IP, with separate `room:` and `turn:` budgets: `server/cloudflare/worker.js:244-266`
- `notify` crosses the Worker unencrypted: its `name`, `size`, `mime` and `fromName` are visible there (`src/transport.js:297`, `server/cloudflare/worker.js:148`)

## Connected to

- **owns:** [Push subscription](push-subscription.md) rows (SQLite in the same object)
- **owned-by:** the room id from [Pairing code and room](../pairing/pairing-code-and-room.md)
- **joins:** [Peer transport](peer-transport.md) (client side), [Desktop helper](../platforms/desktop-helper.md) (listener)
- **looks-like-but-is-not:** `server/signaling.js`, the local dev server. It is leftover: it speaks the same protocol but ignores `?room` (`src/transport.js:129-130`).

## If you change this

- **Hits:** `MAX_ROOM` must match `MAX_DEVICES` (`src/state.js:6`). The listener role must match the Rust join (`src-tauri/src/lib.rs:56-61`). Message names must match `_onSignal` (`src/transport.js:197-204`). A SQL schema change needs a `[[migrations]]` entry in `wrangler.toml`. Deploying is done by hand, because CI has no token (`server/cloudflare/README.md`). Covered by `test/room.test.js`, `test/signaling.test.js` and `test/ratelimit.test.js`.
- **Does not hit:** end-to-end keys or file contents.

## Surfaces

| Surface | Role |
|---|---|
| app (every shell) | peer socket |
| tray helper | listener socket |
| service worker | reads `/last-notify` |
| Cloudflare | hosts it; secrets `VAPID_PRIVATE`, `FCM_SERVICE_ACCOUNT`, `TURN_*` |

## See

- Source: `server/cloudflare/worker.js`
