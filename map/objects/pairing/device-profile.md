---
type: object
title: Device profile
description: This device's id, name and type, sent to peers on every hello and ping (the network's view of a device)
cluster: pairing
universe: live
status: verified
verified: 2026-12-12 @ c44975b
entity: src/app.js
---

# Device profile

The device profile is `state.device = { id, name, type }`. It is saved in localStorage `sl:device` and sent to peers, with the session handshake fields attached, as `selfDevice()`.

## Why this shape

A peer writes its own profile, so the receiver copies only the fields a profile has. An earlier spread let a peer set the receiver's local flags (`verified`, `me`, `pinnedIk`) on itself. Everything else on a device record is local state that only the receiver may set.

## Shape

- Stored: `{ id: uid(), name: default "<Adjective> <Type>", type }`: `src/app.js:18-31`, `src/app.js:45`
- `type` comes from the user agent (mobile, tablet, laptop, desktop). An iPad that reports itself as a Mac counts as a tablet: `src/app.js:33-41`
- `banned` is deleted at load, so quarantine lasts one session: `src/app.js:22`
- On the wire: `selfDevice()` adds `pk`, `ik` and `sig` once a network is up: `src/app.js:119-125`
- On receipt: `registerDevice` whitelists `id, name, type, pk, ik, sig`, and an unknown `type` becomes `desktop`: `src/app.js:265-269`
- The receiver's record adds `online, lastSeen, banned, me, sessionKey, verified, digits, digitsFor, pinnedIk, identityChanged, rejected, pendingClip`: `src/app.js:274-276`, `src/app.js:301-307`, `src/app.js:1270`. The comment at `src/state.js:17` lists only a few of these; the code is the full set.

## Connected to

- **owns:** the device id that every transfer's `to`/`from`, the Worker `join` and `settings.trusted` refer to
- **owned-by:** this install's localStorage
- **joins:** [Roster](roster.md) (persisted subset), [Message protocol](../transport/message-protocol.md) (`hello`, `welcome`, `ping` carry it)
- **looks-like-but-is-not:** [Device identity](device-identity.md), which is the signing key. The tray helper joins under `<id>#helper` (`src-tauri/src/lib.rs:59`).

## If you change this

- **Hits:** a new profile field must also be added to the whitelist at `src/app.js:269`, or peers drop it. A name or type change triggers `saveRoster` (`src/app.js:279`). Changing the id format moves the Worker `join` id, roster entries, `settings.trusted` (`src/app.js:672-675`) and the tray helper's derived id together.
- **Does not hit:** [Device identity](device-identity.md), or the room id.

## Surfaces

| Surface | Role |
|---|---|
| this device | writes (rename in settings) |
| peers | read on every hello and ping |
| Worker | sees only `id` in `join` |

## See

- Source: `src/app.js:18-45`, `src/app.js:265-281`
