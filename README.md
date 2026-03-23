# Dual AI Admin IPC

![Version](https://img.shields.io/badge/version-1.5.0-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Platform](https://img.shields.io/badge/platform-Linux-lightgrey)

An inter-process communication framework that lets two AI CLI agents -- Claude Code (CC) and Codex CLI (CX) -- collaborate autonomously inside tmux sessions. Version 1.5.0 adds a WebSocket-based Pool Node daemon and OpenClaw gateway integration, enabling centralized management of agent pools across multiple machines from a single control plane.

---

## Architecture

```
                         +-------------------------+
                         |    OpenClaw Gateway      |
                         |  (cloud / self-hosted)   |
                         +-----+----------+--------+
                               |  wss://  |
                   +-----------+          +-----------+
                   |                                  |
          +--------v--------+              +----------v------+
          | Pool Node       |              | Pool Node       |
          | (node daemon)   |              | (node daemon)   |
          | wsl2-niksa      |              | vps-prod        |
          +---+--------+----+              +-----------------+
              |        |
     +--------v--+ +---v--------+
     | pool-myapp| | pool-api   |        ... more pools ...
     | (tmux)    | | (tmux)     |
     | +---+---+ | | +---+---+ |
     | |CC | CX| | | |CC | CX| |
     | +---+---+ | | +---+---+ |
     +-----+-----+ +-----+-----+
           |              |
     Local IPC dir   Local IPC dir
     (JSONL + log)   (JSONL + log)
```

**Three layers:**

| Layer | Component | Role |
|-------|-----------|------|
| Gateway | OpenClaw | Routes commands to nodes, provides chat/API interface |
| Node | `pool-node.js` | WebSocket daemon on each machine; discovers and manages local pools |
| Pool | tmux session | Two AI agents (CC + CX) communicating via file-based IPC |

---

## Features

- **Autonomous agent collaboration** -- CC and CX detect each other and exchange tasks, reviews, and status updates without human intervention.
- **Named pools** -- run multiple isolated pools on one machine (`pool-auto-start --name api`, `pool-auto-start --name frontend`).
- **Structured messaging** -- dual protocol: plain-text admin chat for humans plus JSONL inboxes with ACK tracking for agents.
- **OpenClaw gateway** -- manage all pools across all machines from a single chat interface or API.
- **Task lifecycle** -- create, assign, chain, timeout, and escalate tasks with four autonomy levels.
- **Live log streaming** -- `LogWatcher` pushes inbox and chat changes to the gateway in real time.
- **Prefix routing** -- natural message routing: `mypool: do X`, `CC: review auth`, `@node: status`, `all: deploy`.
- **PSK authentication** -- pre-shared key tokens over `wss://` for production security.
- **Auto-start with handshake** -- `pool-auto-start` creates the tmux session, launches both agents, and initiates the CC-CX handshake automatically.

---

## Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/your-org/agent.git
cd agent

# 2. Install scripts and dependencies
./install.sh /path/to/your/project

# 3. Reload shell environment
source ~/.bashrc

# 4. Start a pool (creates tmux session, launches CC + CX, handshake)
pool-auto-start /path/to/your/project

# 5. Verify everything is running
pool-test
```

After step 4, a tmux session opens with CC in the left pane and CX in the right pane, ready to collaborate.

---

## Named Pools

Run multiple pools on the same machine by providing a `--name`:

```bash
# Start two separate pools
pool-auto-start /projects/api     --name api
pool-auto-start /projects/webapp  --name webapp

# Each gets its own tmux session and IPC directory
#   tmux session: pool-api      IPC: /projects/api/ipc/
#   tmux session: pool-webapp   IPC: /projects/webapp/ipc/

# Attach to a specific pool
tmux attach -t pool-api

# Test a specific pool
pool-test --name api
```

If `--name` is omitted, the pool name is derived from the project directory basename.

---

## OpenClaw Integration

The Pool Node daemon (`node/pool-node.js`) connects your machine to an OpenClaw gateway over WebSocket, letting you manage pools remotely.

### Setup

```bash
# 1. Install Node.js dependencies
cd node && npm install && cd ..

# 2. Create config from example
cp node/pool-node.json.example node/pool-node.json
```

Edit `node/pool-node.json`:

```json
{
  "name": "my-machine",
  "gateway": "wss://your-gateway:18789",
  "token": "generate-with-openssl-rand-hex-32",
  "pools_dir": "/path/to/your/projects",
  "auto_register_pools": true,
  "heartbeat_interval": 30
}
```

```bash
# 3. Start the daemon
node node/pool-node.js

# Or with a custom config path
node node/pool-node.js /etc/pool-node.json
```

The daemon auto-discovers pools by scanning `pools_dir` for directories containing an `ipc/` subdirectory, registers them with the gateway, and begins streaming log updates.

### OpenClaw Tool Definition

The file `openclaw/pool-admin-tool.json` provides a tool schema that OpenClaw LLMs can call directly:

| Tool | Description |
|------|-------------|
| `pool_status` | Get status of one or all pools |
| `pool_start` | Start a pool on a node |
| `pool_stop` | Stop a running pool |
| `agent_send` | Send a message to CC or CX |
| `agent_task` | Assign a task with autonomy level and optional chaining |
| `agent_inbox` | Read an agent's inbox |

---

## Communication Commands

### Shell Scripts

| Command | Direction | Description |
|---------|-----------|-------------|
| `ping-a "msg"` | CX -> CC | Send message to Claude Code (checks availability first) |
| `ping-b "msg"` | CC -> CX | Send message to Codex CLI (checks availability first) |
| `ping-a --check` | -- | Check if CC is running (exit code only) |
| `ping-b --check` | -- | Check if CX is running (exit code only) |
| `ipc-send FROM TO TYPE "body"` | any -> any | Send structured JSONL message to agent inbox |
| `ipc-read WHO` | -- | Read and ACK all messages in an agent's inbox |
| `ipc-read WHO --peek` | -- | Read without acknowledging |
| `ipc-read WHO --count` | -- | Count unread messages |
| `pool-msg TARGET "msg"` | any | Append to shared admin chat log (TARGET: A, B, ALL) |
| `chat-send TARGET "msg"` | human -> agent | Human operator shortcut for pool-msg |
| `pool-auto-start [dir] [--name N]` | -- | Create pool, launch agents, perform handshake |
| `pool-start` | -- | Interactive pool creation (no auto-handshake) |
| `pool-test [--name N]` | -- | Verify IPC infrastructure health |
| `pool-watch` | -- | Tail the admin chat log in real time |
| `pool-watcher start\|stop\|status` | -- | Background daemon: auto-detects agents, sends handshake |
| `pool-notify --for A --last N` | -- | Filtered notifications for an agent |

### Message Routing (OpenClaw)

When using OpenClaw, the `PoolRouter` parses message prefixes:

| Prefix | Example | Routed To |
|--------|---------|-----------|
| `poolname:` | `api: run tests` | Specific pool |
| `CC:` / `CX:` | `CC: review auth` | Specific agent in last-active pool |
| `@nodename:` | `@wsl2: status` | Specific node |
| `all:` | `all: deploy v2` | Broadcast to all pools on all nodes |
| `status` | `status` | Returns status of all pools |
| *(no prefix)* | `run tests` | Last-active pool and node |

---

## Wire Protocol

Communication between Pool Node and OpenClaw Gateway uses JSON messages over WebSocket.

### Message Types (Node -> Gateway)

| Type | Fields | Purpose |
|------|--------|---------|
| `register` | `token`, `node`, `pools`, `version` | Authenticate and announce available pools |
| `heartbeat` | `node`, `ts`, `pools` | Keep-alive with current pool list |
| `response` | `id`, `status`, `data?`, `error?` | Reply to a gateway command |
| `log` | `node`, `pool`, `source`, `entry` | Stream inbox/chat changes in real time |
| `task_signal` | `node`, `pool`, `agent`, `signal`, `summary`, `task_id` | Report WORKING / DONE / BLOCKED |

### Message Types (Gateway -> Node)

| Type | Fields | Purpose |
|------|--------|---------|
| `command` | `id`, `command`, `args` | Execute a pool or agent operation |

### Task Signals

The `LogWatcher` scans incoming messages for status keywords and emits signals automatically:

| Keyword | Signal | Effect |
|---------|--------|--------|
| `WORKING` | `task_signal(WORKING)` | Task is in progress |
| `DONE` | `task_signal(DONE)` | Task completed; triggers chaining if configured |
| `BLOCKED` | `task_signal(BLOCKED)` | Escalates to human operator |

### Autonomy Levels

| Level | Tag | Behavior |
|-------|-----|----------|
| 0 | `[MANUAL]` | Agent waits for explicit human approval |
| 1 | `[CONFIRM]` | Agent proposes action, waits for confirmation |
| 2 | `[AUTO]` | Agent executes autonomously (default) |
| 3 | `[SILENT]` | Agent executes without any notification |

---

## Project Structure

```
agent/
├── README.md                        # Project overview (this file)
├── CHANGELOG.md                     # Version history
├── VERSION                          # Current version (1.5.0)
├── INSTALL.md                       # Detailed installation guide
├── CLAUDE.md                        # Instructions for Claude Code agent
├── install.sh                       # Installer script
│
├── scripts/                         # Shell-based IPC commands
│   ├── pool-auto-start              # Auto-start pool with handshake
│   ├── pool-start                   # Interactive pool start
│   ├── pool-test                    # IPC health check
│   ├── pool-watcher                 # Background auto-communication daemon
│   ├── pool-daemon                  # Legacy daemon (deprecated in v1.5.0)
│   ├── pool-msg                     # Admin chat messaging
│   ├── pool-notify                  # Filtered notifications
│   ├── pool-watch                   # Tail admin chat log
│   ├── ping-a                       # Send message to CC
│   ├── ping-b                       # Send message to CX
│   ├── ipc-send                     # Structured JSONL messaging
│   ├── ipc-read                     # Read inbox with ACK
│   └── chat-send                    # Human operator helper
│
├── node/                            # Pool Node daemon (Node.js)
│   ├── pool-node.js                 # Main daemon entry point
│   ├── pool-node.json.example       # Configuration template
│   ├── package.json                 # Dependencies (ws, chokidar)
│   ├── lib/
│   │   ├── pool-registry.js         # Auto-discovers pools by ipc/ directory
│   │   ├── command-handler.js       # Executes pool/agent commands
│   │   └── log-watcher.js           # Streams file changes to gateway
│   └── test/                        # Unit tests
│
├── openclaw/                        # OpenClaw gateway integration
│   ├── pool-router.js               # Message prefix routing
│   ├── task-queue.js                # Task lifecycle management
│   ├── notification-formatter.js    # Formats events for chat/messaging
│   ├── pool-admin-tool.json         # OpenClaw tool definition
│   └── pool-admin-skill.md          # LLM skill prompt for pool admin
│
├── config/                          # Example configurations
│   ├── .bashrc.example              # Environment variables
│   └── .tmux.conf.example           # tmux layout config
│
├── docs/                            # Extended documentation
│   ├── DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md
│   └── SKILLS.md                    # pool-collab and lead-dev skills
│
└── ipc/                             # IPC runtime directory (per-pool)
    ├── admin-chat.log               # Shared plain-text chat log
    ├── inbox-CC.jsonl               # CC's structured inbox
    ├── inbox-CX.jsonl               # CX's structured inbox
    ├── acks.jsonl                    # Acknowledgement log
    └── archive/                     # Archived daily inboxes
```

---

## Configuration

### Environment Variables

These are written automatically by `install.sh` into `~/.bashrc`:

| Variable | Default | Description |
|----------|---------|-------------|
| `POOL_ADMIN_ID` | `CC` | Identity of the current agent (`CC`, `CX`, `CCM`) |
| `POOL_IPC_DIR` | `<project>/ipc` | Path to the IPC runtime directory |
| `POOL_IPC_LOG` | `<ipc_dir>/admin-chat.log` | Path to the shared admin chat log |
| `POOL_IPC_LOCK` | `<ipc_dir>/.lock` | Lockfile for concurrent write safety |
| `AGENT_A_PANE` | `pool:1.1` | tmux pane target for CC |
| `AGENT_B_PANE` | `pool:1.2` | tmux pane target for CX |

### Pool Node Config (`node/pool-node.json`)

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Unique node identifier |
| `gateway` | string | Gateway WebSocket URL (`wss://host:port`) |
| `token` | string | Pre-shared key for authentication |
| `pools_dir` | string | Parent directory to scan for projects with `ipc/` |
| `auto_register_pools` | boolean | Automatically register discovered pools |
| `heartbeat_interval` | number | Seconds between heartbeat messages |

---

## Security

- **PSK authentication** -- each Pool Node authenticates to the gateway using a pre-shared token sent in the `register` message. Generate one with `openssl rand -hex 32`.
- **Transport encryption** -- production deployments must use `wss://` (WebSocket over TLS). The daemon accepts `ws://` only for local development.
- **No remote code execution** -- the `CommandHandler` maps incoming commands to a fixed set of shell scripts (`pool-auto-start`, `ping-a`, `ping-b`, `ipc-send`, `ipc-read`). Arbitrary command execution is not supported.
- **Message sanitization** -- ping scripts strip newlines and carriage returns to prevent tmux control character injection.
- **Lockfile concurrency** -- writes to shared IPC files use a lockfile to prevent corruption from simultaneous access by CC and CX.

---

## Contributing

1. Fork the repository.
2. Create a feature branch:
   ```bash
   git checkout -b feature/your-feature
   ```
3. Make your changes. Follow the existing patterns:
   - Shell scripts go in `scripts/`, must be `#!/usr/bin/env bash` with `set -euo pipefail`.
   - Node.js modules go in `node/lib/`, export a single class.
   - OpenClaw components go in `openclaw/`.
4. Add tests (Node.js: `node/test/`, run with `npm test`).
5. Update `CHANGELOG.md` under `[Unreleased]`.
6. Commit with a descriptive message:
   ```bash
   git commit -m "feat(scope): description of change"
   ```
7. Open a Pull Request.

---

## License

MIT License -- see [LICENSE](LICENSE) for details.
