---
name: Streamlined
description: Fast, private, end-to-end-encrypted file transfer between your own devices, drawn as a frosted-glass dashboard over a blurred colour field.
colors:
  bg: "#070b16"
  glass: "rgba(20, 27, 46, 0.5)"
  glass-strong: "rgba(18, 24, 41, 0.86)"
  ink: "#eef2fb"
  muted: "#9aa6bf"
  accent: "#4f86ff"
  good: "#3ecf8e"
  warn: "#f5b03d"
  danger: "#ff6b6b"
  sent: "#5b8dff"
  received: "#cc7a14"
  brand: "#d42a20"
  desk-bg: "#10171f"
  desk-surface: "#18212b"
  desk-side: "#141c25"
  desk-stroke: "#26313d"
  desk-accent: "#d63a2f"
  desk-accent-ink: "#f0675d"
  desk-bg-light: "#eef1f5"
  desk-accent-light: "#c9291f"
  bg-light: "#e6ebf4"
  glass-light: "rgba(255, 255, 255, 0.58)"
  ink-light: "#0f172a"
  muted-light: "#4f5d77"
  accent-light: "#2f63e0"
  sent-light: "#2f63e0"
  received-light: "#c26a06"
typography:
  family: "Fira Sans (bundled, 400/500/600/700)"
  pane-title: "30px / 600 / -0.02em"
  hero: "clamp(34px, 4.4vw, 54px) / 600 / -0.03em"
  big-number: "42px / 600 / -0.03em, tabular"
  tile-title: "15px / 600"
  body: "15px / 400 / 1.45"
  small: "12-13px / 400-500"
rounded:
  tile: "28px (24px under 900px); desktop cards 12px"
  control: "999px on mobile; 8px on desktop"
  inner: "14-22px (fields, drop zone, rows, pair code)"
spacing:
  page: "20px (12px under 900px)"
  grid-gap: "16px"
  tile-padding: "22px (18px under 900px)"
---

# Design System: Streamlined

## Overview

Streamlined looks like a glass control dashboard. Frosted panels float over a slow field of blurred colour, as on a phone lock screen. The reference is the dark glassmorphic CRM dashboard the owner chose (December 2026): a left icon rail, a top bar with a search pill, and a grid of rounded tiles, some of them coloured.

Since December 2026 the desktop (wider than 900px) has its own look, described under **Desktop** below: a solid charcoal-navy workspace with a labelled sidebar and red primary actions, after the owner's desktop concept. Phones and narrow windows keep the glass dashboard unchanged.

The UI is React (`src/ui/`) over the unchanged app logic in `src/app.js`. Logic mutates `state` and calls `emit()`, and React reads it back through `useApp()` in `src/ui/store.js`. Nothing in `src/ui/` talks to the network or to crypto directly.

## Colors

Every colour is a CSS variable in `src/ui/glass.css`. `:root` is dark, and `[data-theme="light"]` overrides the same names. Components never hard-code a colour, except white on the accent and on the green tile.

- **Accent** (blue) marks the one active thing: the selected tab, the chosen send target, an On toggle, the primary button.
- **Green tile**: the synced clipboard is the only tile with a solid colour, so it reads as "the shared thing".
- **Brand red** appears only in the logo.
- **State**: good, warn and danger are for status chips and bars only, never for decoration.
- **Charts**: sent is blue and received is amber, in both themes. Both pairs pass the dataviz palette validator (lightness band, chroma, CVD and normal-vision separation, contrast) against their theme's surface.

## Backdrop

Four blurred circles in `.backdrop` (blue, teal, orange and a little brand red), fixed behind everything. CSS only, no image. Light theme uses pastel versions of the same four.

## Typography

Fira Sans everywhere, bundled through `@fontsource` because the native shells run offline. Numbers are tabular across the whole app. Big numbers (devices online, bytes moved, stat cards) are the loudest type on a tile. There is no second display face.

## Layout

- **Over 900px**: see **Desktop** below.
- **900px and down**: the glass tiles use a 12-column grid. The rail is replaced by a floating glass dock with labelled tabs at the bottom. The search pill drops to its own row, and Link a device shrinks to its icon.
- **640px and down**: every tile is full width.

## Components

- **Tile**: glass, 28px radius, a 1px hairline stroke, an inset top highlight, a soft drop shadow, and backdrop blur of 28px.
- **Buttons**: pill shaped. Primary is the accent with a coloured glow. Ghost is transparent. Danger is red text.
- **Toggle**: a pill that says On or Off, with a white knob. It is a `role="switch"` button.
- **Segmented pills**: the send target picker (a radiogroup with arrow keys) and the Create/Enter switch in the link modal.
- **Rows**: transfers and history. File-type badge, name and detail, route, time, status chip, actions. In-flight rows carry a thin progress bar.
- **Pair code**: six digits in two groups of three, large, on a sunken panel. The device card gets a warn-coloured border while the code is waiting to be compared.
- **Modals**: a stronger glass, with focus trapped, Escape to dismiss and focus restored on close. A field marked `data-autofocus` gets focus first.
- **Toasts** sit bottom right, and download boxes bottom left. Both use the strong glass.

## Motion

- One orchestrated load: the rail, top bar, pane title and tiles rise 14px out of a 6px blur, staggered 55ms apart, using Motion for React (`motion/react`).
- After the first mount, the app is marked booted. Switching tabs is instant, with no re-staggering.
- Modals fade and scale from 0.97. Toasts slide in.
- Progress bars and the toggle knob use short CSS transitions.
- `MotionConfig reducedMotion="user"` and a `prefers-reduced-motion` CSS block turn all of it off.

## Desktop

Over 900px, `App` renders `DeskShell` (`src/ui/desk/`) instead of the glass tree. The switch is `useDesktop()` in `src/ui/store.js`, a `matchMedia("(min-width: 901px)")` subscription. Every desktop style lives in `src/ui/desk.css` in two parts. The palette and the solid-surface restyle are keyed to `<html data-ui="desk">` through `:where()`, so they add no specificity. `app.js` sets that attribute on any computer at any width, and on any window wider than 900px; phones and narrow tablets never get it. The sidebar layout (`.dk-*`) sits inside `@media (min-width: 901px)`. Modals, toasts and download boxes are shared and restyled there.

- **Reference**: the owner's four desktop concept images (Overview, Devices, Transfers, Clipboard). The surfaces are solid, with no blur and no backdrop.
- **Tokens**: `desk.css` overrides the same variable names as `glass.css`. Dark is the `:root` block and light is `[data-theme="light"]`. The light block must set every variable the dark one sets, because both sit in the same media query.
- **Accent**: red marks the primary action, the active nav item, the chosen send target and an On toggle. Blue stays only on the chart's sent series.
- **Shell**: a 64px header (logo, wordmark, network pill, theme button), a 232px sidebar (Workspace: Overview, Devices, Transfers, Clipboard; then Settings, Security & privacy; This device pinned at the bottom), and the main column, which scrolls on its own, with a max width of 1320px.
- **Overview**: Send files (target picker, drop zone with Ctrl+V and Ctrl+O hints, Choose files, Send folder) beside Linked devices. Dropping files on an online device row, or its Send to button, sends straight to that device. This is Quick Send (`sendFilesTo` in `app.js`). Recent activity covers the last 24 hours.
- **Devices**: a network map (this device on the left, linked devices on the right, a line per online device with Direct or Relay on the selected one) over a details card (Connection, Verification, Receiving from it, then Device settings: accept files automatically, share clipboard, save to its own folder in the Windows app; then Forget device).
- **Transfers**: active transfers with speed, time left after 3% and resumed-from, then searchable history grouped by day, then the stats.
- **Clipboard**: the editor, the sync chip, links found in the text, Clear and Copy text, Sync destinations with a sharing switch per device, and Clipboard history, which is off until switched on.
- **Send target**: the device picked in "To" is remembered across restarts (`settings.lastTarget`), and falls back to the first available device when it is gone.
- **Quick send** (Windows tray): opens the same window at 420×640 in the corner above the tray, which shows the compact layout on Overview in the desktop palette (solid surfaces, 12px tiles, no glows). Show Streamlined puts it back to 1200×760.
- **Focus**: buttons, tabs and switches use the outline in `--accent-ink`; text fields get a 2px accent ring.
- **Scrollbars**: thin and in the stroke colour, so WebView2's default grey bar doesn't show.
- **Narrow desktop**: under 1180px the two-column cards stack. Under 1080px the sidebar becomes a 72px icon rail.
- **Motion**: the nav indicator slides (layoutId, 180ms), map lines draw in (220ms), live bars carry a travelling glint, and a just-finished history row's chip pops once. All of it is off under reduced motion.

## Do's and Don'ts

Do:
- Keep one accent "active" signal per control group (blue on mobile, red on desktop).
- Put new numbers in a tile's big-number slot, not in body text.
- Add new settings as `Switch` or `Range` rows in Settings, backed by `setSetting`.

Don't:
- Use Inter, Roboto, Arial or a system font as the main face.
- Add a fade-up to anything but the load sequence.
- Use hover lift on cards. Hover changes colour only.
- Use bounce easing, count-up numbers or typing text.
- Put a status colour on a chart series.
