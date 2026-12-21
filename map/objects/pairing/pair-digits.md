---
type: object
title: Pair digits
description: Six digits both devices show for a pair, built from the two identities; confirming them pins the peer
cluster: pairing
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src/crypto.js
---

# Pair digits

Pair digits are the six-digit code shown in a device row (labelled "Code" in the UI, `d.digits` in code). A person compares them on both screens once, which pins the peer's identity.

## Why this shape

The digits are built from the two identities and the pairing code, not from the session keys. They stay the same every session, so they only need comparing once. `digitsFor` records which identity the person actually saw, because `d.ik` is overwritten by every ping.

## Shape

- `SHA-256("streamlined-pair-v1|" + code + "|" + sorted identity pubs)`, first three bytes mod 1,000,000, zero-padded: `src/crypto.js:97-104`
- Computed next to the session key: `src/app.js:300-303`. Stored as `d.digits` and `d.digitsFor = peer.ik`: `src/app.js:307-308`
- Shown with Match / Don't match buttons while online and unconfirmed: `src/ui/Devices.jsx:35-45`, and on desktop in the device details card: `src/ui/desk/Devices.jsx:87-98`
- Match: `pinnedIk = digitsFor`, `verified` once a session key exists, and the roster is saved: `src/app.js:337-345`
- Don't match: the identity goes into `rejectedIdentities` for this process only (a restart undoes a mis-tap). The digits clear and the pair stays unusable: `src/app.js:347-355`, `src/app.js:310-311`

## Connected to

- **owns:** the confirmation step
- **owned-by:** the device record. Only the result (`pinnedIk`) is persisted, in [Roster](roster.md).
- **joins:** [Device identity](device-identity.md), [Pairing code and room](pairing-code-and-room.md)
- **looks-like-but-is-not:** the pairing code, which is six letters and digits and joins a network. See the name table in [map/CONTEXT.md](../../CONTEXT.md).

## If you change this

- **Hits:** version skew. Two builds with different derivations show different digits, and a careful person taps Don't match. The device row UI is at `src/ui/Devices.jsx:35-45`. Covered by `test/session.test.js`.
- **Does not hit:** existing pins. `pinnedIk` stores the identity, not the digits, so confirmed pairs stay confirmed. The [Session key](session-key.md) is not touched.

## Surfaces

| Surface | Role |
|---|---|
| person | compares and answers once per pair |
| app | computes, renders, pins |

## See

- Source: `src/crypto.js:97-104`, `src/app.js:337-355`
