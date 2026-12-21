# Change-impact index

Before a change, find the row and open those cards. Each card's **If you change this** section holds the first-order waterfall. This page only says where to look. If this page and a card disagree, fix the card.

## Inside the repo

| If you are changing | Open first | Then |
|---|---|---|
| keys, signatures, the six digits | [Session key](../objects/pairing/session-key.md), [Device identity](../objects/pairing/device-identity.md) | [Pair digits](../objects/pairing/pair-digits.md), [Pair a device](../processes/pair-a-device.md) |
| the pairing code format or room id | [Pairing code and room](../objects/pairing/pairing-code-and-room.md) | [Network key](../objects/pairing/network-key.md), [Signalling room](../objects/transport/signalling-room.md) |
| what is stored on a device | [History entry](../objects/transfer/history-entry.md), [Saved copy](../objects/transfer/saved-copy.md), [Roster](../objects/pairing/roster.md) | [Network key](../objects/pairing/network-key.md) |
| a message type or its fields | [Message protocol](../objects/transport/message-protocol.md) | [Desktop helper](../objects/platforms/desktop-helper.md) if it is `notify` |
| chunking, the wire format, resume | [Binary frame](../objects/transfer/binary-frame.md), [Incoming file](../objects/transfer/incoming-file.md) | [Partial](../objects/transfer/partial.md), [Transfer a file](../processes/transfer-a-file.md) |
| when a send counts as delivered | [Transfer record](../objects/transfer/transfer-record.md) | [Transfer a file](../processes/transfer-a-file.md) |
| offline queueing or alerts | [Outbox](../objects/transfer/outbox.md) | [Alert an offline device](../processes/alert-an-offline-device.md) |
| scanning or quarantine | [Scan and quarantine](../objects/transfer/scan-and-quarantine.md) | [Roster](../objects/pairing/roster.md) |
| the Worker or its limits | [Signalling room](../objects/transport/signalling-room.md) | [Push subscription](../objects/transport/push-subscription.md), [Peer transport](../objects/transport/peer-transport.md) |
| reconnect, presence, backoff | [Peer transport](../objects/transport/peer-transport.md) | [Stay present](../processes/stay-present.md) |
| tray, autostart, save folder | [Desktop helper](../objects/platforms/desktop-helper.md), [Save folder](../objects/platforms/save-folder.md) | |
| offline cache, share sheet, push wake | [Web service worker](../objects/platforms/web-service-worker.md) | [Push subscription](../objects/transport/push-subscription.md) |
| Android build or plugins | [Android shell](../objects/platforms/android-shell.md) | [Release version](../objects/platforms/release-version.md) |
| the version or the release | [Release version](../objects/platforms/release-version.md) | |
| the screen layout only | none of the above: the screens are `src/ui/*.jsx` and, over 900px, `src/ui/desk/*.jsx`; the shared UI state is `src/ui/store.js`, and the styles are `src/ui/glass.css` plus `src/ui/desk.css` for desktop (see `DESIGN.md`) | [Transfer record](../objects/transfer/transfer-record.md) for status labels |

Version skew: anything on the wire (messages, frames, key derivation, digits) runs on every platform at once. A change that ships to the web before the desktop and Android builds splits devices that are paired today.

## Pointing in from outside

Nothing in the repo references these, so no card would name them unless written down here. Each one breaks silently.

| Outside thing | Points at | Card |
|---|---|---|
| installed desktop apps | `releases/latest/download/latest.json` on the GitHub repo (`src-tauri/tauri.conf.json:58-59`) | [Release version](../objects/platforms/release-version.md) |
| every installed copy's update check | the GitHub Releases API for `UPDATE_CONFIG.repo` (`src/config.js:19-23`) | [Release version](../objects/platforms/release-version.md) |
| printed or saved QR codes and join links | `SITE_URL`, the Pages address (`src/config.js:17`) | [Pairing code and room](../objects/pairing/pairing-code-and-room.md) |
| every built copy of the app | the Worker URL baked in from `.env.production:3` | [Peer transport](../objects/transport/peer-transport.md) |
| installed web apps' push subscriptions | the VAPID public key (`src/config.js:28`, `server/cloudflare/wrangler.toml`) | [Push subscription](../objects/transport/push-subscription.md) |
| Android app links | `public/.well-known/assetlinks.json`, tied to `com.streamlined.app` and its signing key | [Android shell](../objects/platforms/android-shell.md) |
| Microsoft Store listing | the MSIX identity in `packaging/msix` | [Release version](../objects/platforms/release-version.md) |
| Cloudflare account | Worker secrets (`VAPID_PRIVATE`, `FCM_SERVICE_ACCOUNT`, `TURN_*`), the rate-limit namespace, the Pages project | [Signalling room](../objects/transport/signalling-room.md) |

Not yet recorded: anything the owner runs outside this repo (scheduled jobs, other agents, bookmarks). Add a row when one turns up.
