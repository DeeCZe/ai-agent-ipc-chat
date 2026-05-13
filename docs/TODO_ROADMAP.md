# Agent IPC + Dashboard TODO Roadmap

Status: draft backlog (2026-05-13)
Owner: DomeSs / CC
Scope: `/root/projekty/agent` control plane, IPC scripts, Flask dashboard, Node gateway, Telegram/operator workflow.

Legend:
- **P0** = safety / correctness; fix before deeper automation.
- **P1** = high leverage operator feature.
- **P2** = quality-of-life / scale feature.
- **P3** = larger future direction.

---

## 0. Immediate Safety + Correctness TODO

- [ ] **P0 — Fix multi-session pane mapping.** Dashboard must map each agent to exact `agent.pane` from registry, not parent pool session. Example: `bet / ORCH` must map to `pool-bet-orch:1.1`, not `pool-bet:1.1`.
- [ ] **P0 — Show full pane identity everywhere.** In pool detail, terminal selectors, action confirms, audit rows: show `pool-bet-orch:1.1`, current process, cwd, and last output age.
- [ ] **P0 — Safe terminal write mode.** Terminals open read-only by default. Write mode requires explicit unlock and expires after 2 minutes.
- [ ] **P0 — Typed confirmations for destructive actions.** Restart, remove agent, interrupt, public dashboard bind, and script upgrade require typed confirmation (`restart pool-bet CX`).
- [ ] **P0 — Fix `pool-dashboard status`.** Detect running dashboard via PID file, process fallback, and port fallback.
- [ ] **P0 — Add `pool-upgrade --dry-run/--apply`.** Safe install sync from repo scripts to `~/bin` with timestamped backups.
- [ ] **P0 — Add `pool-doctor`.** Read-only health check for deps, script drift, dashboard, tmux, pool registry, stuck agents.
- [ ] **P0 — Remove `shell=True` from dashboard send path.** Use argv-based subprocess calls only.
- [ ] **P0 — Fix hidden modals focus/accessibility.** Closed modals should be `inert`/`aria-hidden` and not keyboard-focusable.
- [ ] **P0 — Bound modal scrolling.** Audit/memory modals need `max-height` and internal scroll containers.

---

## 1. IPC Protocol TODO

### 1.1 Message schema v2

- [ ] **P1 — Add explicit `message_id`, `thread_id`, `reply_to`, `mission_id`, `task_id`.** Current JSONL works, but threaded tasks need stable IDs.
- [ ] **P1 — Add message states.** `queued`, `delivered`, `read`, `acked`, `working`, `blocked`, `done`, `failed`, `cancelled`.
- [ ] **P1 — Add priority enum.** `low`, `normal`, `high`, `urgent`, `human_decision`.
- [ ] **P1 — Add deadline/SLA fields.** `due_at`, `nudge_after_seconds`, `escalate_after_seconds`.
- [ ] **P1 — Add structured attachments.** References to files, commits, screenshots, logs, bundle JSON paths, not huge inline blobs.
- [ ] **P2 — Add typed command messages.** `task.assign`, `task.update`, `review.request`, `review.result`, `decision.request`, `decision.answer`, `deploy.status`, `test.result`.
- [ ] **P2 — Add schema validator.** `ipc-validate inbox-*.jsonl` reports invalid lines and repair options.
- [ ] **P2 — Add backwards-compatible migration.** v1 messages still parse; v2 fields are optional.

### 1.2 Reliable delivery + ACKs

- [ ] **P1 — Delivery receipt model.** Distinguish `written to inbox`, `pane nudged`, `agent read`, `agent acked`.
- [ ] **P1 — Nudge retry.** If pane is shell/dead, keep inbox message and mark `nudge_failed`; dashboard recommends restart/resume.
- [ ] **P1 — Duplicate detection.** Prevent repeated `ipc-send` from creating duplicate tasks; use idempotency key.
- [ ] **P2 — `ipc-tail` command.** Stream messages across selected pools with filters.
- [ ] **P2 — `ipc-search` command.** Search all JSONL inbox/archive/admin logs with structured filters.
- [ ] **P2 — `ipc-replay` command.** Replay a bundle of messages into a fresh agent/pool for debugging.
- [ ] **P2 — Dead-letter queue.** Invalid/unroutable messages move to `dead-letter.jsonl` with reason.

### 1.3 IPC permissions

- [ ] **P1 — Sender allowlist per pool.** Prevent random local process from sending privileged commands.
- [ ] **P1 — Action capabilities.** Agents can have permissions: `read`, `message`, `terminal_write`, `restart`, `deploy`, `admin`.
- [ ] **P2 — Signed command messages.** Optional HMAC signature for gateway-originated commands.
- [ ] **P2 — Audit all privileged IPC commands.** Log who/what/when/result without raw secrets.

---

## 2. Mission + Task System TODO

- [ ] **P1 — Introduce `Mission` model.** `mission_id`, goal, project, owner, agents, status, acceptance checklist, created/updated timestamps.
- [ ] **P1 — Introduce `Task` model.** `task_id`, mission_id, assignee, status, priority, due_at, parent_task, dependencies.
- [ ] **P1 — Add `mission-create` CLI.** Creates mission JSONL/task records and announces to agents.
- [ ] **P1 — Add `mission-status` CLI.** Summarizes active missions and blockers.
- [ ] **P1 — Dashboard Mission Board.** Cards for active missions: goal, owner, status, blockers, acceptance progress.
- [ ] **P1 — Task Kanban.** Columns: `Queued`, `Working`, `Review`, `Blocked`, `Needs Human`, `Done`.
- [ ] **P1 — Human Decision Queue.** Dedicated queue for decisions that need DomeSs.
- [ ] **P2 — Mission timeline.** Messages, commits, tests, screenshots, deploys, restarts in one chronological view.
- [ ] **P2 — Mission final report generator.** One click generates concise Telegram-ready summary.
- [ ] **P2 — Mission resume prompt.** Restarted agent gets mission context, last task, blockers, next action.
- [ ] **P3 — Cross-project campaigns.** Example: `WC2026 launch` spanning `tenis_bet`, `agent`, nginx, Telegram bot.

---

## 3. Dashboard UX TODO

### 3.1 Operator home

- [ ] **P1 — Today view.** Show active missions, blockers, human decisions, commits, failed tests, deployments.
- [ ] **P1 — Needs DomeSs panel.** All questions requiring human answer with buttons (`Approve A`, `Approve B`, `More info`, `Defer`).
- [ ] **P1 — Global pool search.** Search messages, missions, tasks, audit logs, project files, commits.
- [ ] **P1 — One-click context bundle.** Generate/send bundle with goal, git status, recent IPC, pane tail, tests, blockers.
- [ ] **P2 — Mobile operator mode.** Single-column UI optimized for phone; no raw terminal by default.
- [ ] **P2 — Workspace presets per project.** Saved layouts for `tenis_bet`, `diginew`, `agent`, etc.
- [ ] **P2 — Command palette extensions.** `Create mission`, `Ask status`, `Generate bundle`, `Open decision queue`, `Run doctor`.

### 3.2 Agent detail

- [ ] **P1 — Agent identity card v2.** Show exact pane, command, cwd, uptime, last output age, last IPC read, current task.
- [ ] **P1 — Agent health score.** Derived from unread age, idle age, process match, stuck warnings, recent failures.
- [ ] **P1 — Agent action toolbar.** `Nudge`, `Ask status`, `Send context`, `Open terminal`, `Restart`, `Abort task`.
- [ ] **P2 — Agent scorecards.** 24h stats: tasks done, stuck count, failed commands, avg response, reviews performed.
- [ ] **P2 — Agent transcript summary.** Summarize last N pane lines + messages into short state.

### 3.3 Audit/log UX

- [ ] **P1 — Audit detail drawer.** Click row to view pretty JSON and related messages/actions.
- [ ] **P1 — Audit filters.** Pool, action, success/fail, time window, actor, target agent.
- [ ] **P2 — Audit replay view.** Reconstruct what happened around an incident/restart.
- [ ] **P2 — Export audit bundle.** Download JSON/Markdown for postmortem.

---

## 4. Automation + Stuck Detection TODO

- [ ] **P1 — Stuck detector v2.** Combine pane output age, unread age, process state, current task, git changes, and last command.
- [ ] **P1 — Auto-triage button.** Generate bundle: pane tail, inbox tail, registry, recent audit, git status, recommended action.
- [ ] **P1 — SLA alerts.** Alert if unread > threshold, working too long, pane shell instead of agent, or no heartbeat.
- [ ] **P1 — Telegram alert integration.** Send compact alerts to DomeSs with action buttons.
- [ ] **P2 — Auto nudge policy.** After N minutes stuck, send polite status request; after M minutes escalate to ORCH/human.
- [ ] **P2 — Auto-resume after restart.** When agent process restarts, send resume context and unread task summary.
- [ ] **P2 — Health cron.** Periodic `pool-doctor` report; silent when healthy, alert on actionable issues only.
- [ ] **P2 — Incident postmortem generator.** When stuck/restart happens, generate `docs/postmortems/YYYY-MM-DD-incident.md`.

---

## 5. Project/Repo Workflow TODO

- [ ] **P1 — Project command registry.** Per project define lint/test/build/smoke/deploy commands in `.pool/project.json` or registry.
- [ ] **P1 — Dashboard run buttons.** Run allowed project commands and stream output to dashboard/audit.
- [ ] **P1 — Git dirty watcher.** Alert if agent leaves uncommitted changes too long.
- [ ] **P1 — Changelog reminder.** For repos requiring changelog (`tenis_bet`), warn before DONE if changelog not touched.
- [ ] **P1 — Branch/ahead/behind panel.** Show branch, remote, unpushed commits, dirty files.
- [ ] **P2 — Test result ingestion.** Agents report `test.result` IPC messages; dashboard shows pass/fail trends.
- [ ] **P2 — CI/Gitea integration.** Show PR/commit/check status from self-hosted Gitea.
- [ ] **P2 — Secret scanner before DONE.** Scan changed files for tokens/private keys/env leaks.
- [ ] **P2 — Release checklist templates.** Per project: build, smoke, backup, deploy, rollback, final summary.

---

## 6. Telegram / Remote Control TODO

- [ ] **P1 — Telegram `/pools`.** Show active pools, agents, stuck warnings, unread counts.
- [ ] **P1 — Telegram `/pool <name> status`.** Compact pool summary.
- [ ] **P1 — Telegram `/mission list` and `/mission <id> status`.** Mission overview from phone.
- [ ] **P1 — Telegram decision buttons.** Inline buttons for Human Decision Queue.
- [ ] **P1 — Telegram context bundle.** `/pool bet bundle` sends last messages + pane tail + blockers.
- [ ] **P2 — Telegram safe nudge.** `/pool bet nudge CX "status?"` with confirmation for risky targets.
- [ ] **P2 — Telegram create mission.** `/mission create <project> <goal>`.
- [ ] **P2 — Telegram deploy guard.** Deploy/restart commands require typed or button confirmation + audit.
- [ ] **P3 — Multi-platform gateway policy.** Telegram/Discord/other channels map to permissions and allowed pools.

---

## 7. Node Gateway / OpenClaw TODO

- [ ] **P1 — Node dependency lock + `npm ci` docs.** Commit lockfile and make tests reproducible.
- [ ] **P1 — Gateway capability registry.** Node advertises available pools/actions/permissions.
- [ ] **P1 — Gateway heartbeat health.** Dashboard shows gateway connected/stale/disconnected.
- [ ] **P2 — Remote command allowlist.** Only specific command types from gateway; no raw tmux write by default.
- [ ] **P2 — Gateway event stream.** Stream task/status/stuck events to remote admin.
- [ ] **P2 — Backpressure/rate limiting.** Prevent alert floods and message loops.
- [ ] **P3 — Multi-machine pool federation.** One dashboard/gateway sees pools across VPS/workstations.

---

## 8. Security TODO

- [ ] **P1 — Dashboard auth hardening.** Require token for non-loopback; warn loudly on tokenless loopback; support session expiry.
- [ ] **P1 — CSRF protection for write endpoints.** Especially restart/send/terminal actions.
- [ ] **P1 — Terminal write audit.** Record target, length, actor, not raw secrets.
- [ ] **P1 — Action allowlist.** Dashboard cannot execute arbitrary shell commands.
- [ ] **P2 — Role-based access.** Viewer/operator/admin roles.
- [ ] **P2 — Read-only public mode.** Safe external view without terminal write or secrets.
- [ ] **P2 — Secrets redaction.** Redact tokens/API keys from pane captures, bundles, audit details.
- [ ] **P2 — Security self-test.** Checks public bind + missing token, dangerous defaults, world-writable IPC dirs.

---

## 9. Testing / Quality TODO

- [ ] **P1 — Dashboard browser regression tests.** Cover pool select, modal focus, audit scroll, terminal selector mapping.
- [ ] **P1 — Bash script tests.** Shellcheck + bats or lightweight temp-dir integration tests for `ipc-*` and `pool-*` scripts.
- [ ] **P1 — Fixture registries.** Include v1, v2, multi-session, corrupt, missing-pane fixtures.
- [ ] **P1 — `make test` green.** Dashboard + Node + script syntax checks.
- [ ] **P2 — Self-test endpoint.** `/api/self-test` checks runtime mapping and deps.
- [ ] **P2 — Snapshot tests for generated bundles.** Avoid breaking Telegram/Markdown summaries.
- [ ] **P2 — Load test for large logs.** Ensure dashboard handles 10k+ messages without freezing.

---

## 10. Bigger Future Ideas

- [ ] **P2 — Agent App Store / skill launcher.** Buttons: Code Review, Browser QA, Deploy, Docs Writer, Debug Incident, Build Release, Create Plan.
- [ ] **P2 — Autonomous review loop.** CC implements, CX reviews, ORCH verifies, human only gets decision points.
- [ ] **P2 — Pool snapshot/export.** One file containing registry, messages, pane tails, audit, git status.
- [ ] **P3 — Agent simulation mode.** Test IPC flows with fake agents before real tmux agents.
- [ ] **P3 — Policy engine.** Declarative rules: who can do what, when to escalate, what requires human approval.
- [ ] **P3 — Persistent task database.** Move mission/task metadata from raw JSONL into SQLite/Postgres while keeping JSONL as audit log.
- [ ] **P3 — Voice/operator mode.** Speak a command to phone, get summarized pool status/audio response.
- [ ] **P3 — Cross-project dependency graph.** Shows which missions block others across `tenis_bet`, `diginew`, `agent`, infrastructure.

---

## Suggested Implementation Waves

### Wave A — Safety foundation

- [ ] Fix terminal pane mapping.
- [ ] Full pane identity display.
- [ ] Safe terminal write mode.
- [ ] Typed destructive confirmations.
- [ ] `pool-dashboard status` fix.
- [ ] `pool-upgrade` + `pool-doctor`.

### Wave B — Mission control MVP

- [ ] Mission model.
- [ ] Task model.
- [ ] Mission board.
- [ ] Human Decision Queue.
- [ ] Context bundle generator.
- [ ] Telegram `/pools` + `/mission status`.

### Wave C — Automation

- [ ] Stuck detector v2.
- [ ] Auto-triage bundle.
- [ ] SLA alerts.
- [ ] Auto-resume after restart.
- [ ] Project command registry.

### Wave D — Scale + polish

- [ ] Search across all pools/projects.
- [ ] Audit replay/detail drawer.
- [ ] Mobile operator mode.
- [ ] Gateway federation.
- [ ] Policy engine.

---

## First CC Task Recommendation

Start with Wave A. Do not begin new autonomy features until pane mapping, dashboard status, and safe script upgrade are fixed and tested.

Recommended first prompt for CC:

```text
Read /root/projekty/agent/docs/TODO_ROADMAP.md, docs/plans/2026-05-13-control-plane-hardening.md, and docs/qa/2026-05-13-dashboard-dogfood.md. Implement Wave A task 1: fix dashboard terminal/pane mapping for multi-session pools. Add regression tests with a registry where ORCH lives in pool-bet-orch:1.1 while CC lives in pool-bet:1.1. Do not restart live pools. Commit and push when tests pass.
```
