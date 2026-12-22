---
type: object
title: Pair digits
description: Six digits both devices show on first link, made from that connection's secret; confirming them pins the peer
cluster: pairing
universe: live
status: verified
verified: 2026-12-22 @ ba049d1
entity: src/handshake.js
---
# Pair digits

Pair digits are the six-digit code shown for a device that is not confirmed yet (labelled "Code" in the UI, `d.digits` in code). A person compares them on both screens once, which pins the peer's identity.

## Why this shape

Until 1.7.0 the digits were a plain hash of the two identities. A relay could try keys until both sides showed the same six digits: 13 matching pairs turned up in 428 ms. They are now derived from the connection's shared secret, after both sides have committed to their keys, so a relay gets one blind guess in a million. The price is that they differ on every connection, which doesn't matter: once confirmed, the pinned identity is what gets checked.

## Shape

- 64 bits of HKDF output modulo 1,000,000, zero-padded: end of `onReveal` in `src/handshake.js`
- Stored as `d.digits`, with `d.digitsFor` recording the identity they belong to: `settleSession` in `src/app.js`
- Shown with Match / Don't match while online and unconfirmed: `src/ui/Devices.jsx`, `src/ui/desk/Devices.jsx`
- Match: `pinnedIk = digitsFor`, and the roster is saved: `confirmPair` in `src/app.js`
- Don't match: the identity goes into `rejectedIdentities` until restart, so a mis-tap can be undone
- A failed handshake shows no digits at all: the device reads "Not secure" (`d.insecure`)

## Connected to

- **owns:** the confirmation step
- **owned-by:** the device record. Only the result (`pinnedIk`) is persisted, in [Roster](roster.md).
- **joins:** [Session key](session-key.md), [Device identity](device-identity.md)
- **looks-like-but-is-not:** the pairing code, which is six letters and digits and joins a network. See the name table in [map/CONTEXT.md](../../CONTEXT.md).

## If you change this

- **Hits:** version skew. Two builds with different derivations show different digits, and a careful person taps Don't match, so raise `PROTO`. Covered by `test/handshake.test.js`.
- **Does not hit:** existing pins. `pinnedIk` stores the identity, not the digits. Pairs confirmed on 1.7.0 or older keep their pin.

## Surfaces

| Surface | Role |
|---|---|
| person | compares and answers once per pair |
| app | computes, renders, pins |

## See

- Source: `src/handshake.js`, `src/app.js` (`settleSession`, `confirmPair`)
