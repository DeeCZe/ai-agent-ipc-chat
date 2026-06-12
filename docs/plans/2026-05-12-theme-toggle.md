# Theme toggle (dark / light) with per-pool accent picker

Status: planned (2026-05-12). Trigger: DASHBOARD modern-UX backlog #2.

## Why

Dashboard ships dark-only today. Many operators work in bright rooms or
prefer light surfaces for reading long message threads. A simple toggle plus
persistence is a low-risk, high-visibility win that complements the new
identity cards and Cmd-K palette.

## Scope

### In
- Light theme variant of the existing dark palette: background, panels,
  borders, text colors, accent contrast.
- A header toggle button (`☼ / ☾`) that flips themes instantly with a CSS
  transition.
- Theme persisted in `localStorage.dashboard_theme` (`dark` | `light`).
- Applied early in init so there is no flash of opposite theme on reload.
- Cmd-K action `Toggle theme` (uses the same fn).

### Out
- Custom user-chosen accent palette per user. The existing per-pool accent
  is already deterministic and stays in scope.
- High-contrast / accessibility audit pass (separate slice if needed).
- System-preference auto-detect (`prefers-color-scheme`). v1 is manual
  toggle only; default = dark.
- Per-component theme overrides (terminal stays its xterm-default color
  scheme; flipping the surrounding chrome is enough).

## Design

### CSS

The dashboard already uses CSS custom properties for many surfaces (verified
indirectly via the agent-stale-dot palette in `app.css`). The cleanest path
is to move all theme-able tokens to `:root { … }` (dark defaults) and add
`:root[data-theme="light"] { … }` overrides.

Token list (initial draft, expanded during implementation):
- `--bg`, `--bg-panel`, `--bg-elev`, `--bg-overlay`
- `--text`, `--text-muted`, `--text-strong`
- `--border`, `--border-strong`
- `--accent`, `--accent-soft`, `--danger`, `--success`, `--warning`
- `--shadow`

Light values use higher background luminance, darker text, slightly
desaturated accents. Keep contrast ratios ≥ 4.5 for body text.

### Toggle

`toggleTheme()` flips `document.documentElement.dataset.theme` between
`dark` and `light`, persists, updates the header button glyph (`☼` for
light → switch to dark, `☾` for dark → switch to light).

Init runs before SSE wiring so the theme is applied before the first
paint of dynamic content.

### Transitions

`html { transition: background-color 180ms ease, color 180ms ease; }`
plus the same on the panel/border tokens. Fast enough to feel instant,
slow enough to not look like a flash.

## Files to touch

- `dashboard/static/css/app.css` — move tokens to `:root`, add
  `[data-theme="light"]` overrides, transitions.
- `dashboard/static/js/app.js` — `toggleTheme`, init reading
  `localStorage.dashboard_theme`, Cmd-K action entry.
- `dashboard/templates/index.html` — header button (single
  `<button id="theme-btn">☾</button>` or similar) inline in the header
  toolbar.

Three files this slice. Acceptable per project pattern (template + JS + CSS
for a cross-cutting visual feature). If this exceeds the "max 2 files"
rule, split into two slices:

- Slice 1: CSS tokens + JS toggle + Cmd-K entry (existing toggle button
  fallback to keyboard shortcut). Files: `app.css`, `app.js`.
- Slice 2: header button in template. Files: `index.html`.

Default: do Slice 1 first so the feature works via Cmd-K, then add the
button.

## Implementation steps

1. **Slice 1 — CSS tokens + JS toggle.** Move surface/text/border/accent
   tokens to `:root`. Add `[data-theme="light"]` overrides. Add
   `toggleTheme` + init in `app.js`. Wire Cmd-K action entry `Toggle theme`.
   Files: `app.css`, `app.js`.
2. **Slice 2 — header button.** Add `<button id="theme-btn">` to the
   header toolbar in `index.html`. Wire onclick to `toggleTheme`. File:
   `index.html`.

Each slice 1 commit, push, DONE with hash.

## Validation

- After Slice 1: open palette (Ctrl+K), `Toggle theme` switches the page.
  Reload preserves the choice.
- After Slice 2: header button toggles. Both routes use the same fn.
- Both themes look readable: contrast on message rows, badge colors not
  washed out, terminal panel still legible.
- Pytest stays green.

## Out of scope / next slice

- `prefers-color-scheme` auto-pick on first visit.
- Token rename / cleanup (the existing code uses some hard-coded hex
  values; we replace tokens that block readability, not every literal).
- Light-theme tweaks for the xterm terminal palette (stays as-is unless
  it becomes unreadable).
