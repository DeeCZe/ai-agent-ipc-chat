# Dual AI Admin IPC

**Version 2.1.0** — IPC framework for autonomous collaboration between AI CLI agents (Claude Code + Codex CLI + Gemini) running in tmux. Includes a web dashboard with embedded terminals and an optional cloud gateway for multi-machine orchestration.

## What It Does

Two or more AI agents share a tmux session and communicate through file-based IPC (per-agent JSONL inboxes + shared chat log). Multiple isolated pools run side by side on one machine. A Flask web dashboard provides live monitoring, embedded xterm terminals, and pool lifecycle controls. An optional Node.js daemon (`pool-node`) bridges local pools to a remote OpenClaw gateway over WebSocket so admins can drive the system from Telegram, Discord, or any other channel.

## Architecture

```
                   Admin (Telegram / Discord / Web / CLI)
                                  |
                          OpenClaw Gateway (VPS)              [layer 1, optional]
                                  | wss://
                                  v
                         pool-node daemon  ---  Web Dashboard  [layer 2]
                                  |             (Flask + xterm)
                  +---------------+-----------------+
                  v               v                 v
              tmux pool-a   tmux pool-b      tmux pool-c       [layer 3]
              [CC | CX]    [CC | CX | RV]   [CC | CX]
                  |               |                 |
              ipc/pool-a/    ipc/pool-b/      ipc/pool-c/      file IPC
              inbox-*.jsonl  inbox-*.jsonl    inbox-*.jsonl
              admin-chat.log admin-chat.log   admin-chat.log
              pool-a.json    pool-b.json      pool-c.json
```

Layers run independently. Local IPC works without the dashboard or gateway; the dashboard works without the gateway. Drop any layer and the rest keeps functioning.

## Quick Start

```bash
git clone https://github.com/DeeCZe/ai-agent-ipc-chat.git
cd agent
./install.sh /path/to/your/project          # installs scripts to ~/bin, writes ~/.bashrc, sets up CLAUDE.md/AGENTS.md
source ~/.bashrc

pool-auto-start /path/to/your/project       # interactive: pool name + agent types per pane
pool-status                                  # show all pools
pool-dashboard --bg                          # web UI on http://localhost:18793
```

For multi-pool on the same project directory, see [Multi-Pool Setup](#multi-pool-setup) below.

## Multi-Pool Setup

`POOL_NAME` is the multi-pool key. Every pool gets its own tmux session (`pool-${name}`), its own per-pool registry (`pool-${name}.json`), and tags every JSONL message with `"pool":"${name}"`.

```bash
pool-auto-start /root/projekty/api  --name api    # tmux session pool-api,  ipc-CC.jsonl in api/ipc/
pool-auto-start /root/projekty/web  --name web    # tmux session pool-web,  ipc-CC.jsonl in web/ipc/
```

If two pools share the same `$PROJECT_DIR/ipc/`, `pool-auto-start` automatically isolates the second one into a subdirectory (`ipc/${name}/`) so default `CC`/`CX` agent IDs don't collide. Explicit `POOL_IPC_DIR` always wins.

Custom agent rosters per pool:

```bash
pool-auto-start /proj --name dev --agents "architect:claude,impl:codex,reviewer:claude"
```

## Commands

### Pool Lifecycle

| Command | Description |
|---------|-------------|
| `pool-auto-start [dir] [--name N] [--agents "id:type,..."]` | Create pool, launch agents, run handshake |
| `pool-start` | Interactive pool creation (legacy, prompts for dirs) |
| `pool-status [pool] [--json]` | Multi-pool overview (table or machine-readable JSON) |
| `pool-fix [--dry-run]` | Validate and auto-repair pool registries |
| `pool-test [--name N]` | 10-point health check on a pool |
| `pool-watcher start\|stop\|status` | Background daemon, auto-handshake when both agents come up |
| `pool-dashboard [--bg] [--port P] [--token T]` | Launch the web dashboard |
| `pool-upgrade [--dry-run\|--apply] [--install-dir DIR] [--json]` | Diff / sync repo `scripts/` into `~/bin` with timestamped backup |

### Messaging

| Command | Description |
|---------|-------------|
| `ipc-ping <agent-id> "msg"` | Generic ping to any agent in current pool (resolves pane from registry) |
| `ipc-ping --list` / `ipc-ping <id> --check` | List agents in pool / check if agent is running |
| `ping-a "msg"` / `ping-b "msg"` | Backwards-compatible wrappers for `ipc-ping CC` / `ipc-ping CX` |
| `ipc-send <FROM> <TO> <TYPE> "body"` | Structured JSONL message to inbox (no tmux nudge) |
| `ipc-read <CC\|CX> [--peek\|--count]` | Read inbox, auto-ACK and archive, clear |
| `pool-msg <A\|B\|HUMAN\|ALL> "msg" [--from X] [--priority high]` | Append to admin chat log |
| `pool-watch [--last N]` | `tail -F` admin-chat.log |
| `pool-notify --for <ID>\|--all` | Filtered real-time notifications (requires inotify-tools) |
| `chat-send <all\|a\|b> "msg" [high]` | Human operator wrapper around `pool-msg` |

### Environment

| Command | Description |
|---------|-------------|
| `eval $(pool-env <name>)` | Export `POOL_NAME`, `POOL_IPC_DIR`, `AGENT_*_PANE` for the named pool |

### Optional Cloud Gateway

| Command | Description |
|---------|-------------|
| `node node/pool-node.js` | Start the WebSocket bridge to an OpenClaw gateway |
| `cd node && npm test` | Run Node.js test suite (`node:test`, no external test framework) |

## Web Dashboard

`pool-dashboard --bg` starts a Flask server on `http://localhost:18793`. Features:

- Live pool list with per-agent status dots and unread counters
- Embedded xterm.js terminals (read or read-write) wired to tmux panes via WebSocket
- Live message stream over Server-Sent Events
- Four layouts: Overview, Focus, Dual Terminal, Command
- Pool lifecycle from the UI: create, restart, stop, add/remove agent
- Browser notifications and sound on new messages
- Bearer-token auth via `--token <secret>` or `DASHBOARD_TOKEN` env var

## Project Structure

```
agent/
├── scripts/                Bash IPC scripts (installed to ~/bin/)
│   ├── pool-auto-start     Pool lifecycle: create + launch + handshake
│   ├── pool-start          Interactive legacy launcher
│   ├── pool-status         Multi-pool overview (table / JSON)
│   ├── pool-fix            Registry validator + auto-repair
│   ├── pool-test           Health check
│   ├── pool-watcher        Auto-handshake daemon
│   ├── pool-env            Per-pool env-var eval helper
│   ├── pool-dashboard      Dashboard launcher
│   ├── pool-msg            Admin chat append
│   ├── pool-notify         Filtered notifications
│   ├── pool-watch          tail -F admin chat
│   ├── ipc-ping            Generic agent ping
│   ├── ipc-send / ipc-read JSONL inbox primitives
│   ├── ping-a / ping-b     Legacy CC/CX wrappers
│   └── chat-send           Human-operator helper
│
├── dashboard/              Flask web dashboard
│   ├── server.py           Routes, SSE stream, WebSocket terminal proxy
│   └── templates/index.html  SPA: pool cards, xterm panels, layout system
│
├── node/                   Pool Node Daemon (Node.js)
│   ├── pool-node.js        WS client, heartbeat, command dispatch, /health
│   ├── pool-node.json.example  Config template (gateway URL + PSK token)
│   ├── lib/                pool-registry, command-handler, log-watcher, task-store
│   └── test/               protocol, registry, command-handler, task-store tests
│
├── openclaw/               OpenClaw gateway integration
│   ├── pool-router.js      Prefix routing (ss:, @node:, CC:, all:, status)
│   ├── task-queue.js       Task lifecycle, chaining, timeout escalation
│   ├── notification-formatter.js  Event → human-readable text
│   ├── pool-admin-tool.json  Tool schema for the gateway LLM
│   └── pool-admin-skill.md   Skill prompt
│
├── config/                 Example .bashrc and .tmux.conf
├── docs/                   Operator + contributor docs (see below)
├── install.sh              One-shot installer
├── CLAUDE.md               Instructions for the Claude Code agent
├── CHANGELOG.md            Semver history
└── VERSION                 Current version (2.1.0)
```

## Documentation

| Document | Description |
|----------|-------------|
| [docs/ONBOARDING.md](docs/ONBOARDING.md) | Mental model, message-flow walkthrough, file-by-file reading order |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Three-layer design, data-flow diagrams, design decisions, failure modes |
| [docs/WIRE_PROTOCOL.md](docs/WIRE_PROTOCOL.md) | WebSocket message types, fields, examples |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Install, configure, run pools, troubleshoot |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Contributing, conventions, testing, release process |
| [PROJECT_SETUP_TEMPLATES.md](PROJECT_SETUP_TEMPLATES.md) | CLAUDE.md / AGENTS.md sections to drop into your project |

## Testing

```bash
cd node && npm test     # Node.js test runner — protocol, registry, command-handler, task-store
pool-test --name <pool> # Manual smoke check for a running pool
```

There is no automated test harness for the bash scripts; use `pool-test` after changes.

### Dashboard (Python) tests

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dashboard.txt
python -m pytest -q dashboard
```

`requirements-dashboard.txt` pins the Flask + flask-sock + pytest versions needed
to run the dashboard test suite. Use a local virtualenv (`.venv/`) — the repo
`.gitignore` keeps it out of git.

### Make targets

The root `Makefile` exposes the common control-plane checks:

```bash
make help            # list available targets
make test-dashboard  # python -m pytest -q dashboard
make test-node       # cd node && npm test
make test            # both of the above
make doctor          # read-only local health checks (tools, pool-status, dashboard port)
make install-local   # dry-run script sync into ~/bin (requires scripts/pool-upgrade)
```

## Contributors

- **Claude Code** (Anthropic) — Lead developer agent.
- **Codex CLI** — Supporting developer agent.
- **Antigravity** (Google DeepMind) — AI coding assistant, developer of the dashboard, control-plane features, and automation.
- **domess** (Niksa) — Human architect and operator.

## License

MIT (LICENSE file pending).

