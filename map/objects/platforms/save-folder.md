---
type: object
title: Save folder
description: Desktop-only destination folder for received files, held natively so page script can't aim writes elsewhere
cluster: platforms
universe: live
status: verified
verified: 2026-12-12 @ f9dcceb
entity: src-tauri/src/lib.rs
---

# Save folder

The save folder is the Windows folder that received files are written into, when the person has picked one. The path lives in the app's config directory as `save_folder.txt`. `settings.saveFolder` in the page mirrors it for display.

## Why this shape

Only the native folder picker can set the path. Script in the page can therefore never aim a write, or an "open", at another folder such as Windows Startup (`src-tauri/src/lib.rs:225-226`). File names come from another device, so every path segment is checked before anything is written.

## Shape

- Record: `<app config dir>/save_folder.txt`, which counts only while the folder exists: `src-tauri/src/lib.rs:227-239`
- Set by `pick_folder` (`src-tauri/src/lib.rs:258-276`), read by `get_save_folder` (`src-tauri/src/lib.rs:278-282`), cleared by `clear_save_folder` (`src-tauri/src/lib.rs:284-289`)
- `save_into_folder(name, b64)`: segment check, canonical-parent check, never overwrites (it adds `name (2).ext`), then writes: `src-tauri/src/lib.rs:291-341`
- `safe_relative_path` rejects `.`, `..`, colons and control characters, and keeps a sent folder's structure: `src-tauri/src/lib.rs:343-369`
- Open or reveal works only inside the folder: `src-tauri/src/lib.rs:249-256`, `src-tauri/src/lib.rs:456-509`
- Page side: desktop only (`src/app.js:1064`). Files over 256 MiB, or a failed write, fall back to a normal download (`src/app.js:1062-1083`). Bytes cross the bridge as base64 (`src/app.js:1071`).
- Used on arrival (`src/app.js:909-913`) and by history downloads (`src/app.js:1123-1133`)
- Tests: `src-tauri/src/lib.rs:377-455` (run in CI)

## Connected to

- **owns:** files written to disk
- **owned-by:** the Tauri process
- **joins:** [Incoming file](../transfer/incoming-file.md), [History entry](../transfer/history-entry.md) (`savedPath`)
- **looks-like-but-is-not:** auto-save (`settings.autoSave`), which is the browser download path on every platform (`src/app.js:913`)

## If you change this

- **Hits:** the path checks are the security boundary for peer-supplied names, so keep the tests next to them. The base64 bridge doubles memory, which is why the 256 MiB cap exists.
- **Does not hit:** web, iPhone or Android.

## Surfaces

| Surface | Role |
|---|---|
| settings (desktop) | choose, clear |
| history rows | open, show in folder |

## See

- Source: `src-tauri/src/lib.rs:220-369`
