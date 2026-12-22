---
type: object
title: Pairing code and room
description: The six-symbol code people share, and the hashed room id that the Worker is sent
cluster: pairing
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---

# Pairing code and room

The pairing code is the six-symbol network code that people type, scan or open as a `#?join=` link. The room is `state.network.id`, the first 16 hex characters of a SHA-256 of the code. It is the only form the Worker is sent.

## Why this shape

The code introduces devices; it does not protect files. It has about 30 bits and the room id is a fast hash of it, so whoever runs the Worker could work it out, and a guesser can join. Both end up as an unconfirmed device that can't transfer, because the [Session key](session-key.md) and [Pair digits](pair-digits.md) don't depend on the code staying secret. The hash still keeps the code out of URLs and logs, and links carry it after `#`, which browsers don't send to the web host. Guessing codes means hitting many rooms, which is why the rate limit sits at the Worker entry, keyed by client.

## Shape

- Code: 6 symbols from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I). The 32-symbol alphabet divides 256, so there is no modulo bias: `src/app.js:157-158`
- Room id: `sha256hex("streamlined:" + code).slice(0, 16)`: `src/app.js:164`
- `state.network = { code, id, key }`: `startNetwork` in `src/app.js`
- Remembered as `sl:lastCode` to rejoin on launch, removed on leave: `src/app.js:189`, `src/app.js:253`, `src/app.js:1879-1883`
- Join paths: a `#?join=CODE` link (older `?join=` links still work), which asks before moving an already-linked device to another network (`src/app.js:1854-1877`); typed (`src/app.js:2012-2025`); scanned, via `codeFromScan` (`src/scan.js:17-20`, `src/app.js:1984`); and the Tauri helper's room (`src/app.js:1884-1886`)
- QR codes encode a link to `SITE_URL`, so any phone camera opens it: `src/config.js:14-17`
- Over the wire: `?room=<id>` on the socket (`src/transport.js:129-132`). The Worker refuses anything but 16 hex characters with 400, then picks the Durable Object with `idFromName(room)` (`ROOM_ID` in `server/cloudflare/worker.js`).
- Rate limit: 30 requests a minute per client IP on room paths (`server/cloudflare/worker.js:244-266`, `server/cloudflare/wrangler.toml`)

## Connected to

- **owns:** the per-network storage keys `sl:hist:<id>`, `sl:roster:<id>` and `<id>:<entry>`
- **owned-by:** the person who made the network
- **joins:** [Signalling room](../transport/signalling-room.md), [Network key](network-key.md), [Session key](session-key.md), [Push subscription](../transport/push-subscription.md)
- **looks-like-but-is-not:** [Pair digits](pair-digits.md)

## If you change this

- **Hits:** the alphabet or length is also checked in `codeFromScan` (`src/scan.js:20`), the join check (`src/app.js:1867`), and `test/scan.test.js` / `test/qr.test.js`. Changing the room-id derivation puts updated devices in a different room from the rest. It also orphans history (`src/app.js:55`), the roster (`src/app.js:359`), saved copies (`src/app.js:937`) and push rows held by the old room's Durable Object.
- **Does not hit:** [Device identity](device-identity.md), or the device id.

## Surfaces

| Surface | Role |
|---|---|
| person | creates, shares, types or scans |
| app | hashes, stores, rejoins |
| Worker | sees the room id only |

## See

- Source: `src/app.js:157-202`
