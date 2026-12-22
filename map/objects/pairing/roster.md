---
type: object
title: Roster
description: The paired devices of a network, kept across restarts with their pinned identities; live presence on top
cluster: pairing
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---

# Roster

The roster is the list of paired devices for one network: `state.devices` in memory, and `sl:roster:<roomId>` in localStorage for what survives a restart.

## Why this shape

Pairing is permanent until someone leaves, and a dropped link is not an unlink (`src/app.js:149`, `src/app.js:217-218`). So devices stay listed, shown Offline, across restarts. Only `pinnedIk` is persisted from the trust state. Keys and `verified` are rebuilt on every connection and `banned` resets on restart, which is why quarantine and session keys never outlive the process.

## Shape

- Persisted entry: `{ id, name, type, pinnedIk }`: `src/app.js:359-365`
- Restored as offline entries before the transport starts, so a fast peer can't arrive ahead of its own pin: `loadRoster`, `startNetwork` in `src/app.js`
- Presence: a `ping` every 4 s, with a peer marked Offline after 20 s of silence (`src/app.js:184`, `src/app.js:203-221`). There is a grace window after resume, because phones freeze timers in the background (`src/app.js:223-235`).
- Cap: `MAX_DEVICES = 6`, self included (`src/state.js:6`, `src/app.js:276`, `src/app.js:287`). This matches the Worker, which refuses a seventh peer (`server/cloudflare/worker.js:16`, `server/cloudflare/worker.js:123`).
- Removal: a peer's `bye` deletes its entry, but a confirmed device's `bye` counts only over a verified connection (`handleMessage` in `src/app.js`). Forget, offered on an offline device, deletes one entry (`src/app.js:1185-1191`, `src/ui/Devices.jsx:51`). Leaving the network deletes the whole key (`src/app.js:254`).
- Sendable means `!me && !banned && online && verified`: `src/app.js:334`

## Connected to

- **owns:** the list of device records ([Device profile](device-profile.md) plus local flags)
- **owned-by:** one network ([Pairing code and room](pairing-code-and-room.md))
- **joins:** [Pair digits](pair-digits.md) (`pinnedIk`), [Outbox](../transfer/outbox.md) (drained when a device becomes sendable)
- **looks-like-but-is-not:** `settings.trusted` (`src/app.js:681-684`). "Trust" means auto-accept from that device, while confirmed means the digits matched.

## If you change this

- **Hits:** a field that should persist must be added to both `saveRoster` (`src/app.js:363`) and `loadRoster`. Renaming the storage key forgets every pin, so every pair must be confirmed again. Changing `MAX_DEVICES` means changing `MAX_ROOM` in the Worker to match.
- **Does not hit:** history, copies or the Worker's stored rows.

## Surfaces

| Surface | Role |
|---|---|
| app | writes on change, reads on join |
| person | sees the device list, removes with Forget or by leaving |

## See

- Source: `src/app.js:203-287`, `src/app.js:357-374`
