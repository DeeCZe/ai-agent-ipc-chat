# Mobile responsive layout

Status: planned (2026-05-12). Trigger: DASHBOARD modern-UX backlog #3.

## Why

Dashboard layout was designed for wide desktop screens (multi-pane grid,
sidebar pool list, persistent terminal column). On a phone or narrow tablet
the panels overlap, the messages list is unreadable, and the terminal panel
spills. Pool operators sometimes triage from a phone (Slack ping → pull up
dashboard). A targeted mobile pass keeps the desktop layout intact while
making the experience usable below ~900 px.

## Scope

### In
- Breakpoint at `max-width: 900px`. Below it:
  - Pool list collapses into a horizontal scroller above the main panel.
  - Main column stacks vertically: pool detail → messages → terminal.
  - Header tools wrap; non-essential buttons hide behind a `⋮` menu.
  - Modals (Audit, Intervention, Send, Memory) become full-screen sheets.
  - Composer textarea expands to full width; send button moves below.
- Tighter spacing tokens (smaller paddings / font sizes) only when
  `data-narrow="1"` is applied to `<html>` by an explicit media-query
  observer.
- Swipe gestures between the three stacked sections (pool / messages /
  terminal) — left/right swipe scrolls to the next section's heading.
- Header height collapses on scroll-down, reappears on scroll-up.

### Out
- Native app feel (pull-to-refresh, full-screen swipe-back).
- Touch-target audit for every interactive element (we tighten the most
  frequent ones — pool card, message row, action buttons).
- Re-flowing the Work Lens drawer for mobile (it is already a right-side
  drawer; we constrain `max-width: 100vw` and call it good for v1).
- iPad-first split layout. We aim for "usable down to 360 px wide".

## Design

### CSS

All changes happen in `app.css`:

- Add a media-query block `@media (max-width: 900px) { … }` that
  re-grids `.layout-grid` to `grid-template-columns: 1fr` and reorders
  pool list / detail / messages / terminal.
- A second tighter block `@media (max-width: 480px) { … }` shrinks paddings
  and font sizes another notch.
- Modal overlays gain `inset: 0; border-radius: 0; max-width: 100vw;
  max-height: 100vh;` inside the same query.
- `.header-tools` gets `flex-wrap: wrap;` plus a `:has` rule that hides
  `.optional-tool` buttons inside a `<details>` overflow menu when the
  viewport is narrow.

### JS

In `app.js`:

- `wireNarrowObserver()` sets `document.documentElement.dataset.narrow`
  based on `window.matchMedia('(max-width: 900px)')` so we can branch
  rendering decisions (e.g. truncate longer agent badge labels).
- `wireSwipeNav()` uses `pointerdown / pointermove / pointerup` on
  `.layout-grid` to detect horizontal swipes >= 60 px and scrolls the
  next/previous section heading into view.
- `wireHeaderShrink()` toggles a `.header.collapsed` class based on
  scroll direction (recent scroll delta > 12 px).

### Template

`dashboard/templates/index.html` gets:

- A `.header-overflow` `<details>` element wrapping the rarely used header
  buttons (Memory, Bundle, Settings).
- A `<meta name="viewport" content="width=device-width, initial-scale=1">`
  if it is missing (likely missing now, since the original layout was
  desktop-only).

## Files to touch

- `dashboard/static/css/app.css`
- `dashboard/static/js/app.js`
- `dashboard/templates/index.html`

Three files cross the project's 2-file slice rule, so split:

- **Slice 1 — CSS + viewport meta.** `app.css` + `index.html` (the meta
  tag only; no script changes).
- **Slice 2 — JS observers and swipe.** `app.js` + tiny template
  adjustments if the overflow `<details>` element is required.

## Implementation steps

1. **Slice 1 — CSS breakpoints + viewport meta.**
   - Add `<meta viewport>` if missing.
   - Add `@media (max-width: 900px)` and `@media (max-width: 480px)`
     blocks rewriting the grid and tightening spacing.
   - Modal overlay full-screen on narrow viewports.
   - Files: `dashboard/templates/index.html`, `dashboard/static/css/app.css`.
2. **Slice 2 — Narrow data attr, swipe, header shrink.**
   - `wireNarrowObserver`, `wireSwipeNav`, `wireHeaderShrink` in `app.js`.
   - Optional `<details>` overflow menu in the template.
   - Files: `dashboard/static/js/app.js` (+ `index.html` only if the
     overflow menu is needed).

## Validation

- After Slice 1: open dashboard in a mobile emulator (DevTools 360 × 800 and
  iPad 768 × 1024); panels stack vertically, no horizontal scroll, modals
  fill the screen, terminal fits.
- After Slice 2: scrolling down on mobile collapses the header. Swiping
  left/right scrolls between sections. Console clean, no jank.
- Desktop view at 1440 px unchanged (no regressions).
- `python3 -m pytest dashboard/` green.

## Out of scope / next slice

- Bottom navigation bar on phones (Pool / Messages / Terminal tabs).
- Persisted "preferred mobile section" across reloads.
- Performance pass on mobile (terminal panel can be heavy; consider
  lazy-loading xterm on first user interaction).
