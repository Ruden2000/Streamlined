---
type: process
title: Pair a device
description: Join a network by code, run the signed handshake, compare six digits once, and pin the peer
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
consumes: ["../objects/pairing/pairing-code-and-room.md", "../objects/pairing/device-identity.md", "../objects/pairing/device-profile.md"]
produces: ["../objects/pairing/session-key.md", "../objects/pairing/pair-digits.md", "../objects/pairing/roster.md"]
---
# Pair a device

How two devices go from sharing a code to being allowed to send to each other.

## Input → Movement → Output

A pairing code arrives by link, QR, typing, or the desktop helper's saved room. Each device joins the hashed room and links to the others. Every link runs a handshake that proves each side's identity. Once a person confirms the six digits, the peer's identity is pinned and the pair can transfer.

## Why this shape

The obvious shortcut is to trust whoever knows the code. The code is short and travels in links and QR codes, so a relay may have it. The handshake makes a relay visible (different digits, or a signature that fails), and the person's one-time check makes that identity the only one accepted afterwards.

## Steps

All functions are in `src/app.js` unless named otherwise.

1. Get the code: `#?join=` (asks before switching networks), typed, scanned, or the helper's room
2. `startNetwork`: hash the room id, derive the [Network key](../objects/pairing/network-key.md), load the identity once, restore the roster as offline entries
3. Connect: fetch ICE servers, open the room socket, link to the peers already there: `src/transport.js`
4. A link opens: `onPeerOpen` sends `hello` with the device's name and version, and `openSession` starts the handshake
5. Commit, then reveal: `onHandshake`, `Handshake` in `src/handshake.js`. Any failure sends `step: 0`, and both sides show "Not secure".
6. `settleSession`: keep the two keys, and compare the proven identity with `pinnedIk`
7. Already pinned: verified at once; interrupted transfers, the outbox and the clipboard go out: `onConfirmed`
8. Not pinned: the person compares the digits. Match pins and saves; Don't match rejects until restart: `confirmPair`
9. A different identity than the pinned one: "Device identity changed", and step 8 again
10. Desktop: hand the room to the tray helper. Web: subscribe to push. Android: register FCM.

## If you change this

- **Hits:** [Session key](../objects/pairing/session-key.md), [Pair digits](../objects/pairing/pair-digits.md), [Roster](../objects/pairing/roster.md), [Message protocol](../objects/transport/message-protocol.md) (`hs` fields). Anything here must ship on every platform at once.
- **Does not hit:** the Worker's code. The Worker sees `join` and `signal` payloads only.

## Surfaces

| Surface | Role |
|---|---|
| person | shares the code, compares digits |
| app | everything else |
| Worker | introduces sockets |

## See

- Objects: [Pairing code and room](../objects/pairing/pairing-code-and-room.md), [Device identity](../objects/pairing/device-identity.md), [Session key](../objects/pairing/session-key.md)
- Source: `src/handshake.js`, `src/app.js` (`startNetwork` to `confirmPair`)
