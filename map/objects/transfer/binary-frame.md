---
type: object
title: Binary frame
description: "Wire format for file chunks: length-prefixed JSON header, IV and AES-GCM ciphertext, header authenticated"
cluster: transfer
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/app.js
---
# Binary frame

A binary frame is the wire format for one encrypted file chunk: `[uint32 LE header length][UTF-8 JSON header][12-byte IV][ciphertext and tag]`.

## Why this shape

The header stays JSON because it is tiny and easy to extend; the bytes ride raw because base64 added a third. The header's exact bytes are the AES-GCM additional data, so nobody can move a chunk to another transfer or position without failing decryption.

## Shape

- Encode and decode: `sealFrame`, `decodeFrame` in `src/app.js`. Frames under 5 bytes, or with an impossible header length, are dropped.
- Header: `{ t: "c", tid, off, total }`, sealed with `keys.send` and opened with `keys.recv` from the [Session key](../pairing/session-key.md)
- Plaintext per frame is `CHUNK = 32 KiB` (`src/state.js`)
- Received at `onBinaryFrame`, only from a verified device. `ingestChunk` accepts a chunk only if it starts exactly where the file stands, so a dropped, repeated or reordered chunk fails the transfer.

## Connected to

- **owns:** nothing stored
- **owned-by:** `streamFile` in `src/app.js`
- **joins:** [Peer transport](../transport/peer-transport.md) (`sendRaw`, the `ArrayBuffer` branch), [Incoming file](incoming-file.md)
- **looks-like-but-is-not:** a [Message protocol](../transport/message-protocol.md) message. Frames have no `_mid`/`_from`. The link supplies the sender id.

## If you change this

- **Hits:** a header field must change in both `streamFile` and `onBinaryFrame`. A device on another build can't open the frame, so raise `PROTO` in `src/handshake.js`.
- **Does not hit:** control messages, or storage.

## Surfaces

| Surface | Role |
|---|---|
| sender / receiver code | encode / decode |

## See

- Source: `src/app.js` (`sealFrame`, `decodeFrame`, `onBinaryFrame`)
