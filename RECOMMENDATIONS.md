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
   *Done (1.4.0, 1.5.1):* ephemeral P-256 ECDH, a lasting identity key per device, six digits
   confirmed once and then pinned, codes from `crypto.getRandomValues`, and a per-IP rate limit at the
   Worker (30 room requests/min across all rooms, `/turn` on its own 30/min budget).
   *Done (after 1.7.0, protocol 3):* the 1.5.1 digits were a plain hash of the two identities, so a
   relay could search for keys that gave matching digits (13 pairs found in under half a second).
   Every connection now runs a commit-then-reveal handshake whose signatures also cover both WebRTC
   certificates, with one key per direction and authenticated chunk headers. Control messages are
   accepted only from the verified device they concern.
   *Still open:*
   - The pairing code has about 30 bits and the room id is a fast hash of it, so the server can work
     the code out, and a guesser with many IPs can still join a room as an unconfirmed device. A longer
     code inside the QR and link, and expiring idle rooms with their push subscriptions, would fix both.
   - The "incoming file" alert crosses the Worker in plain text. Encrypting it needs a key that the
     tray helper and the service worker can also reach.
   - `/turn` hands relay credentials to anyone, limited only per IP.
   - No post-quantum exchange. Add ML-KEM beside ECDH once Web Crypto has it in every target browser.
   - Pairs confirmed on 1.7.0 or older were confirmed with the weaker digits. Their pins were kept;
     leaving the network and pairing again re-checks them.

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

6. ✅ **Whole-file integrity.** Each chunk's transfer id, position and total are authenticated with it, and
   the receiver accepts only the next expected position and the full size, so changed, dropped,
   repeated or reordered chunks fail the transfer. No separate whole-file hash is needed for that.

7. 🟡 **Device authentication & approval.**
   *Done:* "trusted devices" (1.3.0), which lets a specific device's offers be auto-accepted;
   per-device identity keys and one-time confirmation (1.5.1). Holding the code lets a device appear
   in the list, but it can't transfer until confirmed.
   *Still open:* a way to remove one device for everyone in the network.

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

20. 🟡 **Desktop redesign** (released in 1.7.0).
    A separate desktop layout over 900px (`src/ui/desk/`, `src/ui/desk.css`, see `DESIGN.md`),
    plus per-device settings, opt-in clipboard history, and a tray Quick send. Computers keep the
    desktop palette at any width, so the Quick send window matches; phones are pixel-identical to
    before. Verified in Chromium and in the real Windows app (WebView2) at 1200×760. An iPad in
    landscape (1180px) gets the desktop layout and works; in portrait it keeps the phone layout.
    Keyboard hints are hidden on touch screens and read ⌘ on Apple devices. `npm run tauri:dev` works
    again (`devUrl` on 8080, Vite ignores the Rust and Android build folders).
    *Not yet seen with real input* (the PC was locked, and there is no Android SDK here):
    - Click the tray's **Quick send** and check the window lands above the tray, then that
      **Show Streamlined** restores 1200×760.
    - Drag real files from File Explorer onto the drop zone and onto a device row (only simulated so
      far).
    - Run the Android app. Phones keep the old layout, which the CI build compiles; nothing
      Android-specific changed.

---

## Cross-cutting decision to make

**Client-side scanning is a deliberate privacy trade-off.** It's the only way to combine E2E
encryption with content blocking, but it's bypassable and carries civil-liberties concerns (the
Apple-2021 debate). Decide explicitly: ship client-side scanning, scan only on the recipient,
restrict scanning to specific contexts, or treat it as policy + reporting rather than prevention.
Whichever way, document it in a public transparency note. This decision still gates any public
store listing (`ROADMAP.md` Phase 5, `docs/STORE.md`).
