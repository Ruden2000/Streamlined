# How to walk the map

Start at [AGENTS.md](AGENTS.md), pick a cluster, open its `_index.md`, then one card. Each card says why the thing has its shape, where it lives (`path:line`), and what a change to it hits.

## Universes

| Universe | Meaning | In this repo |
|---|---|---|
| live | in force; implement and cite against these | everything carded unless marked otherwise |
| leftover | present, no longer the main path | JSON `chunk` messages (binary frames replaced them); the same-browser BroadcastChannel transport (fallback when the Worker is unreachable); `server/signaling.js` (local development only) |
| ghost | named but not wired; do not build on it | the image-hash blocklist in `src/scanner.js` (always empty); Capacitor's example tests under `android/app/src/test` and `androidTest` |

## Names that collide

| Word | Means | Not to be confused with |
|---|---|---|
| pairing code | the 6-character network code (`state.network.code`), in join links and QR codes | the six confirmation digits (`d.digits`) |
| network | the room a pairing code opens; room id is `sha256("streamlined:"+code)` cut to 16 hex | a Wi-Fi network |
| confirmed | a peer whose identity key is pinned (`d.verified`, `d.pinnedIk`) | Trust |
| Trust | auto-accept offers from one device (`settings.trusted`) | confirmed |
| quarantine | this device blocked from sending until restart (`banned` in code) | a blocked file |
| Delivered / Arrived | sent / received transfer with status `done` | Complete (the download box only) |
| listener | the Windows tray helper's Worker socket (`role: "listener"`) | a DOM event listener |
| network key | key from the pairing code, history storage only (`state.network.key`) | the per-pair session key (`d.sessionKey`) |

## Status of the map

All 25 object cards, four process cards and the change-impact index are written and verified against commit `70dcb3d` (2026-12-12). Read every `src/app.js:<line>` citation as "in `src/app.js` at `70dcb3d`" (`git show 70dcb3d:src/app.js`).

A React UI rebuild is moving code out of `src/app.js`. The rendering section (`src/app.js:1152-1613` at `70dcb3d`) and the UI wiring (`src/app.js:1959-2378`) now live in `src/ui/*.jsx`. Logic calls `emit()` from `src/ui/store.js`, and the entry is `src/main.jsx` (`src/main.js` and `src/styles.css` are gone). Until the cards are re-verified after that commit, find the code by the function name a card mentions, not by line. Mark a card `stale` rather than guessing a new line.
