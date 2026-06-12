# Agent Work Lens + Intervention Queue

Status: planned (2026-05-11). Authors: ORCH + CX (codex). Implementor: CC.

## Why

Operating pools autonomously is currently blind: ORCH sees IPC messages and audit
log entries, but cannot tell what a given agent is *actively* doing (which file,
which command, last test result, where it is stuck). Intervention is also
ad-hoc — operators hand-type recovery prompts, restart agents from terminal, or
Ctrl-C into a pane. Two coupled features close the gap:

- **Work Lens** — read-only "what is this agent doing right now?" drawer.
- **Intervention Queue** — structured retry / skip / abort / re-prompt actions
  with audit trail, replacing free-text recovery messages.

## Scope

### In
- New backend endpoint `GET /api/pool/<pool>/agent/<agent>/work-context`
  (auth required) aggregating pane tail, git status/diff, recent IPC, last test
  command, cwd.
- New backend endpoint `POST /api/pool/<pool>/agent/<agent>/intervene`
  (auth required) accepting `{action, reason, prompt?}`, writing audit, and
  performing the action via existing IPC / tmux primitives.
- Frontend Work Lens drawer launched from the agent row inside the existing
  selected-pool detail (no new top-level navigation).
- Frontend Intervention modal triggered from the Work Lens drawer and from the
  existing stuck panel rows.

### Out
- Cross-pool task board, autonomy contract monitor, replay timeline
  (separate proposals; see `docs/plans/` future work).
- Per-agent UI thresholds for stale/frozen badges (hardcoded for v1).
- Inference of cwd from pane scrollback or `lsof`. If registry lacks `cwd`,
  surface `null` and document follow-up.
- Structured test-result parsing. v1 surfaces `last_test_command` only.

## Design

### Backend: `/api/pool/<pool>/agent/<agent>/work-context`

Request: `GET` with cookie or bearer auth.

Response shape:
```
{
  "pool": "agent",
  "agent": "CC",
  "pane": "pool-agent:1.1",
  "cwd": null | "/root/projekty/agent",
  "pane_tail": "…120 lines, ANSI stripped…",
  "git_status": "M dashboard/server.py\\n?? foo.txt",
  "git_diff_stat": " dashboard/server.py | 12 +++--",
  "recent_ipc": [
    {"ts": "...", "from": "CX", "type": "task", "body": "..."},
    ...
  ],
  "last_test_command": "python3 -m pytest dashboard/" | null,
  "stale": "active" | "stale" | "frozen",
  "fetched_at": "2026-05-11T22:34:00+02:00"
}
```

Implementation notes:
- `pane_tail` via `tmux capture-pane -p -S -120 -t <pane>`, then strip
  ANSI escapes (regex). 120 lines is a deliberate cap.
- `git_status` and `git_diff_stat` are `git -C <cwd> status --short` and
  `git -C <cwd> diff --stat`. If `cwd` is null, both fields are `null`.
- `recent_ipc` = last 10 messages where `to == agent` from
  `inbox-<agent>.jsonl` (peek, no ACK).
- `last_test_command` is the most recent line in `pane_tail` matching
  `\b(pytest|npm test|node --test|python3 -m unittest|cargo test|go test)\b`,
  or `null`.
- `stale`: derived from the newest `recent_ipc` ts and the pane tail's last
  non-empty line timestamp if visible. Default thresholds: < 5 min = active,
  < 15 min = stale, otherwise frozen.

### Backend: `/api/pool/<pool>/agent/<agent>/intervene`

Request: `POST` with body
```
{"action": "retry" | "skip" | "abort" | "reprompt",
 "reason": "<operator-supplied free text, max 500>",
 "prompt": "<optional, only for reprompt>"}
```

Behavior per action:
- `retry`: re-send the newest pending `task` message addressed to this agent
  (verbatim body) via `ipc-send` from `ORCH`. If no pending task, return 400.
- `skip`: send a fresh `message` from `ORCH` containing `SKIP: <reason>` plus
  any unanswered task IDs. No tmux side-effect.
- `abort`: send `Ctrl+C` to the agent's pane (`tmux send-keys -t <pane> C-c`)
  twice with a 200 ms pause, no Enter. Requires `confirm=true` query param.
- `reprompt`: send a fresh `message` with body = `prompt` (must be non-empty).

Every path calls `audit_write("dashboard.intervene", pool, success=…,
extra={"agent": agent, "action": action, "reason_len": len(reason)})`.
Never log the prompt body raw.

### Frontend: Work Lens drawer

- Trigger: new "Lens" button per agent row inside the pool detail (next to the
  existing Restart button).
- Drawer is the same kind of right-side overlay as the existing Audit modal,
  but scoped per agent. Sections: header (agent, pane, cwd, stale badge),
  pane tail (`<pre>`, monospace, scroll), Git delta, Recent IPC list, Last
  test command line.
- Auto-refresh every 10 s while open via `apiFetch`. Stop on close.
- Footer has buttons: `Retry`, `Skip`, `Abort`, `Re-prompt` — each opens the
  Intervention modal.

### Frontend: Intervention modal

- One modal handles all four actions. Title and body vary per action.
- Common fields: reason textarea (required), confirm checkbox.
- `reprompt`: extra prompt textarea pre-filled with the most recent unanswered
  task body (fetched from the same `work-context` payload, `recent_ipc`).
- `abort`: shows the latest 30 lines of pane tail and requires a second
  confirm checkbox.
- Submit via `apiFetch POST /api/pool/.../intervene`. On 2xx, toast success and
  close drawer. On error, surface the server message inline.

## Files to touch

- `dashboard/server.py` — endpoints, helpers, audit hooks, registry pane
  resolution reuse.
- `dashboard/templates/index.html` — drawer, modal, agent-row Lens button,
  apiFetch wiring.
- `dashboard/test_server_work_lens.py` (new) — unit tests for both endpoints
  (validation, audit, error paths). Only if tests are small; otherwise extend
  an existing test file.

## Implementation steps

Each step ≤ 2 files, 1 commit, push, DONE with commit hash. Validate
between steps.

1. **Backend Work Lens endpoint + tests.** Implement
   `GET /api/pool/<pool>/agent/<agent>/work-context` with helpers
   (`strip_ansi`, `read_recent_ipc`, `detect_last_test_cmd`,
   `compute_stale_state`). Add tests for: 200 happy path with mocked tmux/git,
   404 unknown pool/agent, 401 unauthenticated. Files: `dashboard/server.py`,
   `dashboard/test_server_work_lens.py`.
2. **Frontend Work Lens drawer.** Add Lens button to agent rows and the
   right-side drawer with auto-refresh via `apiFetch`. No intervention
   actions yet — Skip/Retry/Abort/Re-prompt buttons render disabled.
   File: `dashboard/templates/index.html`.
3. **Backend Intervention endpoint + audit.** Implement
   `POST /api/pool/<pool>/agent/<agent>/intervene` with action dispatch, audit
   hooks, and helpers (`find_pending_task`, `send_intervention_message`).
   Extend tests in `dashboard/test_server_work_lens.py`. Files:
   `dashboard/server.py`, `dashboard/test_server_work_lens.py`.
4. **Frontend Intervention modal.** Implement modal, enable Lens drawer
   buttons, wire reason/prompt fields, abort double-confirm + pane tail
   preview. File: `dashboard/templates/index.html`.
5. **Polish.** Stale/frozen badge in Lens header and on agent rows. Error
   states for `work-context` (missing cwd, no pane). Optional keyboard
   shortcut (`l` to open Lens for currently focused agent). File:
   `dashboard/templates/index.html` (and `dashboard/server.py` only if a
   bugfix surfaces).

## Validation

- After each step: `python3 -m pytest dashboard/` must be green.
- Manual: open dashboard, click Lens on ORCH agent — see pane tail, recent IPC.
- Manual: trigger Reprompt on a fake stuck agent (or self), confirm message
  appears in target agent inbox and `dashboard-audit.log`.
- Manual: trigger Abort on an idle test pane (do **not** target an agent
  mid-edit); confirm Ctrl+C fires and audit records action.

## Out of scope / next slice

- Adding `cwd` to the per-pool registry on agent start (separate small slice
  in `scripts/` and `dashboard/server.py:start_pool` paths).
- Replay timeline that consumes Work Lens snapshots over time.
- Cross-pool intervention board (one place to see all stuck agents across
  pools).
- Per-user customisation of stale thresholds.

## Open items / alternatives

- If pane tail without cwd-derived git stats turns out to be the most useful
  field, step 1 can short-circuit and stop computing git data when `cwd` is
  null — but the JSON shape stays the same (fields become `null`).
- `Skip` semantics are weak in v1; if it ends up never used, consider
  dropping the button in a follow-up rather than keeping a no-op control.
