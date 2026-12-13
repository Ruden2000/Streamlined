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
  tile: "28px (24px under 900px)"
  control: "999px (every button, chip, pill and toggle)"
  inner: "14-22px (fields, drop zone, rows, pair code)"
spacing:
  page: "20px (12px under 900px)"
  grid-gap: "16px"
  tile-padding: "22px (18px under 900px)"
---

# Design System: Streamlined

## Overview

Streamlined looks like a glass control dashboard. Frosted panels float over a slow field of blurred colour, as on a phone lock screen. The reference is the dark glassmorphic CRM dashboard the owner chose (December 2026): a left icon rail, a top bar with a search pill, and a grid of rounded tiles, some of them coloured.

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

- **Desktop (over 900px)**: an 84px glass rail on the left (logo, six section icons with count badges, a send FAB), then the main column: the top bar, then the active pane.
- **Panes** use a 12-column grid. Overview places Send (7 columns, 2 rows), Now moving (5), Live devices (5), Moved today (6), Synced clipboard (6), four On/Off tiles (3 each), then the 24-hour board (12).
- **1200px and down**: 3- and 4-column tiles become 6, and 5, 7 and 8 become 12.
- **900px and down**: the rail is replaced by a floating glass dock with labelled tabs at the bottom. The search pill drops to its own row, and Link a device shrinks to its icon.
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

## Do's and Don'ts

Do:
- Keep one accent-blue "active" signal per control group.
- Put new numbers in a tile's big-number slot, not in body text.
- Add new settings as `Switch` or `Range` rows in Settings, backed by `setSetting`.

Don't:
- Use Inter, Roboto, Arial or a system font as the main face.
- Add a fade-up to anything but the load sequence.
- Use hover lift on cards. Hover changes colour only.
- Use bounce easing, count-up numbers or typing text.
- Put a status colour on a chart series.
