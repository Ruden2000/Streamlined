---
type: object
title: Binary frame
description: "Wire format for file chunks: length-prefixed JSON header plus AES-GCM ciphertext"
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/app.js
---

# Binary frame

A binary frame is the v2 wire format for one encrypted file chunk: `[uint32 LE header length][UTF-8 JSON header][raw ciphertext]`.

## Why this shape

Chunks used to be base64'd into JSON, which added a third to every byte and forced extra copies. The header stays JSON because it is tiny and easy to extend. The ciphertext rides raw. The receiver opts in with `accept.bin`, so an older build keeps getting the legacy JSON `chunk` (`src/app.js:525-534`).

## Shape

- Encode and decode: `src/app.js:536-553`. Frames under 5 bytes, or with an impossible header length, are dropped.
- Header: `{ t: "c", tid, off, total, iv (base64) }`, with ciphertext from `encryptRaw` under the [Session key](../pairing/session-key.md): `src/app.js:629-632`
- Plaintext per frame is `CHUNK = 32 KiB` (`src/state.js:11`). The comment above it describes the old JSON size. A binary frame is 32 KiB plus a small header plus the 16-byte GCM tag.
- Received at `onBinaryFrame`, which handles only `t: "c"`: `src/app.js:846-851`
- Legacy path: JSON `chunk` with base64 `iv`/`ct`, sent when `rec.bin` is false (`src/app.js:633-636`) and still accepted (`src/app.js:853-856`). Every current receiver sends `bin: 1` (`src/app.js:740`), so this path is leftover.

## Connected to

- **owns:** nothing stored
- **owned-by:** `streamFile` (`src/app.js:610-658`)
- **joins:** [Peer transport](../transport/peer-transport.md) (`sendRaw`, the `ArrayBuffer` branch), [Incoming file](incoming-file.md)
- **looks-like-but-is-not:** a [Message protocol](../transport/message-protocol.md) message. Frames have no `_mid`/`_from`. The link supplies the sender id.

## If you change this

- **Hits:** a header field must change in both the `encodeFrame` call (`src/app.js:631`) and the destructure in `onBinaryFrame` (`src/app.js:849`). A device on an older build drops what it cannot read, so ship every platform together. The BroadcastChannel fallback passes the buffer through unchanged (`src/transport.js:90-94`).
- **Does not hit:** control messages, or storage.

## Surfaces

| Surface | Role |
|---|---|
| sender / receiver code | encode / decode |

## See

- Source: `src/app.js:525-558`
