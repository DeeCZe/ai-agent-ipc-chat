# Operations Runbook — Dual AI Admin IPC v1.5.0

Single source of truth for installation, configuration, and daily operations.
Replaces INSTALL.md and DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md.

---

## 1. Prerequisites

### Software

| Dependency | Version | Required | Install (Debian/Ubuntu) | Install (macOS) |
|------------|---------|----------|-------------------------|-----------------|
| bash | 4.0+ | **yes** | Ships with OS | `brew install bash` |
| tmux | 2.6+ | **yes** | `sudo apt install tmux` | `brew install tmux` |
| git | 2.x+ | **yes** | `sudo apt install git` | `brew install git` |
| inotify-tools | any | optional | `sudo apt install inotify-tools` | N/A (polling fallback) |
| jq | any | optional | `sudo apt install jq` | `brew install jq` |
| flock | any | **yes** | Ships with `util-linux` | `brew install flock` |
| Node.js | 22+ | for pool-node only | [nodejs.org](https://nodejs.org) or `nvm install 22` | `brew install node` |

### AI Agents (install at least one of each)

| Agent | Role | Install |
|-------|------|---------|
| Claude Code (CC) | Agent A, pane 1.1 | `npm install -g @anthropic-ai/claude-code` |
| Codex CLI (CX) | Agent B, pane 1.2 | `npm install -g @openai/codex` |

### Verify prerequisites

```bash
bash --version | head -1          # GNU bash 4.x+
tmux -V                           # tmux 2.6+
git --version                     # git 2.x+
which inotifywait                 # inotify-tools (optional)
jq --version                      # jq (optional)
which flock                       # flock (required)
node -v                           # v22.x+ (pool-node only)
```

### Dashboard test dependencies (Python)

The Flask dashboard ships with a pytest suite in `dashboard/`. Dependencies are
pinned in `requirements-dashboard.txt`. Use a local virtualenv:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dashboard.txt
python -m pytest -q dashboard
```

`requirements-dashboard.txt` pins `flask`, `flask-sock`, and `pytest`. The
`.venv/` directory is gitignored.

---

## 2. Installation

### Quick install (3 commands)

```bash
git clone <your-remote>/agent.git
cd agent
./install.sh /path/to/your/project
```

After install, reload your shell:

```bash
source ~/.bashrc
```

### Install with pool-node daemon

```bash
./install.sh /path/to/your/project --with-node
```

The `--with-node` flag additionally verifies Node.js 22+, runs `npm install --production`
in the `node/` directory, and creates `node/pool-node.json` from the example template.

### What install.sh does (in order)

1. **Validates dependencies** -- exits if `tmux` is missing; warns on missing `inotifywait`/`jq`.
2. **Copies scripts to `~/bin/`** -- every file under `scripts/` gets `cp`+`chmod +x`.
3. **Creates IPC directory tree** -- `<project>/ipc/{archive,logs}` plus the four data files.
4. **Installs tmux config** -- copies `config/.tmux.conf.example` to `~/.tmux.conf` (backs up existing).
5. **Writes environment block to `~/.bashrc`** -- idempotent: removes old `# === Dual AI Admin IPC ===` block first.
6. **Generates CLAUDE.md and AGENTS.md** -- injects IPC instructions so agents know how to communicate on launch.
7. **Runs a smoke test** -- verifies `pool-auto-start`, `ping-a`, `ping-b` are reachable in PATH.

### Manual installation (for understanding, not recommended)

```bash
# 1. Clone
git clone <your-remote>/agent.git && cd agent

# 2. Scripts
mkdir -p ~/bin
cp scripts/* ~/bin/
chmod +x ~/bin/*

# Ensure PATH includes ~/bin
echo $PATH | tr ':' '\n' | grep "$HOME/bin"
# If empty:
echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc

# 3. IPC directory
PROJECT="/path/to/your/project"
mkdir -p "$PROJECT/ipc/archive" "$PROJECT/ipc/logs"
touch "$PROJECT/ipc/admin-chat.log"
touch "$PROJECT/ipc/inbox-CC.jsonl"
touch "$PROJECT/ipc/inbox-CX.jsonl"
touch "$PROJECT/ipc/acks.jsonl"

# 4. Environment (add to ~/.bashrc)
cat >> ~/.bashrc << 'EOF'
# === Dual AI Admin IPC ===
export POOL_ADMIN_ID="CC"
export POOL_IPC_DIR="/path/to/your/project/ipc"
export POOL_IPC_LOG="$POOL_IPC_DIR/admin-chat.log"
export POOL_IPC_LOCK="$POOL_IPC_DIR/.lock"
export AGENT_A_PANE="pool:1.1"
export AGENT_B_PANE="pool:1.2"
alias pw='pool-watch'
alias pn='pool-notify'
alias pm='pool-msg'
alias pstat='pool-status'
alias pas='pool-auto-start'
# === END IPC ===
EOF
source ~/.bashrc

# 5. tmux config
[[ -f ~/.tmux.conf ]] && cp ~/.tmux.conf ~/.tmux.conf.backup.$(date +%s)
cp config/.tmux.conf.example ~/.tmux.conf
```

---

## 3. Configuration

### Environment variables (~/.bashrc)

| Variable | Default | Description |
|----------|---------|-------------|
| `POOL_ADMIN_ID` | `CC` | Identity of this shell session (CC, CX, HUMAN) |
| `POOL_IPC_DIR` | *(set by install.sh)* | Root IPC directory for the active project |
| `POOL_IPC_LOG` | `$POOL_IPC_DIR/admin-chat.log` | Path to the shared admin chat log |
| `POOL_IPC_LOCK` | `$POOL_IPC_DIR/.lock` | flock file for atomic writes |
| `AGENT_A_PANE` | `pool:1.1` | tmux pane target for CC (Agent A) |
| `AGENT_B_PANE` | `pool:1.2` | tmux pane target for CX (Agent B) |
| `POOL_IPC_FLOCK_WAIT` | `5` | Seconds to wait for flock before failing |
| `POOL_IPC_MAX_BODY_BYTES` | `4096` | Maximum message body size (truncated beyond) |
| `POOL_DAEMON_INTERVAL` | `5` | Poll interval in seconds for pool-daemon |
| `POOL_DAEMON_LOG` | `$POOL_IPC_DIR/pool-daemon.log` | Log path for pool-daemon |

### pool-node.json fields

File location: `node/pool-node.json` (created from `pool-node.json.example`).

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | yes | Unique name for this node (arbitrary, must be unique across your fleet) |
| `gateway` | string | yes | OpenClaw gateway URL. Must be `wss://` for remote hosts. `ws://` allowed only for localhost. |
| `token` | string | yes | Auth token. Generate with `openssl rand -hex 32`. Daemon refuses the placeholder value. |
| `pools_dir` | string | yes | Directory containing projects with `ipc/` subdirectories |
| `auto_register_pools` | bool | no | Auto-discover and register all pools found in `pools_dir` |
| `heartbeat_interval` | int | no | Heartbeat interval in seconds (default: 30) |

Example:

```json
{
  "name": "my-node",
  "gateway": "wss://your-vps:18789",
  "token": "a]1b2c3...64-hex-chars",
  "pools_dir": "/path/to/your/projects",
  "auto_register_pools": true,
  "heartbeat_interval": 30
}
```

### tmux configuration

The installed `~/.tmux.conf` sets:

| Setting | Value | Why |
|---------|-------|-----|
| `escape-time` | 10 | Low ESC delay for responsive input |
| `focus-events` | on | Tool integration |
| `history-limit` | 50000 | AI agents produce large output volumes |
| `mouse` | on | Scroll support |
| `base-index` | 1 | Windows numbered from 1 |
| `pane-base-index` | 1 | Panes numbered from 1 (so `pool:1.1` = first pane) |
| `renumber-windows` | on | Fill gaps after closing windows |

Key bindings:

| Binding | Action |
|---------|--------|
| `Ctrl+H` | Select pane left |
| `Ctrl+L` | Select pane right |
| `Prefix + P` | Toggle pane logging to `~/tmux-logs/` |

### CLAUDE.md / AGENTS.md auto-generation

`install.sh` creates (or appends to) two files in the target project:

- `CLAUDE.md` -- IPC instructions for Claude Code (Agent CC). Tells CC its identity, pane address, how to read inbox, how to respond.
- `AGENTS.md` -- IPC instructions for Codex CLI (Agent CX). Same structure, reversed identities.

Both files use the same communication protocol: `ipc-read`, `ping-a`/`ping-b`, and the ACK/WORKING/DONE/BLOCKED status keywords.

---

## 4. Running Pools

### Starting a named pool

```bash
pool-auto-start /path/to/project --name mypool
```

This creates tmux session `pool-mypool`, starts CC in pane `pool-mypool:1.1` and CX in `pool-mypool:1.2`, waits for initialization, and sends an automatic handshake.

### Starting without a name

```bash
pool-auto-start /path/to/project
```

Derives the pool name from the directory basename: `/path/to/creator` becomes session `pool-creator`.

### Starting multiple pools

```bash
pool-auto-start /path/to/project-alpha --name alpha
pool-auto-start /path/to/project-beta --name beta
```

Each pool gets its own tmux session and its own isolated `ipc/` directory.

### Stopping / restarting pools

```bash
# Stop a specific pool
tmux kill-session -t pool-mypool

# Stop all pools
tmux kill-server

# Restart: pool-auto-start detects existing session, kills it, recreates
pool-auto-start /path/to/project --name mypool
```

### Pool lifecycle commands

| Command | Description |
|---------|-------------|
| `pool-auto-start <dir> [--name N]` | Create pool, launch agents, send handshake (non-interactive) |
| `pool-start` | Interactive pool creation with directory prompts |
| `tmux attach -t pool-<name>` | Attach to a running pool |
| `tmux ls` | List all active tmux sessions (pools) |
| `tmux kill-session -t pool-<name>` | Terminate a pool |
| `pool-watcher start` | Start background watcher daemon (auto-handshake) |
| `pool-watcher stop` | Stop the watcher daemon |
| `pool-watcher status` | Show watcher state and last log entries |
| `pool-watcher restart` | Restart the watcher daemon |
| `pool-test [--name N]` | Run 10-point diagnostic on the pool |

---

## 5. Daily Operations

### Sending messages

#### Admin chat (broadcast, audit trail)

```bash
# To all agents
pool-msg ALL "Daily standup -- what is done?" --from HUMAN

# To a specific agent
pool-msg A "Check deploy status" --from HUMAN

# High priority
pool-msg ALL "STOP -- critical bug found" --from HUMAN --priority high

# Short form (human wrapper)
chat-send all "Hello everyone"
chat-send a "Message for Agent A" high
```

#### Direct ping (agent-to-agent)

```bash
# CC sends to CX
ping-b "CX: review src/auth.ts and reply via ping-a"

# CX sends to CC
ping-a "CC: review complete, 3 issues found. See /tmp/report.md"

# Check if target agent is running before sending
ping-b --check
```

Ping workflow: writes a JSONL message to the target's inbox via `ipc-send`, then nudges the target pane with `tmux send-keys` so the agent sees a notification.

#### Structured JSONL messages

```bash
# Send structured message
ipc-send CC CX message "Check the auth module implementation"
ipc-send CC CX review_request "Review src/auth.ts"
ipc-send CC CX task "Implement unit tests for auth"

# Valid types: message, review_request, review_response, task, ack, question, answer
# Valid agents: CC, CX, CCM, HUMAN, ALL
```

### Reading inbox

```bash
ipc-read CC              # Read all unread, auto-ACK, archive, clear inbox
ipc-read CC --peek       # Read without ACKing or clearing
ipc-read CC --count      # Print count of unread messages
```

### Monitoring

```bash
# Simple tail -F of admin chat
pool-watch
pool-watch --last 50

# Filtered real-time notifications (requires inotify-tools)
pool-notify --for A --last 10
pool-notify --all
pool-notify --all --quiet       # No banner, machine-friendly

# Run the 10-point pool diagnostic
pool-test
pool-test --name mypool
```

### Admin chat (pool-msg, chat-send)

`pool-msg` is the low-level tool. `chat-send` is the human-operator shortcut.

```bash
# pool-msg format:
#   pool-msg <TO> "message" [--priority normal|high] [--from SENDER]
#   TO: A | B | HUMAN | ALL

# chat-send format:
#   chat-send <all|a|b> "message" [high]
```

Messages are atomically appended to `admin-chat.log` under flock. Format:

```
2026-03-23 14:05:12 | HUMAN -> ALL | [high] msg-1711191912-a3f2b1 | STOP -- critical bug
```

---

## 6. Pool Node Daemon

### Configuration

1. Copy the example config:

```bash
cp node/pool-node.json.example node/pool-node.json
```

2. Edit `node/pool-node.json` -- fill in `gateway`, `token`, `pools_dir`, and `name`.

3. Generate a token:

```bash
openssl rand -hex 32
```

4. Set permissions:

```bash
chmod 600 node/pool-node.json
```

### Starting manually

```bash
# Direct execution
node node/pool-node.js

# With custom config path
node node/pool-node.js /path/to/custom-config.json

# Background with nohup
nohup node node/pool-node.js &>> /var/log/pool-node.log &
```

### Running as systemd service

Create `/etc/systemd/system/pool-node.service`:

```ini
[Unit]
Description=Pool Node Daemon (Dual AI Admin IPC)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=YOUR_USER
WorkingDirectory=/path/to/agent/node
ExecStart=/usr/bin/node pool-node.js
Restart=on-failure
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable pool-node
sudo systemctl start pool-node
sudo systemctl status pool-node
```

View logs:

```bash
journalctl -u pool-node -f
```

### Monitoring daemon health

```bash
# Is it running?
ps aux | grep pool-node

# systemd status
sudo systemctl status pool-node

# Active WebSocket connections
ss -tnp | grep node

# Recent logs
journalctl -u pool-node --since "10 min ago"
```

### Reconnect behavior

The daemon implements exponential backoff reconnection:

- Initial delay: 1 second
- Doubles on each failure: 1s, 2s, 4s, 8s, 16s, 32s
- Caps at 60 seconds
- Resets to 1 second on successful connection

On each heartbeat the daemon rescans `pools_dir` and sends updated pool status to the gateway.

---

## 7. Multi-Machine Setup

### Architecture overview

```
  Machine A (workstation)          Machine B (VPS)
  ┌──────────────────────┐        ┌──────────────────────┐
  │  pool-node daemon    │        │  pool-node daemon    │
  │  ├── pool-alpha      │        │  ├── pool-gamma      │
  │  └── pool-beta       │        │  └── pool-delta      │
  └──────────┬───────────┘        └──────────┬───────────┘
             │ wss://                        │ wss://
             └──────────┬────────────────────┘
                        ▼
             ┌─────────────────────┐
             │    OpenClaw Gateway  │
             │    (central server)  │
             └─────────────────────┘
                        ▲
             ┌──────────┴──────────┐
             │ Telegram / Discord   │
             │ / Web dashboard      │
             └──────────────────────┘
```

### Node registration

Each machine runs its own `pool-node` daemon with a unique `name` and `token`.
On startup, the daemon:

1. Scans `pools_dir` for directories containing an `ipc/` subdirectory.
2. Sends a `register` message to the gateway with node name, token, discovered pools, and version.
3. Receives `register_ack` confirming enrollment.
4. Begins sending heartbeats at the configured interval.

### Remote pool management

With OpenClaw connected, you can manage pools from Telegram/Discord:

```
status                              # Global overview of all nodes/pools
ss: CC review auth.ts               # Send task to CC in pool "ss"
@vps-1: how many pools running?     # Query a specific node
all: update dependencies            # Broadcast to all pools on all nodes
```

Commands received over the WebSocket are dispatched locally via the existing IPC scripts (`pool-msg`, `ping-a`, `ping-b`, `pool-auto-start`).

---

## 8. Security

### Token generation

Always generate cryptographically random tokens:

```bash
openssl rand -hex 32
```

The daemon refuses to start if the token is still the placeholder value from the example config.

### Dashboard exposure

The web dashboard (`dashboard/server.py`, launched via `pool-dashboard`) provides full WebSocket terminal access to tmux panes through `/ws/term/<session>/<pane>`. Anyone reaching that endpoint with a valid token can execute commands inside agent shells. Therefore:

- **Default bind is `127.0.0.1`**. Local-only access; safe even without a token.
- **Public exposure requires a token.** `pool-dashboard --public` (or `--host 0.0.0.0`) refuses to start unless `DASHBOARD_TOKEN` (or `--token`) is set. Generate the token with `openssl rand -hex 32`.
- **Never expose `/ws/term` without a token.** Even on a private network, terminate the dashboard behind an authenticated reverse proxy or use SSH tunneling instead of `--public`.
- **Loopback without a token prints a warning** at startup. This is allowed for development convenience, but treat any port-forward / tunnel as a public exposure and add a token before sharing.

### Transport security

| Scenario | Protocol | Allowed |
|----------|----------|---------|
| Remote gateway | `wss://` | **required** |
| localhost dev/test | `ws://` | allowed |
| Remote gateway | `ws://` | **blocked by daemon** |

The daemon validates the gateway URL on startup and exits with an error if `ws://` is used with a non-localhost hostname.

### File permissions

```bash
# pool-node.json contains the auth token
chmod 600 node/pool-node.json

# IPC directory: readable by agents, writable by pool owner
chmod 755 /path/to/project/ipc/
chmod 644 /path/to/project/ipc/*.jsonl
chmod 644 /path/to/project/ipc/*.log
```

### What NOT to do

- **Do not put API keys in admin chat** -- the log is readable by all agents and stored on disk.
- **Do not send tokens via ping** -- messages are stored in tmux input buffer and JSONL inboxes.
- **Do not use `ws://` for remote connections** -- all remote traffic must use `wss://`.
- **Do not share `pool-node.json`** -- it contains the authentication token.
- **Do not commit `pool-node.json` to version control** -- it is in `.gitignore` for a reason.
- **Do not run agents as root in production** -- create a dedicated service user.

---

## 9. Troubleshooting

### Quick diagnostics (run these first)

```bash
# 1. Is tmux running? Are there pool sessions?
tmux ls

# 2. Are the IPC scripts in PATH?
which pool-auto-start ping-a ping-b ipc-send ipc-read

# 3. Are environment variables set?
echo "IPC_DIR=$POOL_IPC_DIR  ADMIN_ID=$POOL_ADMIN_ID"

# 4. Does the IPC directory exist and have data files?
ls -la "$POOL_IPC_DIR"

# 5. What is running in the pool panes?
tmux list-panes -t pool:1 -F '#{pane_index}: #{pane_current_command} (PID #{pane_pid})' 2>/dev/null
```

### Common issues

| # | Symptom | Cause | Fix |
|---|---------|-------|-----|
| 1 | `tmux: command not found` | tmux not installed | `sudo apt install tmux` (Debian) or `brew install tmux` (macOS) |
| 2 | `pool-auto-start: command not found` | `~/bin/` not in PATH | `echo 'export PATH="$HOME/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc` |
| 3 | `Cannot run Claude Code inside Claude Code` | Nested session detected via `CLAUDECODE` env var | `pool-auto-start` handles this by unsetting `CLAUDECODE`. If running manually: `unset CLAUDECODE && claude --dangerously-skip-permissions` |
| 4 | `Permission denied` writing to IPC | Wrong ownership or mode on IPC directory | `chmod 755 $POOL_IPC_DIR && chmod 644 $POOL_IPC_DIR/*.log $POOL_IPC_DIR/*.jsonl` |
| 5 | Messages not appearing in `pool-watch` | Wrong `POOL_IPC_LOG` path, or log file missing | `echo $POOL_IPC_LOG` to verify path; `touch $POOL_IPC_LOG` if missing |
| 6 | `pool-test` reports "Pool session does not exist" | Pool not started yet | `pool-auto-start /path/to/project` |
| 7 | `pool-notify` shows nothing / `inotifywait: command not found` | `inotify-tools` not installed | `sudo apt install inotify-tools`. Fallback: use `pool-watch` (tail-based). |
| 8 | Node.js version too old for pool-node | pool-node requires Node.js 22+ | `nvm install 22 && nvm use 22` or download from [nodejs.org](https://nodejs.org) |
| 9 | `WebSocket connection failed` (pool-node) | Wrong gateway URL, network issue, or firewall | Verify `gateway` in `pool-node.json`; test with `curl -v https://your-vps:18789`; check firewall rules |
| 10 | `[SECURITY] Plain ws:// not allowed` | Using `ws://` with remote hostname | Change `gateway` in `pool-node.json` to `wss://` |
| 11 | `[SECURITY] Default placeholder token detected` | Token was never changed from example | Run `openssl rand -hex 32` and paste into `pool-node.json` |
| 12 | `Error: Lock busy` (pool-msg) | Another process holds the flock, or stale lock | Increase timeout: `export POOL_IPC_FLOCK_WAIT=15`. If persists, check for zombie processes holding the lock. |
| 13 | Agent receives garbled text via ping | Missing `-l` (literal) flag in `tmux send-keys` | Built-in scripts already use `-l`. If sending manually: `tmux send-keys -t pool:1.2 -l "message" && sleep 0.2 && tmux send-keys -t pool:1.2 Enter` |
| 14 | `install.sh` warns "inotifywait not found" | This is a warning, not an error; install continues | Install if you want `pool-notify`: `sudo apt install inotify-tools` |
| 15 | Pings queue up and agent processes them late | Agent is busy running a tool; tmux buffers input | Expected behavior. Messages process when the current operation completes. Do not spam additional pings. |

### Incident response: sensitive data in admin chat

If credentials or secrets were accidentally written to the chat log:

```bash
# 1. Stop all watchers
pkill -f "pool-notify\|pool-watch" 2>/dev/null || true

# 2. Rotate the log
mv "$POOL_IPC_DIR/admin-chat.log" "$POOL_IPC_DIR/archive/incident-$(date +%F-%H%M%S).log"
touch "$POOL_IPC_DIR/admin-chat.log"

# 3. Rotate the exposed credentials immediately
```

---

## 10. Uninstallation

### Step 1: Stop running pools and daemons

```bash
# Kill all pool tmux sessions
tmux kill-server 2>/dev/null || true

# Stop pool-node systemd service (if installed)
sudo systemctl stop pool-node 2>/dev/null || true
sudo systemctl disable pool-node 2>/dev/null || true

# Stop pool-watcher and pool-daemon
pool-watcher stop 2>/dev/null || true
pool-daemon stop 2>/dev/null || true
```

### Step 2: Remove scripts

```bash
rm -f ~/bin/pool-auto-start ~/bin/pool-start ~/bin/pool-msg
rm -f ~/bin/pool-notify ~/bin/pool-watch ~/bin/pool-watcher
rm -f ~/bin/pool-test ~/bin/pool-daemon
rm -f ~/bin/ping-a ~/bin/ping-b
rm -f ~/bin/ipc-send ~/bin/ipc-read ~/bin/chat-send
```

### Step 3: Remove environment block from ~/.bashrc

```bash
sed -i '/# === Dual AI Admin IPC ===/,/# === END IPC ===/d' ~/.bashrc
source ~/.bashrc
```

### Step 4: Remove tmux configuration

```bash
# Restore backup if one exists
ls ~/.tmux.conf.backup.* 2>/dev/null && echo "Backups available"
# cp ~/.tmux.conf.backup.<TIMESTAMP> ~/.tmux.conf

# Or remove entirely
rm -f ~/.tmux.conf
```

### Step 5: Remove IPC data (destructive -- deletes chat history)

```bash
rm -rf /path/to/project/ipc/
```

### Step 6: Remove pool-node

```bash
rm -rf /path/to/agent/node/node_modules/
rm -f /path/to/agent/node/pool-node.json

# Remove systemd unit if installed
sudo rm -f /etc/systemd/system/pool-node.service
sudo systemctl daemon-reload
```

### Step 7: Remove the repository

```bash
rm -rf /path/to/agent/
```

---

## Appendix: Installed Scripts Reference

| Script | Purpose | Key flags |
|--------|---------|-----------|
| `pool-auto-start` | Launch pool with automatic CC-CX handshake | `--name <pool>`, `<project-dir>` |
| `pool-start` | Interactive pool launcher (prompts for dirs) | -- |
| `pool-test` | 10-point pool health check | `--name <pool>` |
| `pool-watch` | `tail -F` on admin chat | `--last N` |
| `pool-notify` | Filtered real-time notifications (inotify) | `--for A\|B\|HUMAN`, `--all`, `--last N`, `--quiet` |
| `pool-msg` | Send message to admin chat | `<TO> "msg" --from X --priority high\|normal` |
| `pool-daemon` | Inbox polling daemon (auto-responds to status) | `start\|stop\|status\|fg` |
| `pool-watcher` | Background agent state monitor + auto-handshake | `start\|stop\|restart\|status` |
| `ping-a` | Send message to CC (Agent A) | `"message"`, `--check` |
| `ping-b` | Send message to CX (Agent B) | `"message"`, `--check` |
| `ipc-send` | Send structured JSONL message | `<FROM> <TO> <TYPE> "body"` |
| `ipc-read` | Read and ACK agent inbox | `<CC\|CX> [--peek\|--count]` |
| `chat-send` | Human operator shortcut for pool-msg | `<all\|a\|b> "msg" [high]` |
| `pool-upgrade` | Diff / sync repo `scripts/` into install dir with backup | `--dry-run\|--apply`, `--install-dir DIR`, `--json` |

### pool-upgrade

`pool-upgrade` keeps the installed `~/bin/` scripts in sync with the repo
`scripts/` directory. The default mode is `--dry-run` (read-only):

```bash
cd /path/to/agent
./scripts/pool-upgrade --dry-run      # diff report, no writes
./scripts/pool-upgrade --apply        # backup + copy changed scripts
./scripts/pool-upgrade --json         # machine-readable report
./scripts/pool-upgrade --install-dir /tmp/test --dry-run
```

`--apply` creates `${INSTALL_DIR}/.backup-agent-YYYYMMDD_HHMMSS/` and copies the
existing installed version of every changed file there before overwriting. To
roll back, copy the file out of that backup directory and `chmod +x` it.

Pool runtime files (`ipc/`, logs, tmux sessions) are never touched.

---

## Appendix: IPC Directory Layout

```
/path/to/project/ipc/
  admin-chat.log          # Shared append-only chat log (admin chat)
  inbox-CC.jsonl          # Structured inbox for Claude Code
  inbox-CX.jsonl          # Structured inbox for Codex CLI
  acks.jsonl              # Delivery acknowledgments
  .lock                   # flock file for atomic writes
  archive/                # Daily archives of processed inboxes
  logs/                   # Operational logs (pool-daemon, etc.)
```

---

*Dual AI Admin IPC v1.5.0 -- Operations Runbook*
