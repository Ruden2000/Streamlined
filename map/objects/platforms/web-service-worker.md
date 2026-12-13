---
type: object
title: Web service worker
description: "public/sw.js: offline cache, share-target intake and push wake-up for the web and iPhone version"
cluster: platforms
universe: live
status: verified
verified: 2026-12-12 @ 70dcb3d
entity: public/sw.js
---

# Web service worker

The web service worker is `public/sw.js`. It keeps the installed web app usable offline, takes files shared to it from the OS share sheet, and shows a notification when a push wakes a closed app.

## Why this shape

Caching is network-first, so a new release is picked up at once. Each release's hashed asset names evict the older builds of the same file, which once piled up forever (`public/sw.js:73-76`). Shared files cannot survive a redirect, so they wait in a cache until the page collects them (`public/sw.js:28-30`).

## Shape

- Registered only for production web (`src/app.js:2199-2200`). The native shells unregister any leftover worker (`src/app.js:2201-2225`).
- Caches: `streamlined-v2` (app shell), `sl-meta` (room for push) and `sl-share` (pending share). Others are deleted on activate: `public/sw.js:6-7`, `public/sw.js:15-26`, `public/sw.js:31`
- Fetch: network first, cache fallback, `index.html` for navigations: `public/sw.js:64-85`
- Share target: a POST to `share-target` stores files and text and redirects to `?shared=1` (`public/sw.js:33-62`). It is declared in `public/manifest.webmanifest:36` and collected by `consumeShared` (`src/app.js:2408-2414`, `src/app.js:2494-2523`).
- Push: reads the room from `sl-meta`, fetches `/last-notify`, shows "incoming file": `public/sw.js:87-127`
- Notification click focuses or opens the app: `public/sw.js:129-136`

## Connected to

- **owns:** the offline shell, pending shares
- **owned-by:** the web build (Cloudflare Pages)
- **joins:** [Push subscription](../transport/push-subscription.md), [Signalling room](../transport/signalling-room.md) (`/last-notify`)
- **looks-like-but-is-not:** the [Desktop helper](desktop-helper.md), which is native and on a live socket

## If you change this

- **Hits:** renaming `CACHE` drops every installed copy's cache once. The share-target action must match the manifest. The `/last-notify` response shape. The web app deploys by hand, so a change reaches people only after a Pages deploy.
- **Does not hit:** the desktop or Android shells, which do not register it.

## Surfaces

| Surface | Role |
|---|---|
| browser / iPhone home-screen app | runs it |
| OS share sheet | posts to it |

## See

- Source: `public/sw.js`
