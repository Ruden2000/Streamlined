---
type: process
title: Alert an offline device
description: "One notify crosses P2P and the Worker: live peers toast, the tray helper notifies, closed apps get a push"
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
consumes: ["../objects/transport/signalling-room.md", "../objects/transport/push-subscription.md"]
produces: []
---

# Alert an offline device

How a device that is not in the mesh, such as a tray-only desktop or a closed phone, learns that a file is waiting for it.

## Input → Movement → Output

A send or a queue raises a `notify` with the file name. It goes over every open data channel and over the signalling socket. The Worker passes it to every socket in the room, tray helpers included, then wakes subscribed devices that are not connected.

## Why this shape

The devices that most need the alert have no peer link. That is why it must also cross the Worker. Pushes wake phones, so they are throttled per socket while the live fanout is not. A Web Push carries nothing, and the name is fetched once and then deleted.

## Steps

1. Raise: per send (`src/app.js:493-496`, `src/app.js:515`), or once per queued batch (`src/app.js:431-440`)
2. `notifyAll`: one stamp, sent on data channels and the socket: `src/transport.js:292-298`
3. Live peers: de-duplicated by `_mid`. A toast if not the target, an OS notification if in the background: `src/transport.js:38-49`, `src/app.js:1303-1330`
4. Worker: sends to every other socket including listeners: `server/cloudflare/worker.js:131-141`
5. Tray helper: a native notification if no window is open: `src-tauri/src/lib.rs:73-90`
6. Throttle 2 s per socket, push to non-live rows, storing `notify:<device>` for each: `server/cloudflare/worker.js:145-151`
7. Web Push, empty, VAPID-signed. The service worker fetches `/last-notify` and shows the name: `server/cloudflare/worker.js:157-177`, `public/sw.js:107-127`
8. FCM with the name in the body (dormant without `google-services.json`): `server/cloudflare/worker.js:181-203`

## If you change this

- **Hits:** [Signalling room](../objects/transport/signalling-room.md), [Desktop helper](../objects/platforms/desktop-helper.md) (reads `name` and `fromName`), [Web service worker](../objects/platforms/web-service-worker.md), [Push subscription](../objects/transport/push-subscription.md).
- **Does not hit:** the transfer itself. The alert only tells someone to open the app.

## Surfaces

| Surface | Role |
|---|---|
| sender app | raises |
| Worker | relays, pushes |
| tray / service worker / Android | shows the notification |

## See

- Objects: [Signalling room](../objects/transport/signalling-room.md), [Push subscription](../objects/transport/push-subscription.md)
- Source: `src/app.js:1293-1433`
