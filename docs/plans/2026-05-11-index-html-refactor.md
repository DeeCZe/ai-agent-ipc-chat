# Dashboard index.html refactor — split inline CSS/JS to static files

Status: planned (2026-05-11). Trigger: DASHBOARD complaint that
`dashboard/templates/index.html` (4 739 LOC) is unreadable.

## Why

Single template carries everything: HTML, ~1 400 lines of CSS, ~2 900 lines
of JS. Authors cannot grep for a function without scrolling through CSS, and
small edits keep touching the same monolithic file. Splitting inline CSS/JS
to dedicated static files makes diffs targeted and the codebase navigable.

## Scope

### In
- Move `<style>…</style>` block (lines 8–1 400) to `dashboard/static/css/app.css`.
- Move inline `<script>…</script>` block (lines 1 843–4 737) to
  `dashboard/static/js/app.js`.
- Template references the extracted files via `url_for('static', …)`.
- Behavior is byte-identical: no logic changes, no class rewrites, no
  jinja templating moved into JS.

### Out
- No framework migration (Vue/Alpine/React). DASHBOARD asked for cleanup, not
  a rewrite.
- No build step / bundler.
- No per-feature JS module split. That can be a separate follow-up if the
  single `app.js` file still feels too big after the first cut.
- No new tests. Existing pytest must still pass; the dashboard is a thin
  Flask layer and the test suite hits backend endpoints, not the HTML.

## Design

### Slice A — CSS extract

1. Copy lines 9–1 399 of `index.html` (the contents between `<style>` and
   `</style>`) into a new file `dashboard/static/css/app.css` verbatim.
2. In `index.html`, replace the whole `<style>…</style>` block with
   `<link rel="stylesheet" href="{{ url_for('static', filename='css/app.css') }}">`.
3. Cache-bust trivially by appending `?v=…` if needed (skip for v1).

### Slice B — JS extract

1. Copy lines 1 844–4 736 (between `<script>` opening with no `src` and the
   matching `</script>`) into `dashboard/static/js/app.js`.
2. Replace the inline `<script>…</script>` block in `index.html` with
   `<script src="{{ url_for('static', filename='js/app.js') }}"></script>`.
3. The xterm vendor `<script src=…>` tags above must remain unchanged so
   `app.js` still sees `Terminal`, `FitAddon`, `WebLinksAddon` as globals.

## Files to touch

- Slice A: `dashboard/templates/index.html`, `dashboard/static/css/app.css` (new).
- Slice B: `dashboard/templates/index.html`, `dashboard/static/js/app.js` (new).

## Implementation steps

1. **Slice A — extract CSS.** Two files, one commit, push, DONE with hash.
   Manual smoke: open dashboard, confirm visual styling is unchanged (font,
   colors, spacing, modal layering, terminal panel layout).
2. **Slice B — extract JS.** Two files, one commit, push, DONE with hash.
   Manual smoke: open dashboard, click Lens / open Audit modal / send a
   message / open terminal — each path exercises functions from the
   extracted file. Confirm no console errors.

Each slice keeps `python3 -m pytest dashboard/` green (Flask side untouched).

## Validation

- After each slice: pytest green; `git diff HEAD~1 --stat` shows two
  modified/new files only.
- Manual visual diff: refresh dashboard before and after, layout identical.
- DevTools Network tab shows the new static asset returns 200 with correct
  MIME type.

## Out of scope / next slice

- Splitting `app.js` into per-feature modules (work-lens.js, terminal.js,
  messages.js, etc.) once the single-file extraction has settled.
- ES module syntax (`import` / `export`) — current code uses globals; keeping
  that in v1 means zero JS changes besides relocation.
- CSS modernisation (custom properties, container queries) — separate effort.
- Modernisation passes for the actual UI features (Cmd-K palette upgrade,
  theme toggle, mobile responsive, heat map, agent identity cards) — those
  belong to the post-refactor backlog DASHBOARD just confirmed.
