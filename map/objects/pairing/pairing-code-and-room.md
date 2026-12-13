---
type: object
title: Pairing code and room
description: The six-symbol code people share, and the hashed room id the Worker sees instead of it
cluster: pairing
universe: live
status: verified
verified: 2026-12-12 @ c44975b
entity: src/app.js
---

# Pairing code and room

The pairing code is the six-symbol network code that people type, scan or open as a `?join=` link. The room is `state.network.id`, the first 16 hex characters of a SHA-256 of the code. It is the only form the Worker sees.

## Why this shape

The code is the shared secret: it salts the [Session key](session-key.md), the identity signatures and the [Pair digits](pair-digits.md). The Worker must never learn it, so the socket, the Durable Object and every push endpoint are addressed by the hash. Guessing codes means hitting many rooms, which is why the rate limit sits at the Worker entry, keyed by client.

## Shape

- Code: 6 symbols from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I). The 32-symbol alphabet divides 256, so there is no modulo bias: `src/app.js:157-158`
- Room id: `sha256hex("streamlined:" + code).slice(0, 16)`: `src/app.js:164`
- `state.network = { code, id, key, keys, pub, sig }`: `src/app.js:176`
- Remembered as `sl:lastCode` to rejoin on launch, removed on leave: `src/app.js:188`, `src/app.js:252`, `src/app.js:1864-1868`
- Join paths: a `?join=CODE` link, which asks before moving an already-linked device to another network (`src/app.js:1839-1862`); typed (`src/app.js:1997-2010`); scanned, via `codeFromScan` (`src/scan.js:17-20`, `src/app.js:1969`); and the Tauri helper's room (`src/app.js:1869-1871`)
- QR codes encode a link to `SITE_URL`, so any phone camera opens it: `src/config.js:14-17`
- Over the wire: `?room=<id>` on the socket (`src/transport.js:129-132`). The Durable Object is chosen with `idFromName(room)` (`server/cloudflare/worker.js:270-284`).
- Rate limit: 30 requests a minute per client IP on room paths (`server/cloudflare/worker.js:244-266`, `server/cloudflare/wrangler.toml`)

## Connected to

- **owns:** the per-network storage keys `sl:hist:<id>`, `sl:roster:<id>` and `<id>:<entry>`
- **owned-by:** the person who made the network
- **joins:** [Signalling room](../transport/signalling-room.md), [Network key](network-key.md), [Session key](session-key.md), [Push subscription](../transport/push-subscription.md)
- **looks-like-but-is-not:** [Pair digits](pair-digits.md)

## If you change this

- **Hits:** the alphabet or length is also checked in `codeFromScan` (`src/scan.js:20`), the join check (`src/app.js:1852`), and `test/scan.test.js` / `test/qr.test.js`. Changing the room-id derivation puts updated devices in a different room from the rest. It also orphans history (`src/app.js:55`), the roster (`src/app.js:354`), saved copies (`src/app.js:928`) and push rows held by the old room's Durable Object.
- **Does not hit:** [Device identity](device-identity.md), or the device id.

## Surfaces

| Surface | Role |
|---|---|
| person | creates, shares, types or scans |
| app | hashes, stores, rejoins |
| Worker | sees the room id only |

## See

- Source: `src/app.js:157-201`
