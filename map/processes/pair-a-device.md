---
type: process
title: Pair a device
description: Join a network by code, swap signed session keys, compare six digits once, and pin the peer
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
consumes: ["../objects/pairing/pairing-code-and-room.md", "../objects/pairing/device-identity.md", "../objects/pairing/device-profile.md"]
produces: ["../objects/pairing/session-key.md", "../objects/pairing/pair-digits.md", "../objects/pairing/roster.md"]
---

# Pair a device

How two devices go from sharing a code to being allowed to send to each other.

## Input → Movement → Output

A pairing code arrives by link, QR, typing, or the desktop helper's saved room. Each device joins the hashed room, makes a throwaway key, signs it with its identity, and swaps it in `hello`. Once a person confirms the six digits, the peer's identity is pinned and the pair can transfer.

## Why this shape

The obvious shortcut is to trust whoever knows the code. The code travels in links and QR codes, so a relay that has it could sit in the middle. The signature binds each session key to a lasting identity, and the person's one-time digit check makes that identity the only one accepted afterwards.

## Steps

1. Get the code: `?join=` (asks before switching networks), typed, scanned, or the helper's room: `src/app.js:1854-1886`, `src/app.js:2012-2025`
2. `startNetwork`: hash the room id, derive the [Network key](../objects/pairing/network-key.md), make the session keypair, load the identity once, sign: `src/app.js:160-177`
3. Connect: fetch ICE servers, open the room socket, mesh with the peers already there: `src/app.js:178`, `src/transport.js:120-152`, `src/transport.js:197-228`
4. Restore the roster as offline entries and start the 4 s heartbeat: `src/app.js:180-184`
5. A link opens: send `hello` carrying `pk`, `ik` and `sig`. The peer answers `welcome`: `src/app.js:142-147`, `src/app.js:381-385`
6. `registerDevice` whitelists the profile, and a new `pk` resets the pair's trust: `src/app.js:270-286`
7. `establishSession`: verify the signature, derive the session key and digits, and compare with `pinnedIk`: `src/app.js:291-318`
8. Already pinned: the pair is verified at once, and the outbox and clipboard flush: `src/app.js:309`, `src/app.js:316`, `src/app.js:320-327`
9. Not pinned: the person compares the digits. Match pins and saves; Don't match rejects until restart: `src/app.js:337-355`
10. Desktop: hand the room to the tray helper. Web: subscribe to push. Android: register FCM: `src/app.js:190-199`

## If you change this

- **Hits:** [Session key](../objects/pairing/session-key.md), [Pair digits](../objects/pairing/pair-digits.md), [Roster](../objects/pairing/roster.md), [Message protocol](../objects/transport/message-protocol.md) (`hello` fields). Anything here must ship on every platform at once.
- **Does not hit:** the Worker's code. The Worker sees `join` and opaque `signal` payloads only.

## Surfaces

| Surface | Role |
|---|---|
| person | shares the code, compares digits |
| app | everything else |
| Worker | introduces sockets |

## See

- Objects: [Pairing code and room](../objects/pairing/pairing-code-and-room.md), [Device identity](../objects/pairing/device-identity.md), [Session key](../objects/pairing/session-key.md)
- Source: `src/app.js:154-374`
