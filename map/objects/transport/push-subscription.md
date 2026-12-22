---
type: object
title: Push subscription
description: Web Push endpoints and Android FCM tokens a room keeps so a closed app can be woken when a file is on its way
cluster: transport
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: server/cloudflare/worker.js
---

# Push subscription

A push subscription is a row in the room Durable Object's SQLite: `subs` for Web Push (installed web app, iPhone) and `fcm` for the Android app. The Worker uses these rows to wake devices that are not connected.

## Why this shape

A Web Push carries no payload, so nothing about the file sits in the push service. Each woken service worker fetches its own copy of the name once from `/last-notify`, by device id. Devices already live on a socket are skipped, because they got the in-band `notify`. Dead endpoints delete themselves when the push service answers 404 or 410.

## Shape

- Tables: `subs(endpoint PK, device_id, sub)` and `fcm(token PK, device_id)`: `server/cloudflare/worker.js`. A device keeps one row per table and a room at most 12 (`_makeRoom`). `isPushEndpoint` accepts only the browser vendors' push hosts, so the Worker can't be made to call other addresses.
- Registered by: `subscribePush` (web shell only, needs permission, posts to `/subscribe?room=`, `src/app.js:1364-1383`) and `sendFcmToken` (Capacitor only, `src/app.js:1403-1433`). Both run on network start (`src/app.js:195-199`) and when notifications are allowed (`src/app.js:1345-1350`).
- Dropped by `resetPush`: it unsubscribes Web Push and unregisters the FCM token, so the push service answers 404/410 and the old room deletes the row. It runs on leave (`src/app.js:259`), before re-registering on a network switch (`src/app.js:176`), and when notifications are turned off (`src/app.js:1219`). Its body is at `src/app.js:1392-1397`.
- The room and Worker base are handed to the service worker and kept in the `sl-meta` cache: `src/app.js:1381`, `public/sw.js:87-105`
- On `notify`: a VAPID-signed empty push to each non-live `subs` row (`server/cloudflare/worker.js:157-177`), and FCM HTTP v1 with the file name in the body (`server/cloudflare/worker.js:181-203`)
- Wake-up: the service worker fetches `/last-notify` and shows "incoming file": `public/sw.js:107-127`
- The VAPID public key must match in `src/config.js:25-28` and the `wrangler.toml` vars. The private half is the `VAPID_PRIVATE` secret.
- FCM is dormant in this repo. `google-services.json` is absent, and `android/app/build.gradle:60-65` applies the plugin only when it is present.

## Connected to

- **owns:** nothing beyond its rows
- **owned-by:** [Signalling room](signalling-room.md)
- **joins:** [Web service worker](../platforms/web-service-worker.md), [Android shell](../platforms/android-shell.md), [Device profile](../pairing/device-profile.md) (`device_id`)
- **looks-like-but-is-not:** the tray helper's listener socket. That is a live connection, not a push.

## If you change this

- **Hits:** a new way to change networks must go through `resetPush`, or the old room keeps waking this device. Rotating the VAPID key invalidates every existing subscription, so change `config.js`, the `wrangler.toml` vars and the secret together. A different `/last-notify` shape breaks `public/sw.js:117-121`. Covered by `test/vapid.test.js` and `test/fcm.test.js`.
- **Does not hit:** live devices, or transfers. A push only tells the person to open the app.

## Surfaces

| Surface | Role |
|---|---|
| installed web app / iPhone | registers, is woken |
| Android app | registers a token |
| Worker | stores, sends |

## See

- Source: `server/cloudflare/worker.js:155-203`
