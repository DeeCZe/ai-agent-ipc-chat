# Agent Control Plane Hardening Implementation Plan

> **For Hermes/CC:** Use `subagent-driven-development` only if the implementation is split across multiple agents. Otherwise implement task-by-task in one CC session. Do not restart or overwrite live pools until the dry-run checks explicitly pass.

**Goal:** Stabilize `/root/projekty/agent` so the installed control-plane scripts, dashboard, tests, and operator UX are reproducible and safe to use for production agent pools.

**Architecture:** Keep the existing three-layer architecture: Bash IPC scripts, Flask dashboard, and optional Node `pool-node` gateway. The plan focuses on reproducibility, script upgrade safety, dashboard status correctness, safer subprocess usage, and a few operator features that reduce manual debugging.

**Tech Stack:** Bash, tmux, Python 3 + Flask/flask-sock/pytest, Node.js `node:test`, WebSocket `ws`, chokidar, JSONL file IPC.

---

## Current Findings From 2026-05-13 Inspection

Observed from `/root/projekty/agent`:

- Repo is `Dual AI Admin IPC` version `2.1.0` with Bash scripts, Flask dashboard, Node gateway, docs and dashboard tests.
- Live tmux sessions exist: `pool-agents`, `pool-bet`, `pool-bet-orch`, `pool-diginew`, `pool-tenis_bet`, plus `mart`.
- `pool-status --json` works and detects active pools.
- Dashboard process is running on `127.0.0.1:18793` and `GET /api/health` responds.
- `pool-dashboard status` incorrectly reports `Dashboard is not running` while the process is actually listening on `127.0.0.1:18793`.
- Installed scripts under `/home/domess/bin` differ from repo scripts for:
  - `ipc-read`
  - `pool-auto-start`
  - `pool-dashboard`
  - `pool-env`
  - `pool-test`
  - `pool-watch`
  - `pool-watcher`
- Some installed versions are older/less safe than repo versions. Example: installed `pool-dashboard` defaults to `0.0.0.0`, while repo defaults to `127.0.0.1`; installed `pool-watcher` still has `2>>1` typo patterns.
- Python dashboard tests fail because Python dependencies are not declared/installed: `flask`, `flask_sock` missing.
- Node tests partly run but fail on `Cannot find module 'ws'`, meaning `node/npm install` bootstrap is missing.
- There is no root `requirements*.txt` or `pyproject.toml`.
- `dashboard/server.py` still has at least one `shell=True` call in `send_message()`.

---

## Safety Rules For CC

1. **Do not kill/restart live tmux sessions by default.** Only run status and read-only checks unless explicitly asked.
2. **Back up `/home/domess/bin` before replacing scripts.** Use timestamped backup directory.
3. **Prefer dry-run first.** Any command that changes installed scripts must have `--dry-run` output.
4. **Do not expose dashboard publicly without token.** Preserve loopback-by-default behavior.
5. **Do not commit runtime IPC data.** `ipc/`, logs, inboxes, and `.lock` stay ignored.
6. **Commit after logical slices.** Follow repo style: changelog entry under `[Unreleased]` for non-trivial changes.

---

## Acceptance Criteria

Hard gates:

- `python -m pytest -q dashboard` passes in a documented local venv.
- `cd node && npm test` passes after documented install.
- `pool-dashboard status` correctly detects the already-running dashboard by PID file OR by process/port fallback.
- `scripts/pool-dashboard` default host remains `127.0.0.1`; `--public` requires token.
- A new `pool-upgrade` command can show diffs and install repo scripts into `/home/domess/bin` with backups.
- `pool-upgrade --dry-run` reports all differing scripts without modifying anything.
- `pool-upgrade --apply` backs up changed installed scripts and copies repo scripts with executable mode.
- `dashboard/server.py` has no `shell=True` in `send_message()`.
- `pool-status --json` still works after upgrade.

Soft targets:

- Add `make doctor`, `make test`, `make install-local` shortcuts.
- Add a small dashboard/operator feature: `/api/upgrade/status` read-only endpoint or CLI `pool-doctor` summary.
- Improve docs so a fresh machine can reproduce tests and local install.

---

## Task 1: Add Python dashboard dependency manifest

**Objective:** Make dashboard tests reproducible without guessing dependencies.

**Files:**
- Create: `requirements-dashboard.txt`
- Modify: `README.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `CHANGELOG.md`

**Steps:**

1. Create `requirements-dashboard.txt`:

```txt
flask>=3.0,<4
flask-sock>=0.7,<1
pytest>=8,<9
```

2. Add README testing section:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dashboard.txt
python -m pytest -q dashboard
```

3. Add the same to `docs/OPERATIONS.md` under prerequisites/testing.

4. Run:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dashboard.txt
python -m pytest -q dashboard
```

Expected: dashboard tests import Flask successfully. If tests fail for real code issues after dependencies are installed, keep the failure output and fix in later tasks.

5. Update `CHANGELOG.md` under `[Unreleased]` with a `### Added` bullet for `requirements-dashboard.txt`.

6. Commit:

```bash
git add requirements-dashboard.txt README.md docs/OPERATIONS.md CHANGELOG.md
git commit -m "build(dashboard): declare python test dependencies"
```

---

## Task 2: Add root Makefile for common checks

**Objective:** Give CC/human one-command verification and install entrypoints.

**Files:**
- Create: `Makefile`
- Modify: `README.md`
- Modify: `CHANGELOG.md`

**Implementation:**

```makefile
.PHONY: help test test-dashboard test-node doctor install-local

help:
	@echo "Targets:"
	@echo "  make test            Run dashboard + node tests"
	@echo "  make test-dashboard  Run Python dashboard tests"
	@echo "  make test-node       Run Node pool-node tests"
	@echo "  make doctor          Read-only local health checks"
	@echo "  make install-local   Dry-run script upgrade into ~/bin"

test: test-dashboard test-node

test-dashboard:
	python -m pytest -q dashboard

test-node:
	cd node && npm test

doctor:
	@echo "== commands =="
	@command -v tmux || true
	@command -v jq || true
	@command -v node || true
	@command -v python3 || true
	@echo "== pool status =="
	@pool-status --json 2>/dev/null || pool-status || true
	@echo "== dashboard port =="
	@ss -ltnp 2>/dev/null | grep -E ':(18790|18793)\b' || true

install-local:
	./scripts/pool-upgrade --dry-run
```

**Verification:**

```bash
make doctor
make test-dashboard
cd node && npm install && cd ..
make test-node
```

**Commit:**

```bash
git add Makefile README.md CHANGELOG.md
git commit -m "build: add control-plane make targets"
```

---

## Task 3: Add `scripts/pool-upgrade` with backup + dry-run

**Objective:** Safely synchronize repo scripts into `/home/domess/bin` and prevent drift between source and installed commands.

**Files:**
- Create: `scripts/pool-upgrade`
- Modify: `README.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `CHANGELOG.md`

**CLI contract:**

```bash
pool-upgrade --dry-run          # default, no writes
pool-upgrade --apply            # copy changed scripts into ~/bin with backup
pool-upgrade --install-dir DIR  # override install dir
pool-upgrade --json             # machine-readable report
```

**Behavior:**

- Resolve repo root from script location: `SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)` and `REPO_ROOT=$(cd "$SCRIPT_DIR/.." && pwd)`.
- Compare every executable file in `scripts/` except `CLAUDE.md`.
- SHA256 compare source vs installed target.
- Report statuses: `missing`, `same`, `different`.
- On `--apply`:
  - create backup dir: `${INSTALL_DIR}/.backup-agent-$(date +%Y%m%d_%H%M%S)`
  - copy any existing changed target there
  - copy source to target
  - `chmod +x target`
- Never touch pool runtime files.

**Minimal Bash skeleton:**

```bash
#!/usr/bin/env bash
set -euo pipefail

MODE="dry-run"
INSTALL_DIR="${HOME}/bin"
JSON=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) MODE="dry-run"; shift ;;
    --apply) MODE="apply"; shift ;;
    --install-dir) INSTALL_DIR="${2:?missing dir}"; shift 2 ;;
    --json) JSON=1; shift ;;
    -h|--help) echo "Usage: pool-upgrade [--dry-run|--apply] [--install-dir DIR] [--json]"; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="$INSTALL_DIR/.backup-agent-$(date +%Y%m%d_%H%M%S)"
mkdir -p "$INSTALL_DIR"

status_for() {
  local src="$1" dst="$2"
  [[ -e "$dst" ]] || { echo "missing"; return; }
  local a b
  a=$(sha256sum "$src" | awk '{print $1}')
  b=$(sha256sum "$dst" | awk '{print $1}')
  [[ "$a" == "$b" ]] && echo "same" || echo "different"
}

changed=0
for src in "$REPO_ROOT"/scripts/*; do
  [[ -f "$src" ]] || continue
  [[ "$(basename "$src")" == "CLAUDE.md" ]] && continue
  name="$(basename "$src")"
  dst="$INSTALL_DIR/$name"
  st="$(status_for "$src" "$dst")"
  [[ "$st" == "same" ]] || changed=$((changed + 1))
  if [[ "$JSON" -eq 0 ]]; then
    printf '%-10s %s\n' "$st" "$name"
  fi
  if [[ "$MODE" == "apply" && "$st" != "same" ]]; then
    mkdir -p "$BACKUP_DIR"
    [[ -e "$dst" ]] && cp -p "$dst" "$BACKUP_DIR/$name"
    cp "$src" "$dst"
    chmod +x "$dst"
  fi
done

if [[ "$MODE" == "apply" && -d "$BACKUP_DIR" ]]; then
  echo "Backup: $BACKUP_DIR"
fi
exit 0
```

**Tests:**

Create a temporary install dir and verify no live scripts are touched:

```bash
tmp=$(mktemp -d)
./scripts/pool-upgrade --install-dir "$tmp" --dry-run
./scripts/pool-upgrade --install-dir "$tmp" --apply
./scripts/pool-upgrade --install-dir "$tmp" --dry-run | grep -q '^same'
```

**Live verification, no writes:**

```bash
./scripts/pool-upgrade --dry-run
```

Expected: reports current differences previously observed in `/home/domess/bin`.

**Commit:**

```bash
git add scripts/pool-upgrade README.md docs/OPERATIONS.md CHANGELOG.md
git commit -m "feat(scripts): add safe pool-upgrade command"
```

---

## Task 4: Fix `pool-dashboard status` process detection

**Objective:** Make dashboard status truthful even if PID file is stale/missing.

**Files:**
- Modify: `scripts/pool-dashboard`
- Modify: `CHANGELOG.md`

**Current problem:** `pool-dashboard status` can say not running while `python3 dashboard/server.py` is listening on `127.0.0.1:18793`.

**Implementation requirements:**

- Preserve PID-file check first.
- Add fallback checks:
  1. `pgrep -f "dashboard/server.py"`
  2. `ss -ltnp | grep ":${PORT}"`
- If fallback finds process, print a warning that PID file is missing/stale and return success.
- `stop` should also fallback to process match only if PID file is absent, but ask/print explicit target; do not kill unrelated Python processes.

**Suggested function:**

```bash
find_dashboard_pids() {
  pgrep -f "python3 .*dashboard/server.py|python .*dashboard/server.py" 2>/dev/null || true
}
```

**Verification:**

```bash
pool-dashboard status
ss -ltnp | grep ':18793' || true
```

If dashboard is running, both must agree.

**Commit:**

```bash
git add scripts/pool-dashboard CHANGELOG.md
git commit -m "fix(dashboard): detect running server without pidfile"
```

---

## Task 5: Remove `shell=True` from dashboard message send path

**Objective:** Reduce command injection and quoting risk in the control-plane dashboard.

**Files:**
- Modify: `dashboard/server.py`
- Modify or create test: `dashboard/test_server_send_message.py`
- Modify: `CHANGELOG.md`

**Current code area:** `dashboard/server.py`, function `send_message(pool_name, target, message, sender="DASHBOARD")`.

**Change:** Replace:

```python
subprocess.run(
    f'pool-msg {target} "{safe_msg}" --from {sender}',
    shell=True, env=env, timeout=5, capture_output=True
)
```

with argv-based call:

```python
subprocess.run(
    ["pool-msg", target, message, "--from", sender],
    env=env,
    timeout=5,
    capture_output=True,
    text=True,
)
```

Remove now-unneeded `safe_msg` escaping.

**Test:** Mock `subprocess.run`, call `send_message()` with message containing quotes, dollar signs, and backticks. Assert the `pool-msg` call receives the exact original message as a single argv element and `shell` is not passed.

Example test shape:

```python
def test_send_message_uses_argv_for_pool_msg(self):
    with patch.object(server, "make_pool_env", return_value={"PATH": os.environ.get("PATH", "")}), \
         patch.object(server, "find_pool_agents", return_value=["CC"]), \
         patch.object(server.subprocess, "run") as mock_run:
        mock_run.return_value.returncode = 0
        assert server.send_message("agent", "CC", 'hello "x" $HOME `cmd`') is True
        pool_msg_calls = [c for c in mock_run.call_args_list if c.args[0][0] == "pool-msg"]
        assert pool_msg_calls
        assert pool_msg_calls[0].args[0] == ["pool-msg", "CC", 'hello "x" $HOME `cmd`', "--from", "DASHBOARD"]
        assert "shell" not in pool_msg_calls[0].kwargs
```

**Verification:**

```bash
python -m pytest -q dashboard/test_server_send_message.py
python -m pytest -q dashboard
```

**Commit:**

```bash
git add dashboard/server.py dashboard/test_server_send_message.py CHANGELOG.md
git commit -m "fix(dashboard): avoid shell for pool message send"
```

---

## Task 6: Add Node bootstrap docs and lockfile

**Objective:** Make `cd node && npm test` reproducible.

**Files:**
- Generate/modify: `node/package-lock.json`
- Modify: `README.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `CHANGELOG.md`

**Steps:**

```bash
cd /root/projekty/agent/node
npm install
npm test
```

Commit `package-lock.json` so dependency versions are reproducible.

**Verification:**

```bash
cd node && npm ci && npm test
```

Expected: all Node tests pass.

**Commit:**

```bash
git add node/package-lock.json README.md docs/OPERATIONS.md CHANGELOG.md
git commit -m "build(node): lock pool-node dependencies"
```

---

## Task 7: Add read-only `pool-doctor` command

**Objective:** Provide one command that summarizes local control-plane health for human/CC.

**Files:**
- Create: `scripts/pool-doctor`
- Modify: `README.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `CHANGELOG.md`

**Command contract:**

```bash
pool-doctor             # human-readable summary
pool-doctor --json      # machine-readable summary
```

**Checks:**

- Required commands: `tmux`, `flock`, `bash`.
- Useful commands: `jq`, `inotifywait`, `node`, `python3`.
- Installed script drift: internally call `pool-upgrade --dry-run --json` if available.
- Dashboard status: call `pool-dashboard status` and port check for `18793`.
- Pool summary: call `pool-status --json` and count pools/unread/stuck if possible.
- Node dependencies: check `node/node_modules/ws` or run `npm ls ws --depth=0` if `node_modules` exists.
- Python dependencies: run `python3 -c 'import flask, flask_sock'`.

**Rules:**

- Read-only only.
- Exit code `0` if healthy, `1` if warnings/errors.
- Never kill/restart anything.

**Verification:**

```bash
./scripts/pool-doctor || true
./scripts/pool-doctor --json | python3 -m json.tool
```

**Commit:**

```bash
git add scripts/pool-doctor README.md docs/OPERATIONS.md CHANGELOG.md
git commit -m "feat(scripts): add read-only pool-doctor"
```

---

## Task 8: Add dashboard upgrade/status endpoint (optional but useful)

**Objective:** Surface script drift and dependency health in the dashboard without allowing writes from the browser.

**Files:**
- Modify: `dashboard/server.py`
- Modify: `dashboard/static/js/app.js`
- Modify: `dashboard/static/css/app.css` if needed
- Modify or create test: `dashboard/test_server_upgrade_status.py`
- Modify: `CHANGELOG.md`

**Backend endpoint:**

```http
GET /api/upgrade/status
```

Returns:

```json
{
  "ok": false,
  "scripts": [
    {"name":"pool-dashboard", "status":"different"},
    {"name":"ipc-send", "status":"same"}
  ],
  "python_deps": {"flask": true, "flask_sock": true},
  "node_deps": {"ws": true, "chokidar": true},
  "message": "7 installed scripts differ from repo"
}
```

**Important:** endpoint is read-only. Do not add browser-triggered upgrade apply in this task.

**Frontend:**

- Add a small badge in header or diagnostics panel: `Upgrade: OK` / `Upgrade: drift`.
- Clicking opens a modal/list of differing scripts.
- Link/copy command: `cd /root/projekty/agent && ./scripts/pool-upgrade --dry-run`.

**Verification:**

```bash
python -m pytest -q dashboard/test_server_upgrade_status.py
curl -fsS http://127.0.0.1:18793/api/upgrade/status | python3 -m json.tool
```

**Commit:**

```bash
git add dashboard/server.py dashboard/static/js/app.js dashboard/static/css/app.css dashboard/test_server_upgrade_status.py CHANGELOG.md
git commit -m "feat(dashboard): show read-only upgrade status"
```

---

## Task 9: Update install/upgrade documentation

**Objective:** Make operator workflow clear for CC and human.

**Files:**
- Modify: `README.md`
- Modify: `docs/OPERATIONS.md`
- Modify: `docs/DEVELOPMENT.md`

**Document:**

- Fresh install:

```bash
./install.sh /path/to/project --with-node
source ~/.bashrc
```

- Developer setup:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dashboard.txt
cd node && npm ci && cd ..
make test
```

- Safe local script upgrade:

```bash
cd /root/projekty/agent
./scripts/pool-upgrade --dry-run
./scripts/pool-upgrade --apply
pool-doctor
```

- Emergency rollback:

```bash
cp /home/domess/bin/.backup-agent-YYYYMMDD_HHMMSS/<script> /home/domess/bin/<script>
chmod +x /home/domess/bin/<script>
```

**Verification:**

```bash
grep -R "pool-upgrade" README.md docs/OPERATIONS.md docs/DEVELOPMENT.md
```

**Commit:**

```bash
git add README.md docs/OPERATIONS.md docs/DEVELOPMENT.md
git commit -m "docs: add control-plane upgrade runbook"
```

---

## Task 10: Final verification and safe apply decision

**Objective:** Prove the repo is healthy, then decide whether to update `/home/domess/bin`.

**Commands:**

```bash
cd /root/projekty/agent
source .venv/bin/activate
make test
make doctor
./scripts/pool-upgrade --dry-run
pool-status --json
curl -fsS http://127.0.0.1:18793/api/health | python3 -m json.tool
```

If and only if dry-run looks correct and human approves, apply:

```bash
./scripts/pool-upgrade --apply
pool-doctor
pool-status --json
```

**Do not auto-apply inside an unattended CC task unless DomeSs explicitly asks for it.**

**Final commit if needed:**

```bash
git status --short
git log --oneline -5
git push
```

---

## Suggested Future Features After Hardening

These are not part of the first hardening sprint, but they are worth backlog items:

1. **Pool task board:** per-pool TODO/status board sourced from JSONL tasks (`queued`, `working`, `blocked`, `done`).
2. **Agent SLA alerts:** notify Telegram when unread task age exceeds threshold or pane output is idle too long.
3. **One-click context bundle to Telegram:** dashboard button sends last N messages + pane tail + git status to configured channel.
4. **Safe command templates:** curated buttons for `status`, `review`, `test`, `summarize`, `handoff` so human does not type repetitive prompts.
5. **Role templates:** `ORCH`, `CC`, `CX`, `RV` presets with different launch commands and instructions.
6. **Pool snapshot/export:** tarball/JSON export of registry + logs + recent pane captures for debugging.
7. **Readonly public dashboard mode:** external web view without write terminal access; useful for phone monitoring.
8. **Systemd user units:** `pool-dashboard` and `pool-node` managed by systemd instead of ad-hoc background PID files.

---

## Handoff Message For CC

CC, implement the hardening in order. Start with dependency manifests and tests, then script upgrade tooling, then dashboard fixes. Do not overwrite `/home/domess/bin` or restart live pools until `pool-upgrade --dry-run`, `make test`, and `pool-doctor` are clean and DomeSs approves apply. Keep commits small and update `CHANGELOG.md` for each logical slice.
