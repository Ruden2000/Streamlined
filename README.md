# Streamlined

Fast, private, end-to-end-encrypted file transfer — no account required. Link up to **6 devices**
with a pairing code or QR, then send any file type between them. Files travel **peer-to-peer over
encrypted WebRTC**; no server ever sees their contents.

**Current version: 1.8.0.** Where to find it:

| Platform | How it ships |
|---|---|
| Web / iPhone | PWA on Cloudflare Pages (`https://streamlined-3bu.pages.dev`); on iOS, add it to the Home Screen |
| Windows | Tauri desktop app (NSIS `.exe` + `.msi`), lives in the system tray; a Microsoft Store MSIX is built too |
| Android | Capacitor app; a signed `.apk` is attached to each GitHub release (no Play listing yet) |
| macOS / iOS (native) | Not built yet — planned for last, on a Mac (see [`NATIVE.md`](NATIVE.md)) |

Related docs: [`ROADMAP.md`](ROADMAP.md) (plan and status) · [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md)
(backlog) · [`NATIVE.md`](NATIVE.md) (native builds) · [`docs/STORE.md`](docs/STORE.md) (store
publishing) · [`docs/BACKGROUND.md`](docs/BACKGROUND.md) (tray helper and notifications) ·
[`server/cloudflare/README.md`](server/cloudflare/README.md) (deploying the Worker).

---

## How it works

```
 Device A ───────── WebRTC DataChannel (AES-256-GCM, P2P) ───────── Device B
    │                    file bytes never touch a server                │
    └── signalling (SDP/ICE + "file incoming" pings) ──► Cloudflare Worker ◄──┘
        direct path fails ──► Cloudflare TURN relay (still ciphertext only)
```

- **Pairing:** one device creates a code (or QR); the others enter or scan it. The app sends the
  server a hash of the code (the room id), and join links carry the code after a `#`, which browsers
  don't send to a web server. The code is short, so treat it as a way to find each other, not as a
  secret: whoever runs the server could work it out from the hash. What protects files is the device
  check below, not the code.
- **Keys** (`src/handshake.js`): every connection runs its own handshake. Each device makes a
  throwaway P-256 key, first sends a commitment (a hash) to it and only then reveals it, so nobody in
  the middle can pick a key after seeing the other side's. Each device also has a lasting ECDSA
  identity key (non-extractable, in IndexedDB) that signs the exchange together with both ends'
  WebRTC certificates, so a signature can't be reused on another connection. HKDF then gives one
  AES-256-GCM key per direction. The throwaway halves never leave memory, so recorded traffic stays
  unreadable later (forward secrecy).
- **Confirming a device:** the first time two devices link, both show the same six digits, made from
  that connection's secret. Nothing transfers until the user taps They match, and the other device's
  identity is then pinned, so later connections need no digits. A changed identity blocks the device
  and asks again. If the handshake fails, the device shows Not secure. Version 1.7.0 and older use
  the previous handshake and show Needs update; devices already confirmed stay confirmed.
- **Transfer:** AES-256-GCM per chunk with a fresh IV, binary wire format, and the chunk's header
  (which file, which position) authenticated with it. Backpressure via `bufferedAmount`. A transfer
  cut off by a lost link continues by itself when the device is back, and large receives fold into disk-backed blobs
  (IndexedDB) rather than memory. The desktop app can write straight to a chosen folder.
- **Staying connected:** a link that drops is repaired in place (ICE restart) and rebuilt with
  backoff if that fails. The signalling socket is checked every 20 s and reconnects by itself. Links
  that are already open keep working while the signalling server is down. If the app is opened in a
  second window, the newer window takes over and the older one says so.
- **Signalling Worker:** a Durable Object per room (max 6 members). It relays handshakes, serves
  short-lived Cloudflare TURN credentials at `/turn` (STUN only if the TURN secrets aren't set), and sends closed-app notifications via Web Push (VAPID)
  and Firebase Cloud Messaging (`/subscribe`, `/fcm-register`, `/last-notify`).
- **Background (desktop):** when the window is closed to the tray the webview shuts down and a tiny
  native helper holds one WebSocket open, purely as a "doorbell" for incoming-file notifications.
  It never sees file contents. Details in [`docs/BACKGROUND.md`](docs/BACKGROUND.md).
- **Updates:** the app compares `APP_VERSION` (`src/config.js`) with the latest GitHub release tag.

---

## Project layout

```
Streamline/
├─ index.html, vite.config.js, package.json   # Vite web build (base "./" so native shells can load it)
├─ src/                                       # the web app, shared by every platform
│  ├─ main.js            entry
│  ├─ app.js             networking glue, transfers, history, rendering, UI
│  ├─ transport.js       WebRTC DataChannel transport (+ BroadcastChannel fallback)
│  ├─ handshake.js       per-connection key exchange, identity check, six digits
│  ├─ crypto.js          AES-256-GCM, hashing and the identity key via Web Crypto
│  ├─ scanner.js         client-side, pre-encryption content scanning
│  ├─ qr.js, scan.js     QR generation (local) and camera scanning (jsQR)
│  ├─ store.js           IndexedDB store for encrypted re-downloadable copies
│  ├─ config.js          signalling URL, ICE/TURN, version, update + site URLs
│  ├─ state.js, util.js  shared state/constants, DOM and format helpers
│  └─ styles.css
├─ public/               # copied verbatim: PWA manifest, service worker, icons, privacy/terms pages,
│                        #   .well-known/assetlinks.json (Android verified links)
├─ server/
│  ├─ signaling.js       Node `ws` dev signalling server (ws://localhost:8787)
│  └─ cloudflare/        production Worker: worker.js, vapid.js, fcm.js, wrangler.toml
├─ src-tauri/            # Windows/desktop shell (Rust): tray, background helper, notifications, updater
├─ android/              # Capacitor Android shell (com.streamlined.app)
├─ packaging/msix/       # Microsoft Store manifest; scripts/ builds it and configures signing
├─ test/                 # Vitest suite
└─ .github/workflows/    # ci.yml, release.yml, setup-keystore.yml
```

---

## Run it

```bash
npm install

# 1) start the local signalling server (relays handshakes only)
npm run signal            # ws://localhost:8787

# 2a) dev with hot reload …
npm run dev               # http://localhost:8080

# 2b) … or build the production bundle and serve it
npm run build             # -> dist/
npx serve dist -l 8090

npm test                  # Vitest
```

Open the app over `http://localhost` (Web Crypto and WebSockets need a secure origin; `file://`
degrades). `npm run dev` ignores `.env.production` and uses the local signalling server.

### Try a transfer

- **Two tabs on this machine:** create a code in one, enter it in the other. They connect through
  the local signalling server over real WebRTC DataChannels. If it isn't running, the app falls
  back to BroadcastChannel, which still links same-browser tabs.
- **Two real devices:** both need to reach a signalling server and load the web build. Production
  builds read `VITE_SIGNALING_URL` from [`.env.production`](.env.production); override it (and
  optionally `VITE_TURN_URL` / `VITE_TURN_USERNAME` / `VITE_TURN_CREDENTIAL`) at build time.

### Native builds

```bash
npm run android      # build web → cap sync → open Android Studio
npm run tauri:dev    # desktop hot-reload
npm run tauri:build  # installers in src-tauri/target/release/bundle
```

You don't need local toolchains for releases: pushing a `v*` tag runs the **Release** workflow,
which tests, deploys the site to Cloudflare Pages, builds the signed APK, and builds the Windows
installers. Authenticode signing (Azure Artifact Signing) and the Store MSIX switch on once their
secrets/variables exist. The secrets list and local toolchain prerequisites are in
[`NATIVE.md`](NATIVE.md).

### Deploying the signalling Worker

```bash
cd server/cloudflare && npx wrangler deploy
```

Secrets (`VAPID_PRIVATE`, `FCM_SERVICE_ACCOUNT`, `TURN_TOKEN_ID`, `TURN_API_TOKEN`) are Worker secrets, never committed.
See [`server/cloudflare/README.md`](server/cloudflare/README.md).

---

## Releasing

Bump the version in four places together — `package.json`, `src-tauri/tauri.conf.json`,
`android/app/build.gradle` (`versionName`), and `APP_VERSION` in `src/config.js` — wait for CI to
pass on `main`, then tag `vX.Y.Z`. Don't overlap releases.

---

## What's real vs. in progress

| Capability | Status |
|---|---|
| Fresh keys per connection, forward secrecy | ✅ real |
| Identity keys bound to the connection, one-time digit confirmation, pinning | ✅ real |
| AES-256-GCM, per-chunk fresh IV | ✅ real |
| WebRTC P2P transport, backpressure, resume/retry | ✅ real |
| Cloudflare signalling Worker + TURN credentials | ✅ deployed |
| Closed-app notifications (Web Push, FCM, desktop helper) | ✅ real |
| History kept on the device, encrypted with the code-derived network key (records in `localStorage`, file copies in IndexedDB). The code is stored beside it, so this stops casual reading, not someone with access to the device | ⚠️ partial |
| QR pairing (generated locally, scannable by any camera app) | ✅ real |
| Windows code signing + Store package | ⚙️ wired, dormant until Azure/Store secrets are added (see `docs/STORE.md`) |
| Android store listing | ⚠️ needs Play Console account and the PWABuilder fingerprint in `assetlinks.json` |
| Desktop "launch at startup" in the Store (MSIX) copy | ⚠️ not yet supported |
| **CSAM hash matching** | ⚠️ stub — `knownIllegalHashes` is empty; needs a licensed service (PhotoDNA/Thorn/Cloudflare) and legal authorization |
| **Quarantine of flagged devices** | ⚠️ local to the device that flagged it, for that session only; real enforcement must be server-side |
| **Incident reporting** | ⚠️ local log only; mandated NCMEC reporting needs a legal entity and counsel |
| macOS / native iOS builds | ⏳ not started |

### The E2E ⇄ scanning tension

End-to-end encryption and server-side content scanning are mutually exclusive — if a server can
read content to scan it, it isn't E2E. Streamlined scans **client-side, on plaintext, before
encryption**, so only ciphertext ever leaves the device. This is the same approach (and trade-off)
as Apple's 2021 client-side-scanning proposal: it raises the bar but a modified client can bypass
it, and it carries civil-liberties considerations. Whether to list the app publicly is a conscious
product and legal decision (ROADMAP Phase 5; `docs/STORE.md`).

`Scanner.blocklist` holds a single test trigger, `illegal-sample-block`, so the mechanism is
testable — it is not a real detection list. Everyday words such as "trafficking" were removed
because they appear in ordinary documents and a match quarantines the sender. Try it by naming a
test file `illegal-sample-block.txt`: it is blocked before encryption and logged under
**Security**.

---

## Settings

Content safety scanning (on by default; disabling warns), shrink photos before sending,
auto-accept incoming, auto-save received files, sound on complete, notifications, launch at
startup (desktop), light/dark theme, recent-history size, downloadable copies of recent received
files (up to 20), and an editable device name.

## Known limitations

- Transfers behind strict/symmetric NATs depend on the Cloudflare TURN relay being reachable.
- The 6-character pairing code is short by design (about a billion codes). Someone who guesses it, or
  runs the server, can join the room and appear as an unconfirmed device, but can't send, receive or
  read anything until a person confirms the digits.
- The "incoming file" alert (file name, size, sender's device name) passes through the Worker in
  plain text so that a closed app can be notified.
- No post-quantum key exchange yet.
- Android installs come from the GitHub-release APK until a Play listing exists.
