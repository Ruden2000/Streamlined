---
type: object
title: Desktop helper
description: "Windows tray process: one listener socket that raises a native notification when the window is closed"
cluster: platforms
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src-tauri/src/lib.rs
---

# Desktop helper

The desktop helper is the Rust task `run_helper` in the Tauri shell. Called "the listener" on the Worker side, it is one WebSocket to the signalling room that turns a `notify` into a Windows notification while no window is open.

## Why this shape

Closing to the tray destroys the webview to free its memory. Only this small task and the tray icon stay alive (`src-tauri/src/lib.rs:1-7`). It joins under its own id, `<deviceId>#helper`, as a listener. Sharing the webview's id made the Worker route WebRTC signalling to whichever socket it found first, and peers could never finish connecting (`src-tauri/src/lib.rs:51-55`).

## Shape

- Loop: connect `signalingUrl?room=<id>`, send `join` with `role: "listener"`, read text frames. Connecting may take 15 s; after 30 s of silence it pings, and no answer in another 30 s drops the socket. It reconnects after 3 s, doubling to 60 s: `run_helper`, `helper_backoff` in `src-tauri/src/lib.rs`
- Notifies only when no window is visible, using `name` and `fromName` from the `notify`: `src-tauri/src/lib.rs:73-90`
- Room handoff from the webview: `set_active_room { signalingUrl, room, code, selfId }`, camelCase over serde (`src/app.js:191`, `src-tauri/src/lib.rs:28-35`, `src-tauri/src/lib.rs:106-117`). The webview reads it back at startup (`src/app.js:1884-1886`, `src-tauri/src/lib.rs:119-122`). It is cleared on leave (`src/app.js:251`, `src-tauri/src/lib.rs:124-130`).
- The room is held in memory (`Helper`, `src-tauri/src/lib.rs:37-41`), so it lasts as long as the process. `code` is carried, but `run_helper` uses only the URL, room and id.
- Sign-in boot (`--hidden`): the webview hands over the room, then closes itself once. `launch_hidden` is one-shot: `src/app.js:238-246`, `src-tauri/src/lib.rs:537-555`
- Worker side: listeners are capped at six, excluded from the mesh and from `peer-left`, and receive every `notify` (`server/cloudflare/worker.js:89-97`, `server/cloudflare/worker.js:113-121`, `server/cloudflare/worker.js:135-141`)

## Connected to

- **owns:** the tray-time notification
- **owned-by:** the Tauri process (`run`, `src-tauri/src/lib.rs:595`)
- **joins:** [Signalling room](../transport/signalling-room.md), [Message protocol](../transport/message-protocol.md) (`notify`), [Pairing code and room](../pairing/pairing-code-and-room.md)
- **looks-like-but-is-not:** a peer. It cannot receive files. The person opens the window, which joins the mesh.

## If you change this

- **Hits:** renaming `name` or `fromName` in `notify` falls back silently to "a file" and "a linked device" (`src-tauri/src/lib.rs:78-83`). Renaming a `RoomInfo` key breaks the handoff without an error. Changing the listener role or id format in the Worker. Rust compiles only in CI (`.github/workflows/ci.yml`).
- **Does not hit:** web, iPhone or Android, or the transfer path.

## Surfaces

| Surface | Role |
|---|---|
| Windows tray | icon, menu, notifications |
| webview | hands over the room |
| Worker | listener socket |

## See

- Source: `src-tauri/src/lib.rs:1-130`
