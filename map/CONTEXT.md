# How to walk the map

Start at [AGENTS.md](AGENTS.md), pick a cluster, open its `_index.md`, then one card. Each card says why the thing has its shape, where it lives (`path:line`), and what a change to it hits.

## Universes

| Universe | Meaning | In this repo |
|---|---|---|
| live | in force; implement and cite against these | everything carded unless marked otherwise |
| leftover | present, no longer the main path | the same-browser BroadcastChannel transport (fallback when the Worker is unreachable); `server/signaling.js` (local development only) |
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
| network key | key from the pairing code, history storage only (`state.network.key`) | the per-connection session keys (`d.keys`) |

## Status of the map

Each card names the commit it was checked against. The cards on pairing, connections and transfers were updated at `ba049d1` (2026-12-22, handshake protocol 3) and mostly cite functions by name. In every card, `path:line` citations were taken at `f9dcceb` (2026-12-12), so search for the function rather than trusting the number. `src/app.js` holds the logic and the actions the UI calls. The screens are `src/ui/*.jsx` (phones and windows up to 900px) and `src/ui/desk/*.jsx` (wider windows, chosen by `useDesktop()`), drawn from the `ui` object and `emit()` in `src/ui/store.js`, and the entry is `src/main.jsx`. When code moves again, re-check citations with `git show <commit>:<path>`, and mark a card `stale` rather than guessing a new line.
