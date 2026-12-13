---
type: object
title: Android shell
description: "Capacitor wrapper around the same web app: bare activity, camera and internet, local and FCM notifications"
cluster: platforms
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: capacitor.config.json
---

# Android shell

The Android shell is the Capacitor app `com.streamlined.app`. It loads the built `dist/` and adds native notifications, with FCM push once configured.

## Why this shape

Every platform runs the same `src/`, so the shell adds only what a WebView lacks. The WebView has no Notification API, so in-app alerts use the Local Notifications plugin. Waking a closed app needs FCM (`src/app.js:1316-1321`).

## Shape

- `appId: com.streamlined.app`, `webDir: dist`: `capacitor.config.json`
- Activity: a bare `BridgeActivity`: `android/app/src/main/java/com/streamlined/app/MainActivity.java:5`
- Manifest: `singleTask`, `INTERNET`, `CAMERA`: `android/app/src/main/AndroidManifest.xml:15`, `android/app/src/main/AndroidManifest.xml:34`, `android/app/src/main/AndroidManifest.xml:37`
- Plugins: local-notifications and push-notifications: `package.json:32-33`, `src/app.js:1318-1321`, `src/app.js:1403-1433`
- FCM applies only when `google-services.json` is present, and it is not in the repo: `android/app/build.gradle:60-65`
- Version: `android/app/build.gradle:10-11`. See [Release version](release-version.md).
- The copied web build under `android/app/src/main/assets/public` is gitignored (`android/.gitignore:96`)
- Ghost: the template tests `ExampleUnitTest` and `ExampleInstrumentedTest` under `com/getcapacitor/myapp`

## Connected to

- **owns:** the APK
- **owned-by:** the release workflow's Android job (`.github/workflows/release.yml`)
- **joins:** [Push subscription](../transport/push-subscription.md) (FCM token), [Release version](release-version.md)
- **looks-like-but-is-not:** the installed web app on Android, which uses Web Push through the [Web service worker](web-service-worker.md)

## If you change this

- **Hits:** `npm run build` then `cap sync` before any Android build (`NATIVE.md`). `versionCode` must rise every release. The app id is tied to the signing key and `public/.well-known/assetlinks.json`.
- **Does not hit:** app logic, which is the same `src/`.

## Surfaces

| Surface | Role |
|---|---|
| Android phone | runs it |
| CI | builds and signs the APK |

## See

- Source: `capacitor.config.json`, `android/app/build.gradle`
