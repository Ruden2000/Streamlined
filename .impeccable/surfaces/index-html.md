---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["src/styles.css","src/app.js"]
---

# Surface: Streamlined app (index.html, all screens and modals)

Mode: Operate. Build path: code-led (an Operate surface, and no image generation).
Scope:
- **In:** every app screen and modal, plus a new logo and icon set (`public/logo.png`, `assets/icon.png`, `public/pwa-*.png`).
- **Out:** the legal pages.
Job:
- **Desktop:** everyday send and receive.
- **iPhone PWA:** receive, and send from the share sheet.
- **First run:** pair the second device.
The screen changes by state: unpaired, it is all pairing; paired, it is send and receive.
Structure (taken from the user's concept, its look dropped):
- **Sections:** Overview, Devices, Transfers, Synced clipboard, Settings, and Security & privacy (the scan log moves here).
- **Navigation:** a side rail on desktop and a bottom tab bar on phones.
Anti-goals:
- a cloud-storage dashboard (no stat tiles, no "workspace");
- a hacker or crypto costume (no padlock or shield decoration, no algorithm badges);
- a toy.
Scanning stays low-key, off the send path.

## Direction contract

THESIS: Your devices are stations on one private line, and a file is a departure from one and an arrival at another. It refuses the category's card dashboard with a drop zone and stat tiles.

OWN-WORLD:
- **Palette:**
  - signal red (`#e2231a` family) owns the header band and the network line;
  - the ground is platform white, with a night-board navy for the dark theme;
  - departure yellow is used only for the live or arriving row and selection;
  - state colours carry meaning only.
- **Type:** a humanist wayfinding sans in the Frutiger lineage, self-hosted, with tabular figures for times, sizes and codes. It must not be a system face or from Impeccable's default list.
- **Shapes:** square-cornered signage panels with no soft shadows. Device names appear as station labels, each with a dot on the line.

STORY:
- The user sees their linked devices as a line, with this one marked "you are here".
- They trust that files go device to device, and the route column states direct or relay.
- They pick a station, drop, paste or share, and watch the file depart and arrive.

FIRST VIEWPORT:
- **Top:** a red band with the wordmark and the network line spanning the width.
- **Unpaired:** the main area is the pairing platform: this device as a station, a dashed track to an empty second station, and two actions, Create a code (primary) and Enter a code. The code and QR stay in the link dialog those actions open.
- **Paired, desktop:** the left column is Send (a station picker above the drop target; Choose files is the primary action), and the right column is the Board (Arrivals/Departures rows: time, file, size, from → to, route, status).
- **Paired, phone:** Send sits on top, the board becomes stacked two-line rows, and the tab bar sits at the bottom.

FORM: Railway departure board, #3 on the grounded list (degraded roll). seed:57a702760d22defa

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Signature move: when a row's status changes, only that cell flips, split-flap style. Under `prefers-reduced-motion` the change is instant. There is one orchestrated load sequence and no other decorative motion.

Resolved during the build:
- typeface: Fira Sans (Spiekermann/Meta lineage), self-hosted via @fontsource, weights 400/500/600/700;
- logo mark: two stations on one line, white on signal red, drawn in code by scripts/gen-pwa-icons.mjs;
- route column when the route is unknown: left blank until getStats() reports a path (no placeholder word).

Unresolved:
- none.
