# Streamlined signaling — Cloudflare Worker

Production signaling server (WebRTC SDP/ICE relay only — never file content). Same protocol as the
local Node dev server (`server/signaling.js`); the web client (`src/transport.js`) works with either.

## Verify locally (no account needed)

```bash
npx wrangler dev --config server/cloudflare/wrangler.toml --port 8788
# clients connect to:  ws://localhost:8788/?room=<id>
```

## Deploy (needs your Cloudflare account — this is the step that needs you)

```bash
npx wrangler login            # opens a browser; authorize once
npx wrangler deploy --config server/cloudflare/wrangler.toml
```

Wrangler prints a URL like `https://streamlined-signaling.<your-subdomain>.workers.dev`.
Your WebSocket endpoint is the same host with `wss://`:

```
wss://streamlined-signaling.<your-subdomain>.workers.dev
```

## Point the app at it

Build (or run) the web app with the env var set:

```bash
VITE_SIGNALING_URL=wss://streamlined-signaling.<your-subdomain>.workers.dev npm run build
```

`src/config.js` reads `VITE_SIGNALING_URL`; the app appends `?room=<hashed-code>` automatically.

## Notes

- **Free plan:** the DO class is declared `new_sqlite_classes`, which is eligible for the Workers
  free plan. Check current free-tier request/duration limits for your expected volume.
- **Rooms** are keyed by `idFromName(room)`, where `room` is the first 16 hex characters of the hashed
  pairing code; anything else gets `400`. The server never sees file bytes. It isn't sent the code
  either, but the code is short enough to work out from the hash, so nothing relies on the server not
  knowing it.
- **Cap:** 6 members per room, matching the device limit. Messages over 64 KB are dropped.
- **Keep-alive:** a client's text `ping` is answered `pong` without waking the Durable Object.
- **Takeover:** a `join` with `takeover: true` closes any older socket for the same device id with code
  `4001`, so a phone that reconnects never competes with its own dead socket.
- **Push:** only the browser vendors' push hosts are accepted (`isPushEndpoint()`), one registration
  per device and at most 12 per room and kind.
- **Rate limit:** the `RATE_LIMITER` binding in `wrangler.toml` (Workers Rate Limiting API) gives each
  client IP 30 room requests per minute — WebSocket joins plus `/subscribe`, `/fcm-register` and
  `/last-notify`, counted across all rooms — and a separate 30/min for `/turn`. Over budget gets
  `429`; the app's reconnect backoff retries on its own. Counts are per Cloudflare location, and
  `rateLimitKey()` in `worker.js` decides what is counted.
