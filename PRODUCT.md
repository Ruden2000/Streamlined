# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

One Vite web build (`src/`, `index.html`) ships everywhere: as a PWA on Cloudflare Pages (added to the Home Screen on iPhone), wrapped by Tauri for Windows (system-tray app, MSIX for the Microsoft Store) and by Capacitor for Android (APK). macOS and native iOS builds are planned, not started. The wrappers don't change the design language: it stays web.

## Users

The public: anyone who moves files between **their own** devices, especially across platforms where AirDrop doesn't reach (Windows ↔ iPhone, Android ↔ PC). It is not a stranger-to-stranger sharing network. That framing keeps the Trust & Safety burden low, and changing it means revisiting the Trust & Safety track in `ROADMAP.md`.

The owner is the first real user: the Windows desktop app running from the tray at startup, plus an iPhone with the PWA on its Home Screen.

The job: get a file, photo or snippet of text from the device in hand onto another of my devices right now, without an account, a cable or a cloud upload.

## Product Purpose

Fast, private, end-to-end-encrypted file transfer between a person's own devices, with no account. Up to 6 devices link once with a pairing code or QR code, then send any file type between them peer-to-peer. Success is a transfer that just arrives on the other device, even when that device is on another network or has the app closed, and no server ever sees the contents.

## Positioning

The four claims below are confirmed together as the difference from AirDrop, LocalSend, PairDrop and similar tools:

1. **Cross-platform AirDrop.** Windows, iPhone, Android and web in one paired group of up to 6 devices, with no account.
2. **Works off the LAN.** Devices don't need the same Wi-Fi. WebRTC goes direct where it can, and a Cloudflare TURN relay (which only carries ciphertext) handles strict NATs.
3. **Verifiable E2E privacy.** Each connection uses its own ephemeral ECDH P-256 key exchange, signed by each device's lasting identity key and bound to that WebRTC connection, giving forward secrecy. The first time two devices link, both show the same six digits; once a person confirms them, a malicious signalling server can't get in between. File contents only ever cross a server as ciphertext; the one plaintext exception is the "file incoming" alert (file name, size and sender device name), which goes through the signalling server so a closed app can still notify.
4. **Always-on delivery.** The desktop tray helper, Web Push and FCM ring a "file incoming" doorbell even when the app is closed. Clipboard sync and encrypted history belong to the same always-there promise.

## Operating Context

- **Pairing:** one device creates a 6-character code or QR code, and the others type or scan it. The server is sent a hash of the code as the room id. The code is short enough to be worked out from that hash, so it introduces devices and is never what protects a file.
- **Sending:** pick files or use the OS share sheet (PWA `share_target`), choose a destination device, and watch per-chunk progress. Transfers can be resumed and retried. Large receives are stored on disk in IndexedDB, and the desktop app can write straight to a folder.
- **Receiving:** auto-accept and auto-save are optional settings. Otherwise an incoming offer waits for a decision. When the app is closed, a notification wakes the user.
- **Ongoing:** a synced clipboard text box that appears on every linked device, searchable transfer history, and downloadable copies of up to 20 recent received files.
- **Environments:** desktop windows and the tray, phone screens in portrait, standalone PWA mode, and light or dark themes.

## Capabilities and Constraints

- **Settings:** content safety scanning (on by default, and disabling it shows a warning), shrink photos before sending, auto-accept, auto-save, sound on complete, notifications, launch at startup (desktop), light/dark theme, history size, downloadable copies (up to 20), and an editable device name.
- **Limits:** 6 devices per pairing group. The pairing code is short by design, so the key exchange and the one-time digit check are what protect a transfer. Strict or symmetric NATs depend on TURN being reachable.
- **Data at rest:** history records in `localStorage` and file copies in IndexedDB, both encrypted.
- **Content scanning:** a client-side scan of plaintext runs before encryption. It **stays on by default but is kept low-key**: it is never marketed or put front and center in the UI. CSAM hash matching is still a stub, device quarantine is advisory only, and incident reporting is a local log. Each of these needs a licensed service and legal authorization first.
- **Undecided:**
  - A public store listing is gated on the Trust & Safety/legal decision (`docs/STORE.md`, ROADMAP Phase 5).
  - The Play Console listing needs its `assetlinks.json` fingerprint.
  - Windows signing and the Store MSIX are wired but dormant until their secrets exist.
  - The Store copy has no launch-at-startup yet.
- **Terminology:** "pairing code", "linked devices", "verification code", "transfer history", and "Security" (the log of blocked or flagged files).

## Brand Commitments

- **Name:** **Streamlined**. The source folder is `Streamline` but the product name keeps its "d".
- **Existing line:** "Fast, private, end-to-end-encrypted file transfer."
- **Existing assets:** `public/logo.png`, `assets/icon.png`, the PWA icons (`public/pwa-*.png`), and the privacy and terms pages (`public/privacy.html`, `public/terms.html`).

## Evidence on Hand

- **Technical claims:** the README's "What's real vs. in progress" table and the Vitest suite under `test/` back them up.
- **Absent, never to be fabricated:** users, download counts, testimonials, press, reviews, benchmarks, pricing, and any app store listing. Never claim scanning is a complete safety system, because the hash matching is a stub.

## Product Principles

1. **The server is never trusted with contents.** Any feature that needs a server to see plaintext is out of scope.
2. **No account, ever.** Pairing is the identity.
3. **Arrive, don't ask.** A transfer should land on the other device with the fewest decisions, but security checkpoints such as verification codes stay visible.
4. **Same product on every device.** One shared web build, so behavior and language match across Windows, iPhone, Android and web.
5. **Say only what's true.** Privacy and safety claims match what the code actually does.
