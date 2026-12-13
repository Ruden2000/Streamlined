---
type: process
title: Transfer a file
description: Scan, offer, accept, stream encrypted frames, rebuild, check, scan again, receipt, history
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
consumes: ["../objects/pairing/session-key.md", "../objects/transfer/partial.md", "../objects/transfer/outbox.md"]
produces: ["../objects/transfer/transfer-record.md", "../objects/transfer/incoming-file.md", "../objects/transfer/binary-frame.md", "../objects/transfer/history-entry.md", "../objects/transfer/saved-copy.md"]
---

# Transfer a file

How one file goes from a picked `File` on one device to a saved file and two history rows.

## Input → Movement → Output

A person picks files and a target. The sender scans, offers, and streams encrypted 32 KiB frames once accepted. The receiver rebuilds the file, checks its size, scans it again, and answers `received`. Then both sides write history and the receiver delivers the file.

## Why this shape

The shortcut is to call it delivered when the last byte leaves. Bytes can be lost, reordered behind an async decrypt, or blocked by the receiver's scanner. So the receiver waits for its own chunks, checks the size, scans again, and only then sends a receipt. The sender stays in "confirming" until it hears back.

## Steps

1. Send: no target means [Outbox](../objects/transfer/outbox.md), plus one alert: `src/app.js:437-453`
2. Scan before encrypting. A block quarantines this device: `src/app.js:473-481`
3. Pick the sendable targets, alert the others through `notifyAll`, make a record per target, send `offer`, and set a 30 s timeout: `src/app.js:484-522`
4. Receiver: an unconfirmed sender is declined. Otherwise auto-accept (setting or Trust), or prompt: `src/app.js:683-698`
5. Accept: reuse any [Partial](../objects/transfer/partial.md), arm the 45 s watchdog, reply `accept { bin: 1, resumeFrom }`: `src/app.js:721-743`
6. Stream: wait above 4 MB buffered, stop if the peer goes offline, encrypt each chunk under the session key, `sendRaw` a frame: `src/app.js:591-645`
7. Receive each frame on the per-transfer chain, from the offering device only: `src/app.js:835-851`, `src/app.js:798-813`
8. Sender sends `complete` and waits for a receipt, up to 60 s: `src/app.js:646-651`
9. Receiver waits for its chain and checks the size. A short file is stashed and declined: `src/app.js:858-873`
10. Scan again. A block quarantines the sender and declines: `src/app.js:877-889`
11. Send `received`, write history, save an encrypted copy, deliver to the save folder or auto-save: `src/app.js:891-911`
12. The sender marks it Delivered and writes history: `src/app.js:662-671`

## If you change this

- **Hits:** [Binary frame](../objects/transfer/binary-frame.md), [Incoming file](../objects/transfer/incoming-file.md), [Transfer record](../objects/transfer/transfer-record.md), [Message protocol](../objects/transport/message-protocol.md). Receipt timing affects what "Delivered" means for older builds.
- **Does not hit:** the Worker, apart from the `notify` alert in step 3.

## Surfaces

| Surface | Role |
|---|---|
| sender UI | pick, send, Retry |
| receiver UI | accept prompt, download box |
| board and history | live rows, then finished rows |

## See

- Objects: [Transfer record](../objects/transfer/transfer-record.md), [Incoming file](../objects/transfer/incoming-file.md), [Scan and quarantine](../objects/transfer/scan-and-quarantine.md)
- Source: `src/app.js:412-912`
