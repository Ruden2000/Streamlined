---
type: object
title: Release version
description: The version string kept in four files in lockstep; the in-app updater compares it with the latest GitHub release
cluster: platforms
universe: live
status: verified
verified: 2026-12-12 @ 7614d0c
entity: src/config.js
---

# Release version

The release version is `APP_VERSION` in `src/config.js`. It is copied into three other files and released by pushing a `v*` tag.

## Why this shape

Each shell reads its version from its own build file, but the in-app update check compares `APP_VERSION` against the latest GitHub release tag. One file left behind and the app either offers an update forever, or Android refuses the install.

## Shape

- `APP_VERSION`: `src/config.js:10-12`
- Lockstep copies: `package.json:4`, `src-tauri/tauri.conf.json:4`, `android/app/build.gradle:10-11` (`versionName`, plus `versionCode` raised every release)
- Not bumped and not read at runtime: `package-lock.json:3` (says 1.1.0), `src-tauri/Cargo.toml:3` (0.1.0). The bundle takes its version from `tauri.conf.json`.
- Update check: the GitHub Releases API (`src/config.js:19-23`, `src/app.js:1488-1514`). Apply: the web reloads, the desktop runs `run_update`, Android opens the release page (`src/app.js:1515-1531`, `src-tauri/src/lib.rs:171-193`).
- The desktop updater reads `releases/latest/download/latest.json` (`src-tauri/tauri.conf.json:58-59`)
- Microsoft Store copies skip all of this (`src/app.js:1480-1486`, `src-tauri/src/lib.rs:162-170`)
- Rollback lists earlier releases and opens their pages: `src/app.js:1541-1561`
- Release trigger: `.github/workflows/release.yml:5`

## Connected to

- **owns:** what "up to date" means
- **owned-by:** whoever cuts the release
- **joins:** [Android shell](android-shell.md), [Desktop helper](desktop-helper.md) (same Tauri binary)
- **looks-like-but-is-not:** the Worker, which has no version and deploys separately

## If you change this

- **Hits:** all four files at once, and the release notes in `release.yml`. CI must be green before the tag.
- **Does not hit:** stored data. Nothing is keyed by version, except `sl:prevVersion` for rollback (`src/app.js:1532-1533`).

## Surfaces

| Surface | Role |
|---|---|
| settings (UI) | check, update, roll back |
| GitHub Releases | source of truth for "latest" |

## See

- Source: `src/config.js:10-23`
