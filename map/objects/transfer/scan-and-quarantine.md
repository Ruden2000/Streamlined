---
type: object
title: Scan and quarantine
description: Content check before send and after receive; a block quarantines the sender locally for the session
cluster: transfer
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/scanner.js
---

# Scan and quarantine

Scan and quarantine is `Scanner.scan(file)` and what follows a block. "Quarantine" in the UI is `banned` in code: a device blocked from sending until the app restarts.

## Why this shape

The scanner shows the mechanism only. Its list holds one test term, because real words appear in ordinary documents and a match quarantines someone (`src/scanner.js:5-12`). Quarantine is local. A network-wide ban message used to let any room member silence any other device with no undo (`src/app.js:477-478`).

## Shape

- Verdict `{ allowed, reasons, category, skipped? }`: `src/scanner.js:30-49`
- Checks: the file name against the blocklist (`src/scanner.js:20`, `src/scanner.js:35`), and text content under 2 MB (`src/scanner.js:36-42`). The image-hash check runs only if the hash set is non-empty, and it is empty (`src/scanner.js:21`, `src/scanner.js:43-47`). That part is a ghost: see [map/CONTEXT.md](../../CONTEXT.md).
- Off switch: `settings.scanning`: `src/scanner.js:31`
- Sender: scans before encrypting. A block logs an incident and quarantines this device: `src/app.js:473-481`
- Receiver: scans the rebuilt file. A block logs an incident, quarantines the sender, and declines with a reason: `src/app.js:877-889`
- `markBanned`: `src/app.js:402-410`. Its effects: no sending (`src/app.js:438`), offers ignored (`src/app.js:684`), not a target (`src/app.js:329`)
- One session only: `banned` is not persisted in the roster (`src/app.js:358`) and is cleared at load (`src/app.js:22`)
- Incidents are stored with history: `src/app.js:1010-1018`

## Connected to

- **owns:** incidents
- **owned-by:** `src/scanner.js` (verdict), `src/app.js` (consequences)
- **joins:** [Transfer record](transfer-record.md) (`scan`, `blocked`), [Roster](../pairing/roster.md) (`banned`), [History entry](history-entry.md) (incidents)
- **looks-like-but-is-not:** [Pair digits](../pairing/pair-digits.md) rejection, which also stops transfers but is about identity

## If you change this

- **Hits:** `test/scanner.test.js`. A real word list would quarantine people over ordinary files. Persisting `banned` would make a quarantine permanent, with no undo in the UI.
- **Does not hit:** the Worker. There is no ban message on the network.

## Surfaces

| Surface | Role |
|---|---|
| incidents tab (UI) | lists blocks |
| settings | scanning switch |

## See

- Source: `src/scanner.js`
