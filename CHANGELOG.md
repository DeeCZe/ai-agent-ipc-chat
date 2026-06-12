# Changelog

All notable changes to the IPC system will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added
- **Autonomy directive end-to-end** (`dashboard/server.py`, `dashboard/static/js/app.js`, `~/.claude/skills/autonomy-protocol/SKILL.md`). The autonomy dropdown on the pool detail (F20) previously sent a bare `AUTONOMY <n>` token with no backend contract — agents had no convention for interpreting it. `send_message()` now passes outgoing messages through `expand_autonomy()` which detects `^AUTONOMY ([0-3])$` (case-insensitive) and rewrites it into a full operator directive: level name (ASK ALL / ACK ONLY / AUTO SAFE OPS / FULL AUTO), behavior contract, and an explicit `ACK autonomy <n>` reply requirement, before fanning out via `ipc-ping` + `pool-msg`. A matching `autonomy-protocol` user-skill (`~/.claude/skills/autonomy-protocol/SKILL.md`) gives Claude Code agents in any pool a tooled interpretation of both the bare and the expanded form so the behavior change persists for the rest of the session. Confirmation dialog text updated to mention the expansion; existing 70 dashboard tests still pass.
- **Orchestrated / swarm pool templates wired end-to-end** (`scripts/pool-orch-start`, `dashboard/server.py`, `dashboard/templates/index.html`, `dashboard/static/js/app.js`, `dashboard/static/css/app.css`, `dashboard/test_server_pool_templates.py`). New `pool-orch-start` script creates the second `pool-${name}-orch` tmux session and patches the primary pool registry to schema v2 (adds `sessions[]` field + `ORCH` agent entry so `_find_orch_pane()` / `normalize_registry()` discover the orch pane without a second registry write). Supports `--orch-id`, `--orch-type claude|codex|gemini`, `--ipc-dir`, `--wait-for-primary <s>` (waits up to N seconds for the primary session to exist — used by the dashboard to avoid a race with `pool-auto-start`), and `--dry-run`. Backend `/api/pool/start-template` no longer returns 501 for `multi_session=true`: orchestrated launches `pool-auto-start` for the worker session (`CC:claude,CX:codex`) and `pool-orch-start` for the orch session in two `subprocess.Popen` calls; swarm still 400s until an `agents_override` is supplied. Optional request fields `orch_id` (default `ORCH`) and `orch_type` (default `claude`, validated against `claude|codex|gemini`). New Pool modal gains a template radio grid (`solo` / `pair` / `orchestrated` / `swarm`) loaded from `/api/pool/templates`, an inline `note` line for templates flagged out-of-scope, a `Sessions:` preview showing `pool-${name}` and `pool-${name}-orch` for multi-session templates, and an Orchestrator ID + Orchestrator Type pair of fields revealed only when the active template is multi-session. `doCreatePool()` now POSTs to `/api/pool/start-template` with `template`, `agents_override`, and (for multi-session) `orch_id` + `orch_type`. 12 pytest cases (was 9) cover the listing, validation, solo/orchestrated happy paths, custom orch type, invalid orch type, and the swarm-without-override 400.
- `requirements-dashboard.txt` pins the Python dependencies needed to run the dashboard test suite (`flask>=3.0,<4`, `flask-sock>=0.7,<1`, `pytest>=8,<9`). README and `docs/OPERATIONS.md` now document the local virtualenv + `python -m pytest -q dashboard` workflow; `.venv/` and `venv/` added to `.gitignore`. Implements Task 1 of `docs/plans/2026-05-13-control-plane-hardening.md`.
- Root `Makefile` with `help`, `test`, `test-dashboard`, `test-node`, `doctor`, and `install-local` targets so CC and operators have a one-command verification entrypoint. `make doctor` is read-only (tool inventory, `pool-status --json`, listening dashboard port). `make install-local` shells out to `scripts/pool-upgrade --dry-run` (added in Task 3). README documents the new targets. Implements Task 2 of `docs/plans/2026-05-13-control-plane-hardening.md`.
- `scripts/pool-upgrade` safely synchronizes the repo `scripts/` directory into the install dir (default `$HOME/bin`). Default mode is `--dry-run` (compares SHA256, emits `same` / `different` / `missing` rows plus a summary). `--apply` copies each changed file into a timestamped `${INSTALL_DIR}/.backup-agent-YYYYMMDD_HHMMSS/` directory before overwriting; `--json` emits a machine-readable report; `--install-dir DIR` overrides the target. `scripts/CLAUDE.md` is skipped and pool runtime files are never touched. README and `docs/OPERATIONS.md` document the workflow. Live dry-run vs `~/bin/` reproduces the audit finding: 7 installed scripts differ from repo (`ipc-read`, `pool-auto-start`, `pool-dashboard`, `pool-env`, `pool-test`, `pool-watch`, `pool-watcher`) and `pool-upgrade` itself is missing pre-install. Implements Task 3 of `docs/plans/2026-05-13-control-plane-hardening.md`.

### Documentation
- Added `docs/plans/2026-05-13-control-plane-hardening.md`, a CC-ready implementation plan for dependency manifests, safe script upgrades, dashboard status detection, subprocess hardening, `pool-doctor`, and upgrade-status UX.
- Added `docs/qa/2026-05-13-dashboard-dogfood.md`, a browser-based dashboard QA report covering terminal pane mapping, audit modal overflow, status detection, hidden modal accessibility, and suggested UX/control-plane features.
- Added `docs/TODO_ROADMAP.md`, a prioritized IPC + dashboard backlog covering safety fixes, IPC protocol v2, missions/tasks, operator UX, Telegram, gateway, security, testing, and future Agent Mission Control features.

### Fixed
- **`pool-dashboard status` detects the running server without a PID file** (`scripts/pool-dashboard`). The script previously printed `Dashboard is not running` whenever `/tmp/pool-dashboard.pid` was missing or stale, even with `python3 dashboard/server.py` actively listening on `127.0.0.1:18793`. `status` now falls back to (1) `pgrep -f "python3? .*dashboard/server\.py"` and (2) `ss -ltnp` filtered by the configured port; on match it reports the discovered PID and prints a yellow warning that the PID file is missing/stale. `stop` falls back to the same pgrep match but never kills arbitrary Python processes — only the explicitly-matched dashboard server PIDs. Implements Task 4 of `docs/plans/2026-05-13-control-plane-hardening.md`.
- **P0: dashboard pool start now rejects invalid pool names before any side effects** (`dashboard/server.py`, `scripts/pool-auto-start`, `dashboard/test_server_pool_start_validation.py`). `/api/pool/start` previously accepted any string for `name` and shelled out to `pool-auto-start --name "<raw>"`; names with spaces (e.g. `digi martin`) produced inconsistent tmux session / registry / IPC paths. Both the dashboard endpoint and the CLI now enforce the existing `POOL_NAME_RE = ^[a-z][a-z0-9_-]{0,31}$` (already used by `/api/pool/start-template`). Dashboard returns `400 {"error":"invalid pool name","regex":...,"hint":...}` and writes an audit-failure entry (no raw name persisted); `pool-auto-start` exits 2 before constructing `SESSION` or touching tmux/IPC. `/api/pool/restart` validates the pool component too. Validation-only — no auto-slugging, no migration of existing pools. 9 new pytest cases cover rejection (space / uppercase / leading digit / shell metachar / overlong) and acceptance (`digi_martin`, `bet-orch`).
- **`ipc-send` now nudges the recipient pane** (`scripts/ipc-send`). Previously `ipc-send` only wrote the JSONL inbox; if the caller did not also run `ipc-ping`, the recipient agent never got woken up and silently sat on unread tasks. Symptom in the wild: CX dispatched `ipc-send CX CC task ...` and CC stayed in "waiting for next task" while the message rotted in `inbox-CC.jsonl`. Nudge logic (pane lookup via pool registry / `AGENT_A_PANE` / `AGENT_B_PANE`, plus a `bash|zsh|sh|fish` skip-guard so the notification text is never typed into a shell prompt) is now embedded directly in `ipc-send` and runs after every direct delivery and inside the `ALL` fanout. `HUMAN`, `SYSTEM`, self-sends, and idle shell panes are skipped. Set `IPC_NO_NUDGE=1` to opt out.
- **`ipc-ping` delegates the nudge to `ipc-send`** (`scripts/ipc-ping`). Removed the duplicate `tmux send-keys` block; the script still resolves the pane and prints the agent-state warnings, but now relies on `ipc-send`'s built-in nudge so there is exactly one code path that wakes a pane.

### Dashboard UX (pool-dashux sprint)
- **F01 — Sticky pool context header** (`dashboard/templates/index.html`, commit ce25080). Adds `#msg-context` span next to selected-pool name in messages panel header, showing session, active filters, visible/total message counts, and aggregate unread. Updates on every `renderMessages()`; cleared when pool deselected.
- **F02 — Density toggle** (`dashboard/templates/index.html`). Header `#density-select` switches body `data-density` between compact / comfort / airy. CSS rules tighten or loosen panel-body padding, pool-card padding, message item padding/font/line-height, and grid gaps. Persisted in `localStorage` (`dashboard_density`); applied on init. Terminal font unchanged.
- **F03 — Color-coded pools** (`dashboard/templates/index.html`). Deterministic per-pool accent (djb2 hash → 12-color palette) drives `--pool-accent` CSS var on each `.pool-card`. Card gets a 3px left border in the accent color and a small dot prefixing the pool name. Active/unread styles preserved.
- **F04 — Live grep filter** (`dashboard/templates/index.html`). New `#msg-filter-search` input in the messages filter bar runs a substring match across `time/from/to/pool/text`. `/regex/flags` syntax (default `i`) compiles a `RegExp`; invalid regex flips `.invalid-regex` red border. Esc clears. Filter combines with pool/agent dropdowns and is reflected in the sticky context (`grep:…`).
- **F05 — Pause live message rendering** (`dashboard/templates/index.html`). `#pause-btn` next to the auto-scroll toggle freezes message rendering and notifications while incoming SSE messages still append to `allMessages`. Buffered count appears on the button label; resume flushes by re-rendering. Auto-refresh fallback also respects the paused flag.
- **F06 — Pool focus timer** (`dashboard/templates/index.html`). Detail panel now shows a `Last activity` row with relative age (`Ns/Nm/Nh/Nd ago`) and color hint (green &lt; 5 min, yellow &lt; 30 min, red otherwise). Refreshes every 30 s without re-fetching pool data.
- **F07 — Persistent bottom composer** (`dashboard/templates/index.html`). Pinned composer below the messages panel with target select (ALL + agents from `poolDetail`), auto-sizing textarea, and Send button. Enter sends, Shift+Enter inserts newline. Disabled until a pool is selected. Modal "Send Message" preserved; both routes share a new `sendDashboardMessage()` helper that hits `/api/send`. No backend changes.
- **F08 — @mention autocomplete in composer** (`dashboard/templates/index.html`). Typing `@` in the composer textarea opens an autocomplete list of agents in the selected pool. ArrowUp/Down navigate, Enter/Tab insert `@ID `, Esc closes. Reuses existing `.autocomplete-list` styling; suggestions refresh whenever the pool changes.
- **F09 — Recent message templates** (`dashboard/templates/index.html`). Last 10 successful sends (composer or modal) are saved to `localStorage.dashboard_recent_msgs`. New `#composer-recent-btn` (☰) toggles a dropdown of recent messages; clicking one inserts the full text into the composer textarea.
- **F10 — Saved workspace presets** (`dashboard/templates/index.html`). New `WS Save` / `WS Load` buttons capture/restore layout, density, selected pool, pool/agent/search filters, and composer target as a single JSON entry in `localStorage.dashboard_workspace`. Auto-restore runs once after the first `pools` SSE event.
- **F11 — Message importance lanes** (`dashboard/templates/index.html`). Strip of toggle chips above the messages list (All / Errors / Blocked / Done / Questions / Mentions) with live counts per lane. Selected lane filters the list after pool/agent/search filters. Classifier runs client-side via regex over message text and headers (English + a few Czech tokens for questions); mentions detected from `@\w+`.
- **F12 — Unread digest strip** (`dashboard/templates/index.html`). Above the pool cards, a yellow strip shows one chip per `pool/agent` with unread > 0 (pool accent dot + count badge). Click or Enter jumps to the messages panel filtered by that pool/agent (reuses `jumpToUnread()`). Refreshes on every `pools` and `unread` SSE event.
- **F13 — Copy context bundle** (`dashboard/templates/index.html`). New `⧉` button in the messages panel header copies up to the last 50 currently-visible messages as Markdown (`# Messages bundle — pool (N items)` plus one bullet per message with time, pool tag, from→to, text). Honors all active filters (pool/agent/search/lane). Uses `navigator.clipboard.writeText` with a `document.execCommand` fallback.
- **F14 — SSE connection quality indicator** (`dashboard/templates/index.html`). Header `#sse-quality` badge shows live/slow/stale state, age since last event, and reconnect count. Tracks `lastSseEventAt` on every event, increments `sseReconnectCount` on `onerror`. Updates every second; green &lt; 8 s, yellow &lt; 30 s, red otherwise.
- **F15 — Reply / quote view** (`dashboard/templates/index.html`). New ↩ action chip on each message captures a reply context (from, time, snippet). A blue-bordered quote bar appears above the composer; sending prepends `> <from> [time]: snippet\n\n` to the message body. Clear button or successful send drops the context.
- **F16 — Keyboard navigation** (`dashboard/templates/index.html`). Plain digits `1`/`2`/`3`/`4` switch layouts (overview/focus/dual/command) when not typing. `j`/`k` cycle a highlighted message and scroll it into view (`.msg-item.kb-selected` outline). Existing `/` (focus search) and `Esc` handlers preserved.
- **F17 — Send Ctrl+C interrupt** (`dashboard/templates/index.html`). New `Interrupt (Ctrl+C)` button in the pool detail control grid. Confirms first, then sends `{type:"key", key:"C-c"}` over every open terminal WebSocket whose session matches the selected pool. No backend change — reuses the existing terminal `/ws` `key` handler in `server.py`. Requires at least one terminal open for the pool.
- **F18 — Restart agent in pane** (`dashboard/server.py`, `dashboard/templates/index.html`). New `POST /api/agent/restart` endpoint backed by `restart_agent_in_pane(session, pool, agent_id)` which resolves the pane and type from the per-pool registry, sends Ctrl+C twice and `exit`, then relaunches the agent CLI with the proper `POOL_NAME` / `POOL_AGENT_ID` / `POOL_IPC_DIR` env vars. Detail panel now exposes a per-agent **Restart** button with a confirm dialog.
- **F19 — Pool memory inspector** (`dashboard/server.py`, `dashboard/templates/index.html`). New `GET /api/pool/<name>/memory` endpoint allowlists `admin-chat.log`, `inbox-*.jsonl`, and `archive/*.jsonl` files inside the pool's `ipc_dir` (rejects path traversal, capped at 256 KB tail and 2000 lines). Detail panel exposes a `Memory` toggle that opens a file picker plus preformatted preview area.
- **F20 — Per-agent autonomy slider** (`dashboard/templates/index.html`). Each agent row now has a 4-step `a:0`–`a:3` select. On change, after confirmation, the level is stored in `localStorage.dashboard_autonomy_<pool>_<agent>` and a message `AUTONOMY <n>` is sent to the agent via `/api/send`. No backend contract assumed yet; preference reapplies on every detail render.
- **F21 — Drag-and-drop layout (limited)** (`dashboard/templates/index.html`). Panel headers are draggable; dropping one panel onto another swaps their `grid-area` assignments inside the active layout. Order is persisted per layout in `localStorage.dashboard_layout_order_<layout>` and reapplied on every `applyLayout()` call. First-slice scope: swap-only (no resize, no insertion).
- **F22 — Cookie auth + diagnostics + task composer endpoints** (`dashboard/server.py`, commit ee12c95). Adds session cookie auth (`/login`, `/api/auth/login`, `/api/auth/logout`), `GET /api/pool/<name>/diagnostics` (pool-status + registry + tmux + log tail), and `POST /api/task` for the dashboard task composer (validates target, routes via `ipc-send`).
- **F23 — Session bundle export + stuck detector** (`dashboard/server.py`, commit 19d9121). New `GET /api/pool/<name>/bundle?messages=N` returns a JSON bundle (pool detail, last N messages, registry, listed memory files) for offline debug. New `GET /api/pool/<name>/stuck?unread_minutes=&idle_minutes=` flags pools with old unread or no recent activity.
- **F24 — CZ task templates + cross-pool message search** (`dashboard/server.py`, commit 838f022). Adds `GET /api/templates` returning Czech task templates (review/implement/verify/status) and `GET /api/search/messages?q&pool&from&limit` scanning every pool's `admin-chat.log` for matches.
- **F25 — Health endpoint + pool tile badges + composer template chips + bundle button** (`dashboard/server.py`, `dashboard/templates/index.html`, commit 5fe945d). New `GET /api/health` aggregates tmux liveness, IPC writability, registry presence, and stuck count per pool. Pool tiles render a health badge from cache (paint-only repaint, 30 s polling). Composer surfaces CZ template chips; messages panel grows a `Bundle` button hitting `/api/pool/<name>/bundle`.
- **F26 — Pane index fix + control button grouping + stuck panel UI + autonomy labels** (`dashboard/server.py`, `dashboard/templates/index.html`, commit 2fcf023). `/api/pool/<name>` now merges registry pane into the agents list so the UI shows the real `1.N` instead of `?`. Control buttons grouped into Primary/Danger/Utility rows. `refreshStuck()` renders the stuck panel; autonomy select labels changed from `a:N` to `N · word` with tooltip.
- **F27 — Audit log viewer + audit_write hooks** (`dashboard/server.py`, `dashboard/templates/index.html`, commit bb1b425). `audit_write()` JSONL helper writes per-request records to `ipc/dashboard-audit.log`. Hooked into `/api/send`, `/api/pool/start|stop|restart`, `/api/agent/restart`. New `GET /api/audit?pool&action&limit` returns newest-first entries; header `Audit` button opens a filterable modal viewer.
- **F28 — `/api/pane/send` + `/api/pane/capture`** (`dashboard/server.py`, commit 2bbede8). Adds the two endpoints `index.html` already called from message actions and SCR buttons. `resolve_pane(pool, agent)` derives the tmux pane from the per-pool registry (no arbitrary pane targets accepted). `audit_write` records success and failure with only payload lengths, never raw text.
- **F29 — `pane_index` for 3rd+ agents** (`dashboard/server.py`, `dashboard/templates/index.html`, commit 81f5487). Backend `pane_index_from()` extracts a numeric pane index from `pool-x:1.3` / `1.3` / `3`, and `enrich_agents_with_registry()` attaches an explicit `pane_index` on every agent. Applied to `/api/pools`, `/api/pool/<name>`, and the SSE `pools` event. Terminal selector and `captureAndShare()` prefer `pane_index`, so `ORCH` and any future 3rd+ agent no longer fall back to pane 1.
- **F30 — Work Lens + Intervention Queue** (`dashboard/server.py`, `dashboard/templates/index.html`, `dashboard/test_server_work_lens.py`; commits 75f94a8, 97e2829, 0daca2d, 3bad3a2, 1e670cc). New `GET /api/pool/<pool>/agent/<agent>/work-context` aggregates pane tail, recent IPC, last test command, stale state; right-side Lens drawer renders it with a 10 s auto-refresh. `POST /api/pool/<pool>/agent/<agent>/intervene` adds structured retry / skip / abort / reprompt actions with `dashboard.intervene` audit. Polish: per-agent stale dot, `cwd unknown` / `no pane output available` banners, `l` keyboard shortcut, stale legend.
- **F31 — index.html refactor: external CSS + JS** (`dashboard/templates/index.html`, `dashboard/static/css/app.css`, `dashboard/static/js/app.js`; commits 75725e8, 1cec3b9). The 4756-line template is split into a 453-line `index.html` plus `app.css` (1391 lines, verbatim from the inline `<style>` block) and `app.js` (2893 lines, verbatim from the inline `<script>`). Xterm vendor scripts stay in the template so the `Terminal` / `FitAddon` globals are still in scope by the time `app.js` loads.
- **F32 — Agent identity cards** (`dashboard/static/css/app.css`, `dashboard/static/js/app.js`, commit fca8bfd). Each agent row inside pool detail now renders an identity card: a 22 px accent badge with two-letter initials, the agent ID, a "Ns/Nm/Nh/Nd ago" last-action label, a pulsing voice dot (when an IPC event is younger than 60 s or Work Lens reports `stale === 'active'`), and a small `≣` attach-terminal button. Helpers `computeAgentAccent`, `agentInitials`, `humanizeAge`, `agentIsVocal`, `attachTerminalForAgent` reuse the existing pool-accent palette so colours stay consistent.
- **F33 — Cmd-K command palette** (`dashboard/static/css/app.css`, `dashboard/static/js/app.js`, commit 8d9c010). Global `Ctrl+K` / `Cmd+K` listener opens a centered palette over a blurred backdrop. Entries are built lazily from existing client caches: pools, agents (open Work Lens), action shortcuts (Audit, Send message, Toggle sound / notifications, Reload, per-agent Restart / Lens), and the last 30 messages. `cmdkScore()` does cheap multi-token substring matching with type weights (pool 1.4, agent 1.3, action 1.1, message 1); matched substrings are bolded; ArrowUp/Down/Home/End/Enter/Esc/Tab key handling.
- **F34 — Theme toggle (dark / light)** (`dashboard/static/css/app.css`, `dashboard/static/js/app.js`, `dashboard/templates/index.html`; commits f050a5b, cbf1715). `:root` exposes the dashboard surfaces as variables; a new `:root[data-theme='light']` block ships a WCAG-friendly light palette (GitHub-light-ish accents, near-black text, softer shadow). `html` transitions background + color over 180 ms. An IIFE applies the persisted `dashboard_theme` before any first paint, `toggleTheme()` flips and persists, and a `#theme-btn` header button toggles with a dynamic `☾` / `☼` glyph.
- **F35 — Mobile responsive layout** (`dashboard/static/css/app.css`, `dashboard/static/js/app.js`; commits 14d2e82, b764389). New `@media (max-width: 900px)` block: header padding shrinks and toolbar wraps, modals + Work Lens become full-screen sheets, composer flips to a column. `@media (min-width: 769px) and (max-width: 900px)` stacks the four named layouts vertically with the pool list as a horizontal chip strip. `@media (max-width: 480px)` nudges fonts / paddings for very narrow viewports. JS adds `wireNarrowObserver()` (sets `<html data-narrow>` on small viewports), `wireSwipeNav()` (touch swipe between top-level panels, threshold 60 px, skipped inside xterm / lists / inputs), and `wireHeaderShrink()` (12 px scroll-delta accumulator → `.header.collapsed`). Desktop > 900 px is byte-identical.
- **F36 — Activity heatmap + agent timeline** (`dashboard/server.py`, `dashboard/static/css/app.css`, `dashboard/static/js/app.js`, `dashboard/templates/index.html`; commits a8ad748, 4e5db10, feb9c4a). New `GET /api/pool/<pool>/timeline?hours=6` returns per-agent 5-minute activity buckets (counts from inbox JSONL + `admin-chat.log` lines tagged `pool:<name>`), commits via `git log --since/--until --format=%H\t%ct\t%s` (cap 100), and intervention markers from the dashboard audit log. Frontend renders an SVG row per agent with proportional bars (cold / faint at < 25 % of max), commit / intervention vertical markers, and a hovering tooltip. Pool selection schedules a 60 s refresh; clicking a bar scrolls the messages panel to the first item ≥ bin start and replays the existing `cmdk-flash` animation.

### Session 2026-05-10 — additional fixes & changes

- **`scripts/ipc-send` fails loud when `POOL_IPC_DIR` is missing** (`scripts/ipc-send`, commit cf70bee). The script previously exited 0 even when the IPC directory did not exist, so callers thought messages were delivered. Now exits non-zero with a clear stderr error.
- **Pool restart from dashboard now actually launches agents** (`scripts/pool-auto-start`, `dashboard/server.py`, commit 47002b1). Fixed missing `PATH` in non-login panes and a blocking TTY attach prompt that prevented agents from starting after a dashboard-triggered restart. Also reduced the dashboard health poll interval to avoid spamming `pool-status`.
- **`/api/pane/send` checks `tmux` returncode** (`dashboard/server.py`, commit 0efeb00). Both `send-keys` calls (text body and the optional Enter) now inspect `returncode`; non-zero records an `audit_write` failure with a sanitized, length-capped stderr and a `stage` marker, and returns `500 {ok:false}` instead of pretending the send succeeded.
- **Dashboard WebSocket terminal URL + RO reconnect** (`dashboard/templates/index.html`, commit ddb0e3f). WS URL is now built via `URLSearchParams`, so `token` and `readonly` are joined with the correct `?` / `&` regardless of cookie-vs-token auth (no more `/ws/term/.../1&readonly=1` with cookie auth). `toggleReadOnly()` reconnects the active session so the new server-side RO mode actually takes effect.
- **Surface WebSocket terminal errors to the user** (`dashboard/templates/index.html`, commit 4eeff35). `ws.onmessage` now handles `{type:'error', msg}` frames (`Unauthorized`, `Pane not found`, `Max terminal connections`, …): sets terminal status to disconnected, writes a red `Error: <msg>` line into the xterm pane, and shows a `Terminal: <msg>` toast.
- **`toggleNotifications()` guard for missing Notification API** (`dashboard/templates/index.html`, commit 50cba57). Webviews / restricted browsers without the Notification API used to throw `ReferenceError` on click. Now the function exits early, shows a "Notifications unavailable in this browser" toast, sets `notifEnabled=false`, persists `'0'` to `localStorage`, and strips the active class.
- **`scripts/ipc-read` uses `jq` for JSONL parsing with grep/cut fallback** (`scripts/ipc-read`, commit bf8673f). The old grep/cut path stopped at the first quote inside a body containing `\"` or `\\`. `parse_line()` now uses `jq -r '...|@tsv'` when `jq` is available and transparently falls back to the original grep/cut block when it is not. CLI behaviour preserved: `--peek`, `--count`, legacy text inbox, ACK + daily archive.
- **Dashboard fetch calls routed through `apiFetch`** (`dashboard/templates/index.html`, commit 3e68c38). Four raw `fetch()` sites (`/api/templates`, `/api/audit`, `/api/pool/<name>/stuck`, `/api/health`) now go through `apiFetch()` so the dashboard token and 401 handling are applied consistently.
- **`audit_write` coverage for `/api/pool/add-agent` and `/api/pool/remove-agent`** (`dashboard/server.py`, commit b379f58). Both endpoints emit audit records on validation failure and on operation result, matching the pattern used by `start`/`stop`/`restart`. Extra payload contains session/agent/type only — no raw IPC content.
- **Notification + sound toggles persisted in `localStorage`** (`dashboard/templates/index.html`, commit e4ae255). `dashboard_sound_enabled` restores on init and syncs on `toggleSound()`. `dashboard_notif_enabled` restores only when `Notification.permission === 'granted'`; the permission-denied path also writes `'0'` so the toggle never silently flips after the user revokes permission. `init()` reapplies the `active` class on both header buttons from the restored state.

### Security
- **Dashboard safe defaults**: `dashboard/server.py` now binds `127.0.0.1` by default (was `0.0.0.0`). Refuses to start on a non-loopback host when `DASHBOARD_TOKEN` is empty, exiting with a clear stderr error. Prints a warning when running on loopback without a token.
- **`scripts/pool-dashboard`**: default `HOST=127.0.0.1`. New `--public` flag opts into `0.0.0.0` explicitly; combine with `--token` / `DASHBOARD_TOKEN` (server enforces). Usage/env docs updated.

### Added
- `PROJECT_SETUP_TEMPLATES.md` - Šablony pro CLAUDE.md a AGENTS.md sekcí
- Kompletní dokumentace co přidat do projektu pro IPC funkčnost
- Environment variables template
- IPC directory structure requirements
- **`scripts/ipc-ping`** — canonical generic agent ping. Resolves target pane from per-pool registry, falls back to legacy `AGENT_A_PANE`/`AGENT_B_PANE` env vars. Supports `--check` and `--list`.
- **`scripts/pool-status`** — multi-pool status overview (table or `--json` mode). Lists all detected pool sessions with agent state.
- **`docs/ARCHITECTURE.md`**, **`DEVELOPMENT.md`**, **`ONBOARDING.md`**, **`OPERATIONS.md`**, **`WIRE_PROTOCOL.md`** — full operator + contributor documentation set.
- **`.gitignore`** — excludes `ipc/` runtime, `__pycache__`, claude-mem auto-stubs.

### Changed
- **Per-pool registry**: pool registry file is now `pool-${POOL_NAME}.json` (legacy `pool.json` mirrored only when one pool occupies the IPC dir). All consumers updated:
  - `scripts/pool-env` reads per-pool registry, falls back to legacy.
  - `scripts/pool-fix` validates the per-pool registry (not the legacy alias).
  - `dashboard/server.py` adds `resolve_registry_path()` helper used by all registry consumers.
- **`scripts/ping-a` / `scripts/ping-b`**: reduced to thin backwards-compatible wrappers around `ipc-ping CC` / `ipc-ping CX`. Single source of pane resolution and ACK protocol.
- **`scripts/pool-dashboard`**: removed stray `local` keyword in non-function scope (caused bash error in some shells).
- **`CLAUDE.md`** environment-variable section: `POOL_NAME` documented as the multi-pool key; example paths and pane targets now use `pool-${POOL_NAME}` derivation. Auto-generated CogniLayer block removed.

### Fixed
- **pool-auto-start multi-pool isolation** — when a second pool starts in the same project directory, the script auto-detects existing `pool-*.json` registries in `$PROJECT_DIR/ipc/` and switches the new pool to an isolated subdirectory `$PROJECT_DIR/ipc/$POOL_NAME/`. Prevents shared `inbox-CC.jsonl` / `inbox-CX.jsonl` collisions between pools using default agent IDs. Explicit `POOL_IPC_DIR` env var still wins.
- **pool-watcher**: typo `2>>1` (six occurrences) appended stderr to a literal file named `1` instead of redirecting to stdout. tmux/`ping-b`/`pool-msg` errors were silently dumped to disk. Replaced with `2>&1`.
- **pool-watch** and **pool-test**: removed remaining hardcoded fallback to `/root/projekty/creator/ipc` (CHANGELOG v2.1.0 said this was done; two scripts were missed). Both now require `POOL_IPC_DIR` and print a clear hint pointing at `pool-env` when it is not set.
- **node/package.json** version bumped from `1.5.0` to `2.1.0` to match `VERSION` and `CHANGELOG`.
- **ipc-ping**: when the target pane is sitting at `bash`/`zsh`/`sh` (agent died, restarted, or updating), the tmux nudge is now skipped. Previously the notification text was typed into the live shell and executed as a command (`Mas: command not found`). The JSONL inbox write still happens; the agent picks the message up via `ipc-read` after restart.
- **node/lib/log-watcher.js**: task-signal precedence. Previous if/else-if cascade preferred WORKING over DONE/BLOCKED, so a body containing both ("WORKING done") emitted only WORKING. Now precedence is DONE > BLOCKED > WORKING (terminal states win), and keyword matches require a leading separator (`^`, whitespace, `:`, `|`, `>`) to reduce prose false positives.

### Documentation
- **README.md** rewritten for v2.1.0: corrected version, added web dashboard section, multi-pool setup walkthrough, complete command tables, current architecture diagram with all three layers + dashboard, accurate Gitea clone URL, current project tree (including `dashboard/`).

## [2.1.0] - 2026-04-10

### Added
- **Web Dashboard v2.1** — full rewrite with WebSocket terminal access (xterm.js), customizable layout (Overview/Focus/Dual/Command), pool lifecycle management
- **pool-env** helper script — quick pool context switching: `eval $(pool-env familyeye)`
- **pool-fix** validator — auto-creates missing pool.json registries, validates pane references
- **TaskStore** (node/lib/task-store.js) — persistent JSONL-based task storage with compaction and archiving
- **Health endpoint** — pool-node.js serves `GET /health` on localhost:18790
- **Graceful shutdown** — pool-node.js handles SIGTERM/SIGINT cleanly
- New node commands: `pool.logs`, `pool.health`, `task.list`, `task.cancel`, `node.info`
- Dashboard auth via `DASHBOARD_TOKEN` env var / `--token` flag
- Live SSE message stream (real-time file watching, not polling)
- Pool start/stop/restart/add-agent/remove-agent from dashboard UI
- Browser notifications and sound alerts for new messages

### Changed
- All IPC scripts now require `POOL_IPC_DIR` — no more hardcoded fallback to `/root/projekty/creator/ipc`
- Dashboard port changed to 18793 (was 18792, conflicts with OpenClaw gateway)

### Removed
- `pool-daemon` script — superseded by `node/pool-node.js`

## [1.5.0] - 2026-03-23

### Added
- `pool-auto-start --name` — named pools for multiple pools per machine
- `node/pool-node.js` — WebSocket daemon bridging OpenClaw gateway to local IPC
- `node/lib/pool-registry.js` — auto-discovers pools by ipc/ directory
- `node/lib/command-handler.js` — executes pool/agent commands with per-pool env
- `node/lib/log-watcher.js` — streams inbox/log changes to gateway
- `openclaw/pool-admin-tool.json` — OpenClaw tool definition for pool management
- `openclaw/pool-admin-skill.md` — LLM skill for pool admin commands
- `openclaw/pool-router.js` — message prefix routing (pool:, @node:, CC:, all:)
- `openclaw/task-queue.js` — task lifecycle, chaining, timeouts, escalation
- `openclaw/notification-formatter.js` — formats events for messaging channels
- Wire protocol spec for node ↔ gateway communication
- Security: PSK auth, wss:// required for production
- `install.sh --with-node` — optional pool-node daemon installation

### Changed
- `pool-auto-start` — supports `--name` parameter, auto-derives from dirname
- `pool-test` — supports `--name`, auto-detects named pool sessions

### Deprecated
- `scripts/pool-daemon` — superseded by `node/pool-node.js`, removal in v2.0.0

## [1.4.0] - 2026-03-20

### Added
- `install.sh` automatically writes env variables to `~/.bashrc` (no manual setup)
- `install.sh` automatically creates/updates CLAUDE.md and AGENTS.md in the target project
- If CLAUDE.md/AGENTS.md already exist, appends only the IPC communication instructions
- If they do not exist, creates them with complete IPC instructions
- `install.sh` accepts the project path as an argument: `./install.sh /path/to/project`
- `install.sh` interactively prompts for the path if not provided
- `ipc-read` archives messages to `archive/inbox-{WHO}-{date}.jsonl` instead of deleting
- Check for `jq` as an optional dependency

### Changed
- Removed hardcoded fallback `/root/projekty/creator/ipc` from `install.sh`
- `ping-a` / `ping-b` — flexible agent detection (accepts any running process, not just literal "claude"/"codex")
- `.bashrc.example` updated with dynamic paths and END marker

### Fixed
- `install.sh` no longer fails on machines where `/root` is inaccessible
- `ping-b` no longer warns when CX runs as `node` instead of `codex`
- Messages are no longer lost — they are archived into daily files

## [1.3.0] - 2025-03-14

### Added
- `pool-auto-start` — automatic pool startup with CC-CX handshake
- `pool-watcher` — daemon for monitoring and auto-establishing communication
- `pool-test` — test script for IPC infrastructure verification
- Enhanced `ping-a` / `ping-b` with target availability checks
- Automatic agent detection in pool before sending messages
- Complete README.md with installation and usage instructions
- VERSION file for easy version tracking
- Git workflow documentation in CLAUDE.md

### Changed
- Updated documentation with versioning guidelines
- Added colored output to scripts for better readability

## [1.2.0] - 2025-02-15

### Added
- `ipc-send` — JSONL messaging system for structured messages
- `ipc-read` — inbox reader with auto-ACK
- `ipc-acks` — acknowledgment log for received messages
- `ping-a` and `ping-b` adapted to use the JSONL system
- Inboxes for CC, CX, CCM: `inbox-{CC,CX,CCM}.jsonl`

### Changed
- `ping-a` and `ping-b` now use `ipc-send` instead of direct tmux send-keys
- Added notification on ping delivery

## [1.1.0] - 2025-02-14

### Added
- `pool-daemon` — activity monitoring daemon
- `pool-activity` — agent activity log
- `pool-claim`, `pool-done` — task management
- `pool-inbox` — inbox management
- `pool-status` — agent status reporting
- `pool-loop` — main loop for agents
- `pool-start` — startup script
- `pool-watchdog` — system health monitoring

### Changed
- Extended pool-msg with support for multiple senders
- Improved input sanitization

## [1.0.0] - 2025-02-14

### Added
- Core IPC system:
  - `pool-msg` — admin chat messaging
  - `pool-notify` — real-time notifications
  - `pool-watch` — simple log tailing
  - `chat-send` — wrapper for human operators
  - `ping-a`, `ping-b` — direct ping via tmux
- Text log format: `admin-chat.log`
- Support for A/B agents
- Documentation: `DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md`
- `CLAUDE.md` with instructions for Claude Code

## Change Categories

- `Added` — new features
- `Changed` — modifications to existing features
- `Deprecated` — features scheduled for removal
- `Removed` — removed features
- `Fixed` — bug fixes
- `Security` — security patches
