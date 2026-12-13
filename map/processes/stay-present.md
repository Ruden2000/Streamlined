---
type: process
title: Stay present
description: Heartbeat, offline marking, and recovery after the OS suspends the app or the network changes
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
consumes: ["../objects/pairing/roster.md", "../objects/transport/peer-transport.md"]
produces: []
---

# Stay present

How devices keep knowing who is online, and how a device that was suspended rejoins without being thought gone.

## Input → Movement → Output

Every 4 s a device pings its peers and marks Offline any peer silent for 20 s. When the socket drops it reconnects with backoff. When the app returns to the foreground or the network comes back, it reconnects at once, pings, re-announces itself, and holds off judging others for one window.

## Why this shape

Phones freeze timers in the background, so both sides stop pinging and each wrongly concludes the other is gone. A suspended device's socket is usually dead too, so announcing before reconnecting would go nowhere. Going offline never removes a device: only `bye` or leaving does.

## Steps

1. Heartbeat every 4 s: render the network pill, ping: `src/app.js:183`, `src/app.js:205-212`
2. Mark Offline after 20 s of silence, unless inside the grace window: `src/app.js:202-220`
3. Link closed: Offline, kept in the roster: `src/app.js:148-152`
4. Socket dropped: reconnect 1 s to 15 s with jitter. Before the first success, fall back to same-browser: `src/transport.js:158-195`
5. Resume (visible, online, or socket back): skip the backoff, ping, `hello`, and set the grace window: `src/app.js:222-234`, `src/app.js:1794-1796`, `src/app.js:97`
6. A peer that restarted sends a new `offer` SDP, and the old connection is replaced: `src/transport.js:247-251`

## If you change this

- **Hits:** [Roster](../objects/pairing/roster.md) (`online`, `lastSeen`), [Peer transport](../objects/transport/peer-transport.md). Pings travel over the data channels only, so the interval adds no Worker load. Covered by `test/reconnect.test.js`.
- **Does not hit:** pairing trust. A new session key after a restart re-runs [Pair a device](pair-a-device.md) steps 6-8 without asking the person.

## Surfaces

| Surface | Role |
|---|---|
| network pill, device list | show live / offline |

## See

- Objects: [Roster](../objects/pairing/roster.md), [Peer transport](../objects/transport/peer-transport.md)
- Source: `src/app.js:202-234`, `src/transport.js:115-195`
