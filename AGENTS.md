# Streamlined

End-to-end encrypted peer-to-peer file transfer between a person's own devices: one web app (`src/`) shipped as a Windows app (Tauri), an Android app (Capacitor) and a web/iPhone version (Cloudflare Pages), introduced to each other by a Cloudflare Worker.

## Where things live

| Path | What it holds |
|---|---|
| `src/` | the app every platform runs; `app.js` is the bulk of it |
| `server/cloudflare/` | the signalling Worker (rooms, rate limits, push); `server/signaling.js` is the local dev server |
| `src-tauri/` | Windows shell and tray helper (Rust) |
| `android/` | Android shell (Capacitor) |
| `public/` | web/iPhone extras: service worker, policies, `assetlinks.json` |
| `test/` | Vitest suite |
| `.github/workflows/`, `scripts/`, `packaging/` | CI, tag-driven release, signing and MSIX |
| [map/](map/AGENTS.md) | the system map: what each part is and what a change hits |

## Route by task

| If | Go to |
|---|---|
| you need to understand a part before changing it | [map/AGENTS.md](map/AGENTS.md) |
| building or running locally | [README.md](README.md) |
| building the native apps, CI secrets | [NATIVE.md](NATIVE.md) |
| changing the Worker | [server/cloudflare/README.md](server/cloudflare/README.md) |
| changing anything a person sees | [DESIGN.md](DESIGN.md), [PRODUCT.md](PRODUCT.md) |
| background, notifications, updates | [docs/BACKGROUND.md](docs/BACKGROUND.md) |
| app store publishing | [docs/STORE.md](docs/STORE.md) |
| picking up open work | [RECOMMENDATIONS.md](RECOMMENDATIONS.md) |

## Checks

- `npm test` before every commit; `npm run build` before anything uses `dist/`.
- `cargo test` in `src-tauri/` for the Rust side; `.github/workflows/ci.yml` must pass before a release tag.
