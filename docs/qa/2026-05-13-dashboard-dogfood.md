# Pool Dashboard Dogfood QA — 2026-05-13

**Target:** `http://127.0.0.1:18793`
**Scope:** quick user-style exploratory test of pool selection, messages, audit modal, filters, dual terminal selectors, dashboard health.
**Tester:** Hermes/Koky via browser automation.

---

## Executive Summary

Dashboard is usable for read-only monitoring, but still feels buggy in the exact areas DomeSs suspected: modal overflow, multi-session/pane mapping, hidden modal accessibility, and operational status mismatch.

Observed positives:

- Dashboard loads without JS console errors.
- `/api/health` responds.
- Pool cards render 5 pools.
- Selecting a pool loads messages and pool detail.
- Message grep/filter works, including invalid-regex visual state.
- Audit modal opens and displays real audit rows.
- Dual Terminal layout renders terminal selectors.

Key issues:

1. **High:** Multi-session pool terminal mapping is wrong/ambiguous for `bet / ORCH`.
2. **Medium:** Audit modal content overflows the viewport/modal.
3. **Medium:** `pool-dashboard status` says not running while server is running.
4. **Medium:** Hidden modal inputs remain enabled/focusable in DOM.
5. **Low/UX:** Pool detail displays only `pane 1.1` without session for multi-session agents, making ORCH vs CC confusing.

---

## Tested Flows

### Load dashboard

- Navigated to `http://127.0.0.1:18793`.
- Dashboard title rendered.
- Header showed `5 pools`.
- No browser console errors after initial load.

### Select pool

- Selected `bet / pool-bet`.
- Messages panel changed from empty state to `session:pool-bet · 94/99 msgs`.
- Pool detail loaded metadata, agents, stuck detector, controls.

### Message filter

- Entered invalid regex `/(/` in grep box.
- Input received class `invalid-regex`; no console errors.
- Entered `DASHBOARD`.
- Context changed to `session:pool-bet · grep:DASHBOARD · 19/99 msgs`.

### Audit modal

- Clicked `Audit`.
- Modal opened with `Audit Log`, filters and table rows.
- No console errors.
- Visual issue: table content is too tall and overflows down the modal/viewport.

### Dual Terminal layout

- Switched layout to `Dual Terminal`.
- Terminal panels appeared.
- Selector options include `bet / ORCH`, `bet / CC`, `bet / CX`, etc.
- Bug found: `bet / ORCH` and `bet / CC` both map to `pool-bet|1` in the select options, even though registry says ORCH is `pool-bet-orch:1.1`.

---

## Issues

### QA-001 — Terminal selector maps multi-session ORCH to the wrong tmux session

**Severity:** High
**Category:** Functional / Control-plane safety

**Evidence:**

Registry for `/root/projekty/tenis_bet/ipc/bet/pool-bet.json`:

```json
{"id":"ORCH","type":"claude","pane":"pool-bet-orch:1.1","session":"pool-bet-orch"}
{"id":"CC","type":"claude","pane":"pool-bet:1.1","session":"pool-bet"}
{"id":"CX","type":"codex","pane":"pool-bet:1.2","session":"pool-bet"}
```

Dashboard terminal selector options observed in browser:

```json
[
  {"text":"bet / ORCH", "value":"pool-bet|1"},
  {"text":"bet / CC",   "value":"pool-bet|1"},
  {"text":"bet / CX",   "value":"pool-bet|2"},
  {"text":"bet-orch / CC", "value":"pool-bet-orch|1"}
]
```

**Expected:** `bet / ORCH` should map to `pool-bet-orch|1` or another value derived from the exact registry pane `pool-bet-orch:1.1`.

**Actual:** `bet / ORCH` maps to `pool-bet|1`, same as `bet / CC`.

**Impact:** User may attach to or send keys to the wrong pane. This is high severity because the dashboard has terminal/send controls.

**Likely fix:**

- Ensure `/api/pool/<name>` and `/api/pools` expose each agent's full `pane`, `session`, and `pane_index`.
- Frontend terminal option builder must use `agent.session`/parsed `agent.pane`, not parent pool `session`.
- Add regression test for a registry where one pool contains agents across two tmux sessions.

---

### QA-002 — Audit modal table overflows viewport/modal

**Severity:** Medium
**Category:** Visual / UX

**Steps:**

1. Open dashboard.
2. Click `Audit`.
3. Observe modal.

**Expected:** Modal has bounded height and internal scroll area for the audit table.

**Actual:** Audit table continues far down the page; content is visually cramped and not clearly scroll-contained.

**Suggested fix:**

- `.modal` / audit modal: `max-height: min(80vh, 900px); overflow: hidden;`
- Audit table container: `overflow: auto; max-height: calc(80vh - <header/filter height>);`
- For JSON detail column: use `white-space: pre-wrap`, max width, and optionally expandable row detail.

---

### QA-003 — `pool-dashboard status` does not detect running dashboard

**Severity:** Medium
**Category:** Operations

**Observed from shell:**

```text
pool-dashboard status -> Dashboard is not running
ss -ltnp -> 127.0.0.1:18793 users:(("python3",pid=25527,fd=3))
ps -fp 25527 -> python3 dashboard/server.py
```

**Expected:** Status command should report running when the server is listening, even if PID file is stale/missing.

**Suggested fix:** Already included in hardening plan: fallback to process/port detection.

---

### QA-004 — Hidden modal inputs are still enabled/focusable in DOM

**Severity:** Medium
**Category:** Accessibility / UX

**Observed:** Browser DOM contains inputs from inactive modals (`Create New Pool`, `Send Message`, `Add Agent`, `Remove Agent`, login/audit variants) with `disabled=false` and CSS `visibility: visible`, although their parent overlay is hidden/offscreen.

Examples from DOM inspection:

```json
{"id":"np-project-dir", "placeholder":"/root/projekty/myapp", "disabled":false}
{"id":"modal-message", "placeholder":"Type your message...", "disabled":false}
{"id":"aa-id", "placeholder":"e.g. reviewer", "disabled":false}
{"id":"auth-token-input", "placeholder":"Enter token...", "disabled":false}
```

**Expected:** Inactive modals should be hidden from keyboard/screen readers and not reachable by Tab.

**Suggested fix:**

- Add `aria-hidden="true"` and/or `inert` to inactive modal overlays.
- Toggle `disabled` on modal form fields when modal is closed, or rely on `inert` if browser support is acceptable.
- Add keyboard regression test: Tab order should not enter closed modals.

---

### QA-005 — Pool detail pane display is ambiguous for multi-session pools

**Severity:** Low/Medium
**Category:** UX / Safety

**Observed:** For `bet`, pool detail shows ORCH and CC both as `pane 1.1`, even though ORCH is in `pool-bet-orch:1.1` and CC is in `pool-bet:1.1`.

**Expected:** Display full pane for multi-session agents, e.g.:

- `ORCH — pool-bet-orch:1.1`
- `CC — pool-bet:1.1`
- `CX — pool-bet:1.2`

**Suggested fix:** Show full `agent.pane` whenever there is more than one session in the registry or when pane indexes collide.

---

## Additional Feature Ideas

Prioritized additions beyond the hardening plan:

1. **Command safety layer**
   - Read-only terminal by default.
   - Write terminal requires explicit unlock with short timeout.
   - Dangerous actions (`Restart`, `Interrupt`, `Remove Agent`) require typed confirmation.

2. **Agent task queue panel**
   - Show queued/working/blocked/done tasks from JSONL.
   - Group by pool and agent.
   - One-click `retry`, `skip`, `ask human` actions.

3. **Pane identity verification**
   - For each terminal attach, show `tmux session:pane`, current command, cwd, and last output timestamp.
   - Warn if selected agent registry pane and actual process do not match expected type.

4. **Auto stuck triage**
   - When stuck detector fires, generate a bundle: last 20 messages, pane tail, registry, unread inbox, git status.
   - Offer `Send triage to Telegram` or `Send to ORCH`.

5. **Dashboard self-test page**
   - `/self-test` or `/api/self-test` checks modal focus, terminal mapping, API health, script drift, deps.
   - Good for CC before shipping dashboard changes.

6. **Mobile operator mode**
   - Compact single-column view optimized for Telegram/browser on phone.
   - Big pool cards, no terminal by default, only status/send templates.

7. **Replay/audit detail drawer**
   - Audit rows clickable; open JSON pretty view in side drawer.
   - Filter by `action`, `pool`, `success`, time window.

8. **Workspace presets per project**
   - Different saved dashboard layouts for `tenis_bet`, `diginew`, `agent`, etc.

---

## Recommended CC Fix Order

1. Fix QA-001 terminal mapping first. This is the most dangerous bug.
2. Fix QA-005 at the same time by exposing/displaying full pane/session.
3. Fix QA-003 `pool-dashboard status` from hardening plan.
4. Fix QA-002 audit modal scroll/overflow.
5. Fix QA-004 modal accessibility/inert state.
6. Add self-test coverage so these do not regress.

---

## Verification Commands For CC

```bash
cd /root/projekty/agent
source .venv/bin/activate  # if created by hardening plan
python -m pytest -q dashboard
cd node && npm test
pool-dashboard status
curl -fsS http://127.0.0.1:18793/api/health | python3 -m json.tool
```

Browser checks after fix:

- Select `bet` pool.
- Switch to `Dual Terminal`.
- Verify terminal selector values:
  - `bet / ORCH` -> `pool-bet-orch|1`
  - `bet / CC` -> `pool-bet|1`
  - `bet / CX` -> `pool-bet|2`
- Open `Audit`; table should scroll inside modal.
- Press Tab repeatedly; focus must not enter closed modal inputs.
