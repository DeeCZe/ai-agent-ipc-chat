# Cmd-K Command Palette

Status: planned (2026-05-12). Trigger: DASHBOARD modern-UX backlog #1.

## Why

Dashboard now spans pool list, pool detail, messages, audit, Work Lens drawer,
intervention modal, terminal panel. Each lives in its own click path. Power
users want a single keystroke to jump anywhere or trigger any action without
clicking through. A Cmd-K palette concentrates navigation and actions behind
fuzzy search.

## Scope

### In
- Keyboard shortcut `Ctrl+K` (and `Cmd+K` on macOS) opens a centered palette
  overlay anywhere in the dashboard.
- Fuzzy search across four kinds of entry:
  - Pools — selecting a pool acts like clicking it in the pool list.
  - Agents per pool — selecting jumps to the pool detail and opens the
    Work Lens drawer for that agent.
  - Actions — `Open audit`, `Restart agent …`, `Intervene …`,
    `Send message`, `Toggle sound`, `Toggle notifications`, `Reload`.
  - Recent messages — last 30 from the existing message cache; selecting
    scrolls the messages panel to that message and highlights it briefly.
- `↑ / ↓` to navigate, `Enter` to execute, `Esc` to close. Clicking outside
  closes.
- Matched substring(s) in the result label are bold-rendered.
- Entry types are visually distinguished by a one-letter prefix tag
  (`P` pool, `A` agent, `>` action, `M` message).

### Out
- Server-side search (palette only sees what the client already has cached).
- Multi-step palette flows ("Pick agent → pick action"). v1 keeps it flat.
- Themes / persistence of palette history (recently picked items reordering
  is fine to skip for v1).
- Mobile gesture to open palette (Ctrl+K is keyboard-only in v1).

## Design

### Markup

Palette is a fixed overlay (`position: fixed; inset: 0`) with a centered card
(`max-width: 640px`, `top: 12vh`). Card contents:

- Search input (auto-focused on open). Placeholder: "Search pools, agents,
  actions, messages…".
- Result list (max 8 visible, virtual scroll not needed at this scale).
- Footer hint: `Enter run · Esc close · ↑↓ navigate`.

### Data sources

- Pools: `_poolsCache` already maintained for SSE.
- Agents: from `_poolDetail` per pool when available; fallback to pool
  registry-derived `agents` from the pools cache.
- Actions: static list defined in `app.js`.
- Recent messages: `allMessages.slice(-30)`.

### Fuzzy scoring

Cheap, dependency-free scorer (`cmdkScore(needle, hay)`):
- Tokenise needle by whitespace.
- Each token must appear as a substring (case-insensitive). If any token
  misses, return 0.
- Score = sum over tokens of `(1 / position+1) + (matchLength / hayLength)`.
- Multiplied by a per-type weight: pool 1.4, agent 1.3, action 1.1, message 1.

### Keyboard handling

- Open: `Ctrl+K` or `Cmd+K`, prevent default browser shortcut (focus address
  bar) unless the user is typing in an input/textarea, in which case do
  nothing.
- Navigate: `ArrowUp` / `ArrowDown` move selection. `Home` / `End` jump to
  ends. `Tab` does nothing inside the palette.
- Execute: `Enter` runs the highlighted entry. The action handler returns
  before the palette closes so failures can surface a toast.
- Close: `Esc`, click outside, or after successful action.

### Visual

Result row layout:
```
[ P ]  pool-agent          ·  3 agents  ·  unread 2
[ A ]  CC @ pool-agent     ·  Lens
[ > ]  Restart agent CC    ·  in pool-agent
[ M ]  CC → ORCH: P0 commi…  ·  4 m ago
```

Type tag uses the agent-accent palette consistently (pool color for `P` and
`M` if scoped to a pool).

## Files to touch

- `dashboard/static/css/app.css` — `.cmdk-overlay`, `.cmdk-card`,
  `.cmdk-input`, `.cmdk-list`, `.cmdk-row`, `.cmdk-tag`, key-hint footer,
  highlighted-match span.
- `dashboard/static/js/app.js` — open/close logic, key handler bind,
  `cmdkScore`, `buildCmdkEntries`, `renderCmdkResults`, action handlers,
  message-highlight helper for the `M` selection.

## Implementation steps

Single slice (2 files), one commit.

1. Add palette CSS to `app.css` (overlay, card, input, list rows, tag colors,
   keyboard-hint footer).
2. Add palette JS to `app.js`: state, build entries from caches, scoring,
   render, key handling, execute. Bind `Ctrl+K` / `Cmd+K` globally
   (respecting input focus). Implement action handlers that reuse existing
   functions (`selectPool`, `openWorkLens`, `restartAgent`, etc.).

## Validation

- Manual: press `Ctrl+K` on any view, palette appears, input focused.
- Type `agent`, results show pool-agent (P) on top, then CC/CX/ORCH (A).
- Type `lens cc`, expect `Lens CC @ pool-agent` near the top.
- Type a message snippet, recent message appears, Enter scrolls and
  highlights it for ~2 s.
- `Esc` closes; clicking outside closes; Enter on action runs without
  errors.
- `python3 -m pytest dashboard/` green.

## Out of scope / next slice

- Persist last 10 executed entries and surface them when the input is empty.
- Add a `?` help row listing all keybindings.
- Per-action confirmation step (palette currently fires actions immediately;
  destructive ones like Restart already have their own modal confirms).
- Multi-step picker flow ("intervene" then pick agent then pick action).
