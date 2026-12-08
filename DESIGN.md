---
name: Streamlined
description: Fast, private, end-to-end-encrypted file transfer between your own devices, drawn as a railway departure board.
colors:
  signal: "#d42a20"
  signal-deep: "#a91f17"
  ground: "#eef0ef"
  panel: "#ffffff"
  panel-2: "#f5f6f5"
  ink: "#141a20"
  muted: "#4d5762"
  rule: "#d3d8dc"
  rule-strong: "#aeb7bf"
  board: "#16202b"
  board-2: "#1e2a37"
  board-ink: "#eef3f7"
  board-muted: "#a3b2c1"
  board-rule: "#2c3a48"
  yellow: "#f4c20d"
  yellow-ink: "#1b1600"
  good: "#17804a"
  warn: "#9a5b00"
  danger: "#b3261e"
  board-good: "#74d6a0"
  board-warn: "#ffb547"
  board-danger: "#ff8d82"
  signal-dark: "#c4261d"
  signal-deep-dark: "#a01e16"
  ground-dark: "#0f1a26"
  panel-dark: "#15222f"
  panel-2-dark: "#1b2a39"
  ink-dark: "#e9eef2"
  muted-dark: "#9eabb7"
  rule-dark: "#26364a"
  rule-strong-dark: "#415468"
  board-dark: "#1a2737"
  board-2-dark: "#233244"
  board-rule-dark: "#2e3e51"
  good-dark: "#5cc98b"
  warn-dark: "#f0a23a"
  danger-dark: "#ff7b70"
typography:
  display:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "clamp(32px, 4.2vw, 46px)"
    fontWeight: 600
    lineHeight: 1.08
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  wordmark:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "19px"
    fontWeight: 700
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 600
  body:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  body-lede:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 600
  meta:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  board-time:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 500
    fontFeature: "tnum"
  code-entry:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    letterSpacing: "0.14em"
    fontFeature: "tnum"
  code-display:
    fontFamily: "Fira Sans, Segoe UI, sans-serif"
    fontSize: "40px"
    fontWeight: 600
    letterSpacing: "0.18em"
    fontFeature: "tnum"
rounded:
  key: "2px"
  sign: "3px"
  dialog: "4px"
spacing:
  gap: "8px"
  row: "14px"
  panel: "20px"
  section: "30px"
components:
  button-primary:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.panel}"
    rounded: "{rounded.sign}"
    padding: "9px 15px"
    typography: "{typography.body}"
  button-primary-hover:
    backgroundColor: "{colors.signal-deep}"
    textColor: "{colors.panel}"
  button-secondary:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sign}"
    padding: "9px 15px"
  button-secondary-hover:
    backgroundColor: "{colors.panel-2}"
  button-ghost:
    textColor: "{colors.ink}"
    rounded: "{rounded.sign}"
    padding: "9px 15px"
  button-board-primary:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.yellow-ink}"
    rounded: "{rounded.sign}"
    padding: "9px 15px"
  pick:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sign}"
    padding: "7px 12px 7px 10px"
    height: "40px"
  pick-selected:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.yellow-ink}"
  flap:
    backgroundColor: "{colors.board-2}"
    textColor: "{colors.board-ink}"
    rounded: "{rounded.key}"
    padding: "2px 8px"
    typography: "{typography.label}"
  flap-live:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.yellow-ink}"
  flap-done:
    backgroundColor: "{colors.board-2}"
    textColor: "{colors.board-good}"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.sign}"
    padding: "20px"
  board:
    backgroundColor: "{colors.board}"
    textColor: "{colors.board-ink}"
    rounded: "{rounded.sign}"
    padding: "18px 20px 20px"
  input-code:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sign}"
    padding: "12px 14px"
    typography: "{typography.code-entry}"
  band:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.panel}"
    padding: "12px 28px"
---

# Design System: Streamlined

## Overview

**Creative North Star: "The Private Line"**

Your devices are stations on one private line; a file is a departure from one and an arrival at another. The system borrows its type, palette, density and one moving part from a railway departure board and leaves every control standard. A signal-red band carries the wordmark and the network line across the full width, the ground is a cool platform white, and transfers are listed on a night-navy board with a 24-hour clock, a Route column and a status cell that flips like a split-flap display.

Density is operational, not decorative: short rows, tabular figures, plain 1px rules, square signage panels. Nothing is dressed up to look secure. Privacy is stated in words where it matters (the Security & privacy facts, the verification code beside each device) and never as a padlock or shield. Content scanning stays out of sight; the only place it surfaces on the board is the "not scanned" note in a finished row's subline.

The dark theme is the same railway at night: the ground drops to a deep navy (#0f1a26) and the board lifts to a slightly lighter navy (#1a2737) so it still reads as the lit object on the platform.

**Key Characteristics:**
- One full-width signal-red band holding the wordmark, the station line ("You are here" on this device) and the link status.
- A navy transfer board in both themes, columns Time | File | Route | Status, size and from/to folded into the file subline.
- Departure yellow reserved for what is live, selected or focused on the board.
- Fira Sans only, four weights, tabular figures for every time, size, rate and code.
- Square corners (2-4px), 1px rules, no soft shadow on anything that sits in the page.
- One orchestrated load sequence, one signature move (the status flap), otherwise still.

## Colors

A transit palette: one signal red, one departure yellow, a cool grey platform and a night-navy board, with green, amber and red kept strictly for state.

### Primary
- **Signal Red** (`signal`): the band, the network line and station connectors, the primary action button, the active rail icon, checked switches and range thumbs, the drop target's hover border, the vertical line threading the Devices list, and the logo ground. Pressed and hover state uses **Deep Signal** (`signal-deep`). The dark theme uses a slightly darker red (`signal-dark`) so the band does not glare on navy.

### Secondary
- **Departure Yellow** (`yellow`) with **Yellow Ink** (`yellow-ink`) for text on it: the live row's status flap, its progress bar, the live row's clock, the selected send target in the station picker, the board's own primary button, focus rings inside the board, and text selection.

### Neutral
- **Platform White** (`ground`): the page ground in light theme. **Night Platform** (`ground-dark`) in dark theme.
- **Panel** (`panel`) and **Panel Tint** (`panel-2`): signage panels, the rail, inputs, hover fills.
- **Ink** (`ink`) and **Muted Ink** (`muted`): text and secondary text. Muted carries labels, sublines and descriptions.
- **Rule** (`rule`) and **Strong Rule** (`rule-strong`): 1px dividers, control borders, the dashed drop target.
- **Night Board** (`board`, `board-2`, `board-ink`, `board-muted`, `board-rule`): the transfer board and the floating download box. The board re-scopes the ink, muted, rule, panel and state variables so any component placed on it picks up the night palette and a yellow focus ring.

### State
- **Good / Warn / Danger** (`good`, `warn`, `danger`; brighter `board-*` versions on the navy board): Delivered/Arrived, queued, failed/blocked, the incident log, the scan-off warning bar. Nothing else.

### Named Rules
**The One Line Rule.** Signal red marks the line and what travels on it: the band, station connectors, the primary action and active or checked states. It is never a fill for content panels.

**The Departure Yellow Rule.** Yellow means "this, now": a live row, the selected destination, focus on the board, selected text. A row that has finished loses it; its clock dims to muted.

**The Night Board Rule.** The transfer board is navy in both themes. In dark mode the ground goes darker than the board, never lighter, so the board stays the lit object.

## Typography

**Display Font:** Fira Sans (with Segoe UI, sans-serif)
**Body Font:** Fira Sans
**Label/Mono Font:** Fira Sans with tabular figures; there is no monospace.

**Character:** A humanist wayfinding sans in the Meta lineage, self-hosted through @fontsource at 400/500/600/700 because the Tauri and Capacitor shells run offline. It reads like station signage at board density and stays warm at display size.

### Hierarchy
- **Display** (600, clamp(32px, 4.2vw, 46px), 1.08, -0.02em): the unpaired pairing platform headline only.
- **Headline** (600, 28px, 1.15, -0.01em): pane titles (Devices, Transfers, Settings).
- **Wordmark** (700, 19px, -0.01em): "Streamlined" in the band.
- **Title** (600, 17-18px): panel headings, the board heading, section titles, station names on the route map.
- **Body** (400, 15px, 1.45): everything else. Lede text steps up to 17px/1.55, max 60ch; descriptions cap at 62-72ch.
- **Label** (600, 14px): form labels, the "To" label, flap text, board sub-heads. Board column heads drop to 13px/500.
- **Meta** (400, 13px): file sublines (size and from/to), rates, percentages, dates.
- **Code** (600, 18px entry / 40px display, 0.14em / 0.18em tracking, uppercase, tabular): pairing codes.

### Named Rules
**The Tabular Clock Rule.** Every time, size, percentage, rate, count, verification string and code uses tabular figures. Board time is 24-hour (hourCycle h23).

**The One Family Rule.** Fira Sans carries everything, including codes and keyboard keys. Weight and tracking make the distinctions, never a second face.

## Layout

Desktop is a red band over a two-column shell: a 220px side rail (Overview, Devices, Transfers, Clipboard, then a ruled gap before Settings and Security & privacy) and a stage capped at 1280px with clamp(18px, 3vw, 32px) padding. Paired Overview splits into Send (minmax(300px, 380px)) and the Board (the rest) with a 20px gap; below 980px they stack. Unpaired Overview replaces both with the pairing platform (max 760px): this station, a dashed track to an empty next station, and two actions.

The board grid is four columns: Time 52px, File flexible, Route 84px, Status 150px, with 16px column gaps and 12px row padding. Live and finished rows share it; finished rows sit under a "Last 24 hours" sub-head.

At 760px and below the rail becomes a bottom tab bar (icons over 12px labels, long labels hidden), the band hides station names but keeps the dots and "You are here", the link pill shrinks to its dot (the label stays for screen readers), board column heads disappear and each row becomes two lines: time on the left spanning both, file on top, route and status beneath. Toasts and download boxes lift above the tab bar. Safe-area insets are honored top and bottom.

Spacing rhythm is small and repeated: 8px between controls, 14px between rows and stacked parts, 20px panel padding, 30px before a section title.

## Elevation & Depth

Flat by construction. Panels sit on the ground with a 1px rule; depth comes from tone (the navy board against the platform, the red band above everything). Shadows appear only on layers that float over the page and must separate from whatever is beneath them.

### Shadow Vocabulary
- **Dialog** (`box-shadow: 0 18px 50px rgba(0,0,0,.28)`): modals, over a rgba(10,14,18,.58) scrim.
- **Toast** (`box-shadow: 0 10px 30px rgba(0,0,0,.18)`): toasts at the bottom centre.
- **Download box** (`box-shadow: 0 10px 30px rgba(0,0,0,.25)`): the floating receive box on tabs other than Overview.

### Named Rules
**The Signage Rule.** Anything that lives in the page (panels, the board, rows, the picker) has no shadow. Only modals, toasts and the download box float, and only they cast one.

## Shapes

Square-cornered signage. Panels, buttons, inputs, the board and the drop target use 3px; flaps, keyboard keys, file-type tiles and the "You are here" tag use 2px; the dialog and the logo tile use 4px. The only round things are stations: the stops on the band line, the picker dots, the route-map dots and the Devices station rings. A station's state is its outline: filled white (online), hollow ring (offline), ring around a red core (this device), dashed (not yet linked). Lines are solid 2-3px bars; a dashed or striped track means "not yet linked" and nothing else.

## Components

### Buttons
Standard, square and quiet; the world does not restyle controls.
- **Shape:** gently squared (3px).
- **Primary:** signal red with white text, 9px 15px, 15px/500. Hover deepens to Deep Signal. One primary per context (Choose files, Create a code).
- **Secondary:** panel fill, strong-rule border, ink text; hover tints to Panel Tint and darkens the border.
- **Ghost:** transparent until hover. **Danger:** red text with a red-tinted border.
- **On the board:** the primary turns departure yellow with yellow ink.
- **Sizes:** sm (6px 10px, 14px), lg (13px 22px, 16px). Disabled is 45% opacity. Transitions are 150ms colour only; no lift.

### Station Picker
The send target is a radiogroup of the linked devices laid out as stops on a short line: each option a 40px-tall square tag with a hollow stop dot, joined to the next by a 2px rule. The selected destination fills departure yellow, its dot turns solid yellow ink. Hover darkens the border to ink.

### Inputs / Fields
- **Style:** panel fill, 1px strong-rule border, 3px corners, 12px 14px padding.
- **Pairing code entry:** 18px/600, 0.14em tracking, uppercase, tabular. Plain inputs drop to 16px/400.
- **Focus:** a 2px outline in the surface's focus colour with 2px offset (ink on the page, white in the band, yellow on the board).
- **Switches:** square 46x26 track with a 2px-corner thumb, red when on.

### Cards / Containers
- **Corner Style:** 3px.
- **Background:** Panel on the ground; Night Board for the transfer board.
- **Shadow Strategy:** none (see The Signage Rule).
- **Border:** 1px rule on panels; the board has none, its tone is the edge.
- **Internal Padding:** 20px (board 18px 20px 20px; 14px 12px 16px on phones).

### Navigation
The side rail lists sections as 15px/500 muted labels with 20px line icons; hover tints the row, the active row takes the ground tone, 600 weight and a signal-red icon. A red 8px dot on a tab flags unseen incidents. On phones the rail becomes a fixed bottom tab bar with stacked icon and 12px label.

### The Band and Network Line (signature)
The full-width signal-red band holds the logo tile (two stations on one line, white on red), the wordmark, the station line and the link pill. Stations are 14px white dots joined by 3px white connectors that stretch to fill the width; this device is a red-cored ring with a white "You are here" tag; offline devices are hollow rings; the add-device slot is a dashed ring on a short striped stub.

### The Board (signature)
Navy panel headed "Departures and arrivals". Each row: a 24-hour clock (yellow while live, muted once finished), file name over a 13px subline of direction, device and size, a Route cell reading Direct, Relay or This browser (blank until the connection reports a path), and a status flap. Live rows carry a 3px yellow progress bar along the bottom. Finished rows show Delivered or Arrived in board green and keep their route.

### Split-Flap Status (signature motion)
When a row's status changes, only the status flap animates: a 340ms rotateX from -88deg on a top hinge with the system ease-out (cubic-bezier(.16, 1, .3, 1)). Under reduced motion the change is instant.

### Load Sequence
One orchestrated entrance, gated to the first paint and to `prefers-reduced-motion: no-preference`: band stations rise in a 70ms stagger from 120ms, Send/headline at 180ms, the Board/actions at 280ms, the pairing track draws left to right from 320ms, the empty next station arrives at 700ms. After that the page is still, except the reconnecting pill's pulsing dot. A theme switch suppresses all transitions for one frame so nothing is caught mid-fade.

## Do's and Don'ts

### Do:
- **Do** keep signal red on the line and on actions that move things; keep departure yellow on live rows, the selected destination and focus on the board.
- **Do** use tabular figures and a 24-hour clock for every time, size, rate and code.
- **Do** draw devices as stations on a line: dots and connectors, this device marked "You are here".
- **Do** leave the Route cell blank until the connection reports Direct or Relay.
- **Do** fold size and from/to into the file subline; the board keeps four columns (Time, File, Route, Status).
- **Do** use a dashed or striped track only to mean "not yet linked".
- **Do** let only the status cell move when a row changes, and make it instant under reduced motion.

### Don't:
- **Don't** decorate with padlocks, shields, algorithm badges or other security costume; say what is true in words.
- **Don't** build stat tiles, a card dashboard or a "workspace"; activity lives on the board.
- **Don't** put yellow on finished rows or use it as a general accent.
- **Don't** put a placeholder word ("Unknown", "-") in the Route cell.
- **Don't** give in-page panels a soft shadow or rounded corners beyond 4px.
- **Don't** mention content scanning on the send path; the only board mention is "not scanned" on an unscanned row.
- **Don't** add hover lift, fade-up on scroll, or any decorative motion beyond the load sequence and the flap.
- **Don't** introduce a second typeface or a system face as the primary; Segoe UI is only the offline fallback.
