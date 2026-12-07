# Building the native apps

One web build (Vite `dist/`) is wrapped in two shells:

- **Capacitor** → Android (and iOS later) — project in `android/`
- **Tauri 2** → Windows (and macOS later) — project in `src-tauri/`

iPhone users currently run the PWA from the Home Screen; there is no native iOS or macOS build yet.

> ⚠️ **Production/native builds must set `VITE_SIGNALING_URL`.** Inside a packaged app the page
> origin is `localhost`, so without it the app would look for a signalling server on the device
> itself. `npm run build` picks it up from [`.env.production`](.env.production), which points at the
> deployed Cloudflare Worker; `npm run dev` ignores that file and uses `ws://localhost:8787`.
>
> The desktop app's Content Security Policy (`app.security.csp` in `src-tauri/tauri.conf.json`)
> lists that Worker's host in `connect-src`. **If the signalling URL ever changes, change it there
> too**, or the desktop app will be refused the connection. The policy blocks injected scripts;
> `style-src` is excluded from Tauri's nonce injection because the UI uses inline `style=` attributes.

---

## Releases are built in GitHub Actions

You don't need Android Studio or Rust installed to ship. Pushing a `v*` tag runs
[`.github/workflows/release.yml`](.github/workflows/release.yml), which:

1. runs the tests and a production build,
2. creates the GitHub release and deploys the web app to Cloudflare Pages,
3. **Android** (Ubuntu, JDK 21): `cap sync android` → `gradlew assembleRelease` → attaches a signed
   `Streamlined.apk`,
4. **Windows** (`windows-latest`): `tauri-action` builds the NSIS `.exe` and `.msi`, signs them for
   the in-app updater, and publishes `latest.json`; optionally Authenticode-signs them and builds a
   Store MSIX (see below).

[`ci.yml`](.github/workflows/ci.yml) runs the tests plus desktop and Android compile checks on every
push to `main`. Wait for it to pass before tagging.

### Secrets and variables the release uses

| Name | Kind | Used for |
|---|---|---|
| `KEYSTORE_BASE64`, `KEYSTORE_PASS`, `KEY_ALIAS`, `KEY_PASS` | secrets | Android release signing |
| `GOOGLE_SERVICES_JSON` | secret, optional | base64 `google-services.json`; enables FCM push. Without it the APK builds with no FCM |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secrets | signs the Windows build for the Tauri updater |
| `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID` + vars `ARTIFACT_SIGNING_ENDPOINT`, `ARTIFACT_SIGNING_ACCOUNT`, `ARTIFACT_SIGNING_PROFILE` | secrets + variables, optional | Authenticode signing via Azure Artifact Signing ([`scripts/configure-signing.ps1`](scripts/configure-signing.ps1)). Until set, the installers are unsigned and SmartScreen warns |
| vars `STORE_IDENTITY_NAME`, `STORE_PUBLISHER`, `STORE_PUBLISHER_DISPLAY_NAME` | variables, optional | builds the Microsoft Store MSIX ([`scripts/build-msix.ps1`](scripts/build-msix.ps1), [`packaging/msix/`](packaging/msix/AppxManifest.xml)) and uploads it as a workflow artifact. It is not attached to the public release |

The Android keystore was created once with
[`setup-keystore.yml`](.github/workflows/setup-keystore.yml) (manual `workflow_dispatch`). Keep the
keystore and its passwords somewhere permanent: without them you can't publish an update to the
same package. Setup steps for Azure signing and the Store identity are in
[`docs/STORE.md`](docs/STORE.md) ("Windows").

---

## Building locally (optional)

### Android (Capacitor)
**Prereqs:** [Android Studio](https://developer.android.com/studio) (bundles the SDK) and **JDK 21**
(what CI uses).

```bash
npm run android          # build web → cap sync android → open Android Studio
# in Android Studio: ▶ Run to a device/emulator
```
CLI alternative: `cd android && ./gradlew assembleDebug`

### Windows (Tauri)
**Prereqs:** [Rust](https://rustup.rs), **Microsoft C++ Build Tools**, WebView2 (preinstalled on
Windows 11).

```bash
npm run tauri:dev        # hot-reload desktop dev
npm run tauri:build      # → src-tauri/target/release/bundle (nsis .exe / msi)
```

### iOS + macOS (not started — needs a Mac or a macOS CI runner)
```bash
# iOS (Capacitor)
npm i @capacitor/ios && npx cap add ios && npx cap sync ios && npx cap open ios   # Xcode
# macOS desktop (Tauri)
npm run tauri:build      # → .app / .dmg; notarize for distribution
```

---

## Identifiers

- Capacitor `appId`: `com.streamlined.app` — `capacitor.config.json`
- Tauri `identifier`: `com.streamlined.app` — `src-tauri/tauri.conf.json`

The Play package ID can never change after publishing, so settle it before the first store
submission. Android verified links need the release key's SHA-256 fingerprint in
[`public/.well-known/assetlinks.json`](public/.well-known/assetlinks.json) (still a placeholder).

## Versioning

Every release bumps four places together: `package.json`, `src-tauri/tauri.conf.json`,
`android/app/build.gradle` (`versionName`, plus `versionCode`), and `APP_VERSION` in
`src/config.js`. The in-app updater compares `APP_VERSION` with the latest GitHub release tag.

## Native features already in place

- **Desktop tray helper:** closing the window shuts down the webview and leaves a small native
  process holding one WebSocket for incoming-file notifications. Optional launch at startup (not
  yet in the Store MSIX copy). See [`docs/BACKGROUND.md`](docs/BACKGROUND.md).
- **Desktop save folder:** received files can be written straight to a chosen folder, with
  Open / Show in folder.
- **Android:** local notifications, and FCM push when `GOOGLE_SERVICES_JSON` is configured.
- **QR scanning** uses the camera through the web layer (jsQR), so it works in every shell.

Still to add: a native share sheet / file picker on mobile and background transfer.

## Notes

- WebRTC runs in the system WebView (Android), WebView2 (Windows) or WKWebView (Apple).
- `dist/`, `android/app/build/` and `src-tauri/target/` are build outputs (see `.gitignore`).
