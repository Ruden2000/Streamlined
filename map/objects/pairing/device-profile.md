---
type: object
title: Device profile
description: This device's id, name and type, sent to peers on every hello and ping (the network's view of a device)
cluster: pairing
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---

# Device profile

The device profile is `state.device = { id, name, type }`. It is saved in localStorage `sl:device` and sent to peers, with the protocol version attached, as `selfDevice()`.

## Why this shape

A peer writes its own profile, so the receiver copies only the fields a profile has. An earlier spread let a peer set the receiver's local flags (`verified`, `me`, `pinnedIk`) on itself. Everything else on a device record is local state that only the receiver may set.

## Shape

- Stored: `{ id: uid(), name: default "<Adjective> <Type>", type }`: `src/app.js:18-31`, `src/app.js:45`
- `type` comes from the user agent (mobile, tablet, laptop, desktop). An iPad that reports itself as a Mac counts as a tablet: `src/app.js:33-41`
- `banned` is deleted at load, so quarantine lasts one session: `src/app.js:22`
- On the wire: `selfDevice()` adds `v`, the handshake version (`PROTO`). A lower `v` reads "Needs update".
- On receipt: `registerDevice` takes only `id, name, type, v`, and an unknown `type` becomes `desktop`. The `id` must be the link's own peer id, and a confirmed device can't be renamed until the connection is verified: `handleMessage`, `registerDevice` in `src/app.js`
- The receiver's record adds `online, lastSeen, banned, me, proto, keys, verified, digits, digitsFor, pinnedIk, identityChanged, rejected, insecure, pendingClip`: `registerDevice`, `NO_SESSION` and `settleSession` in `src/app.js`

## Connected to

- **owns:** the device id that every transfer's `to`/`from`, the Worker `join` and `settings.trusted` refer to
- **owned-by:** this install's localStorage
- **joins:** [Roster](roster.md) (persisted subset), [Message protocol](../transport/message-protocol.md) (`hello`, `welcome`, `ping` carry it)
- **looks-like-but-is-not:** [Device identity](device-identity.md), which is the signing key. The tray helper joins under `<id>#helper` (`src-tauri/src/lib.rs:59`).

## If you change this

- **Hits:** a new profile field must also be added to the whitelist in `registerDevice`, or peers drop it. A name or type change triggers `saveRoster`. Changing the id format moves the Worker `join` id, roster entries, `settings.trusted` (`src/app.js:681-684`) and the tray helper's derived id together.
- **Does not hit:** [Device identity](device-identity.md), or the room id.

## Surfaces

| Surface | Role |
|---|---|
| this device | writes (rename in settings) |
| peers | read on every hello and ping |
| Worker | sees only `id` in `join` |

## See

- Source: `src/app.js:18-45`, `src/app.js:270-286`
