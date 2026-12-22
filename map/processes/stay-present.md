---
type: process
title: Stay present
description: Heartbeat, offline marking, link repair, and recovery after the OS suspends the app or the network changes
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
consumes: ["../objects/pairing/roster.md", "../objects/transport/peer-transport.md"]
produces: []
---
# Stay present

How devices keep knowing who is online, and how a link or a suspended device comes back without a person doing anything.

## Input → Movement → Output

Every 4 s a device pings its peers and marks Offline any peer silent for 20 s. A link that drops is repaired, then rebuilt. The signalling socket is checked every 20 s and reconnects with backoff. When the app returns to the foreground or the network comes back, it checks the socket at once, repairs its links, re-announces itself, and holds off judging others for one window.

## Why this shape

Phones freeze timers in the background, so both sides stop pinging and each wrongly concludes the other is gone. A dead socket often still looks open, so it has to be asked. Going offline never removes a device: only `bye` or leaving does.

## Steps

1. Heartbeat every 4 s: redraw, ping: `heartbeat` in `src/app.js`
2. Mark Offline after 20 s of silence, unless inside the grace window: `heartbeat`
3. Link shaky: ICE restart after 2.5 s, give up after 15 s: `_heal` in `src/transport.js`
4. Link closed: Offline, kept in the roster; running transfers are parked: `onPeerClose`, `interruptTransfers`
5. Link rebuilt with backoff, a fresh handshake runs, and parked transfers continue: `_retryLater`, `onConfirmed`
6. Socket checked every 20 s; no answer or a drop means reconnect, 1 s to 15 s with jitter: `_beat`, `_onDrop`. Open links keep working meanwhile.
7. The rejoining device replaces its own old socket in the room (`takeover`), so signals never go to a dead one: `server/cloudflare/worker.js`
8. Resume (visible, online, or socket back): check the socket within 3 s, repair links, ping, `hello`, set the grace window: `onResume`

## If you change this

- **Hits:** [Roster](../objects/pairing/roster.md) (`online`, `lastSeen`), [Peer transport](../objects/transport/peer-transport.md), [Partial](../objects/transfer/partial.md). Device pings travel over the data channels only. The socket's `ping` is answered without waking the Worker's room. Covered by `test/links.test.js` and `test/reconnect.test.js`.
- **Does not hit:** pairing trust. A new connection re-runs [Pair a device](pair-a-device.md) steps 4-7 without asking the person.

## Surfaces

| Surface | Role |
|---|---|
| network pill, device list | show live / offline |

## See

- Objects: [Roster](../objects/pairing/roster.md), [Peer transport](../objects/transport/peer-transport.md)
- Source: `src/transport.js`, `src/app.js` (`heartbeat`, `onResume`, `onPeerClose`)
