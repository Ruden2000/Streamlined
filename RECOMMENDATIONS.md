# Streamlined — Optimizations & Improvements (prioritized)

Recommendation backlog, last reviewed against the code at **v1.4.3**. Tiers: **P0** = required
for a real cross-device product, **P1** = security, reliability and performance, **P2** = UX and
growth. Item numbers are stable so older references still point at the right thing.

Status: ✅ done · 🟡 partly done · ⬜ open

---

## Done so far

| # | Item | Shipped in |
|---|---|---|
| 1 | WebRTC DataChannel transport + signalling server (Node dev, Cloudflare Worker prod) | first release |
| 5 | Forward secrecy (ephemeral ECDH per session) | 1.4.0 |
| 8 | Backpressure via `bufferedAmount` | first release |
| 9 | Resumable / retryable transfers | 1.2.0 |
| 10 | Large receives fold into disk-backed blobs instead of memory; desktop writes to a chosen folder | 1.2.0, 1.3.2 |
| 14 | PWA: installable, service worker, manifest + icons; Web Share Target | first release; share target 1.3.0 |

---

## P0 — Required for a real product

1. ✅ **Real cross-device transport (WebRTC).** Done — see above.

2. 🟡 **Harden the key exchange.**
   *Done (1.4.0):* ephemeral P-256 ECDH with HKDF, the pairing code as salt, and a six-digit
   verification string per device. Pairing codes now come from `crypto.getRandomValues` (they
   used `Math.random()` before; fixed after 1.4.3). The signalling Worker rate-limits each client
   IP at its entry point (30 room requests/min across all rooms, `/turn` on its own 30/min budget),
   so code guessing can't fan out across rooms.
   *Done (1.5.1):* each device has a lasting identity key that signs its session key; the pair's
   six digits come from both identities, must be confirmed once before anything transfers, and
   are pinned after that. An identity change blocks the device until it is confirmed again.
   *Still open:*
   - Rooms never expire, and a rate limit only slows guessing: a distributed attacker with many
     IPs still gets through eventually. Expiring idle rooms (and their stored push subscriptions)
     would shrink the target.

3. ⬜ **CSAM detection: integrate a licensed service + mandated reporting.**
   `knownIllegalHashes` in `src/scanner.js` is intentionally empty. Integrate **PhotoDNA /
   Cloudflare CSAM Scanning Tool / Thorn Safer / Google CSAI Match** (all require authorization) and
   legally reviewed **NCMEC reporting** (US: 18 U.S.C. §2258A). Involve counsel before any public
   listing (`docs/STORE.md`).

4. ⬜ **Move ban enforcement server-side.**
   The broadcast "quarantine" is still advisory; the Worker has no ban logic, so a modified client
   can ignore it. Enforce bans on the signalling/relay side so a flagged device can't pair or relay.

---

## P1 — Security, reliability, performance

5. ✅ **Forward secrecy.** Done in 1.4.0.

6. ⬜ **Whole-file integrity manifest.** Per-chunk AES-GCM tags catch tampering within a chunk, but
   there is no whole-file SHA-256 or signed manifest, so dropped or reordered chunks aren't detected
   end to end.

7. 🟡 **Device authentication & approval.**
   *Done:* "trusted devices" (1.3.0), which lets a specific device's offers be auto-accepted.
   *Still open:* long-lived per-device keypairs and an explicit "approve new device" step
   (trust-on-first-use with verification). Today anyone holding the code can join.

8. ✅ **Flow control / backpressure.** Done.

9. ✅ **Resumable transfers.** Done in 1.2.0.

10. ✅ **Stream to disk for large files.** Done for receives (disk-backed blobs, IndexedDB) and the
    desktop app (chosen save folder). On the web the File System Access API
    (`showSaveFilePicker`) isn't used; add it only if browser downloads prove limiting.

11. ⬜ **Offload crypto/hashing to a Web Worker.** All encryption still runs on the main thread.

12. 🟡 **Harden history-at-rest.**
    *Done:* history records are encrypted in `localStorage`; re-downloadable copies moved to
    IndexedDB (`src/store.js`), also encrypted.
    *Still open:* the at-rest key is still derived from the pairing code alone. Add an optional
    device passphrase, auto-expiry, and a "panic wipe".

13. ⬜ **False-positive handling.** Blocked files have no review or appeal path, and the blocklist
    is a hard-coded demo list rather than a server-managed, versioned corpus.

---

## P2 — UX, accessibility, growth

14. ✅ **PWA + Web Share Target.** Done.

15. 🟡 **Accessibility pass.**
    *Done:* dialogs trap Tab focus, close on Escape, and restore focus; toasts and the clipboard
    view are `aria-live` regions; the drop zone is keyboard-operable. `prefers-reduced-motion` is
    honoured (`glass.css`, `desk.css`, `MotionConfig`). The desktop redesign had a keyboard pass:
    every tab stop on Overview, Devices, Transfers, Clipboard and Settings shows a focus ring, and
    text fields get a 2px ring on desktop.
    *Still open:* a contrast audit, and the same keyboard pass on the phone layout.

16. 🟡 **Richer transfer UI.**
    *Done:* speed and ETA (1.3.0), Download all (1.3.2).
    *Still open:* **cancel** a transfer mid-way.

17. 🟡 **Quality-of-life.**
    *Done:* paste-to-send and folders (1.1.9), trusted-device memory and photo shrinking before send
    (1.3.0), folder structure preserved (1.4.1).
    *Done (unreleased, desktop redesign):* drop files onto a specific device, or use its Send to
    button (`sendFilesTo`); the chosen destination is remembered across restarts.
    *Still open:* device avatars, and general pre-encryption compression (only photos are shrunk).

18. ⬜ **Internationalization (i18n)** and a copy/tone pass. UI strings are hard-coded English.

19. 🟡 **Test suite.**
    *Done:* Vitest covers crypto, QR, QR scanning, the scanner, transport, reconnect, session,
    signalling, FCM and VAPID (`test/`), and runs in CI and before every release.
    *Still open:* a **Playwright** end-to-end test across two browser contexts doing a real
    transfer, and fuzzing chunk reassembly.

20. 🟡 **Desktop redesign** (December 2026, unreleased; commits `40a4f78`, `1acf6d5` and later).
    A separate desktop layout over 900px (`src/ui/desk/`, `src/ui/desk.css`, see `DESIGN.md`),
    plus per-device settings, opt-in clipboard history, and a tray Quick send. Computers keep the
    desktop palette at any width, so the Quick send window matches; phones are pixel-identical to
    before. Verified in Chromium and in the real Windows app (WebView2) at 1200×760.
    *Still open before the release:*
    - Click the tray's **Quick send** on an unlocked PC and check the window lands above the tray,
      then that **Show Streamlined** restores 1200×760.
    - Drag real files from File Explorer onto the drop zone and onto a device row (only simulated so
      far).
    - Run the Android app, and look at a tablet wider than 900px (iPad landscape), which gets the
      desktop layout.
    - Repair `npm run tauri:dev`: `devUrl` waits on 5173 while Vite serves 8080, and Vite's watcher
      crashes on `src-tauri/target`. It runs with Vite started on 8080 ignoring `src-tauri/**`,
      plus `tauri dev --no-watch` with `devUrl` and an empty `beforeDevCommand` passed in
      `--config`.

---

## Cross-cutting decision to make

**Client-side scanning is a deliberate privacy trade-off.** It's the only way to combine E2E
encryption with content blocking, but it's bypassable and carries civil-liberties concerns (the
Apple-2021 debate). Decide explicitly: ship client-side scanning, scan only on the recipient,
restrict scanning to specific contexts, or treat it as policy + reporting rather than prevention.
Whichever way, document it in a public transparency note. This decision still gates any public
store listing (`ROADMAP.md` Phase 5, `docs/STORE.md`).
