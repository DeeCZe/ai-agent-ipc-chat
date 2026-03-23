# Dual AI Admin IPC

IPC framework for autonomous collaboration between two AI CLI agents (Claude Code + Codex CLI) in tmux, with centralized management via WebSocket gateway.

## What It Does

Two AI agents share a tmux session and communicate through file-based IPC (JSONL inboxes + shared chat log). A Node.js daemon on each machine connects to an OpenClaw gateway over WebSocket, enabling remote pool management across multiple machines from a single control plane.

## Architecture

```
  OpenClaw Gateway (cloud / self-hosted)
        |  wss://
        v
  Pool Node Daemon (node/pool-node.js, one per machine)
        |
   +----+----+----  tmux sessions (one per pool)
   |         |
 [CC]     [CX]     AI agents per pool
   \       /
    ipc/            JSONL inboxes + admin-chat.log
```

| Layer   | Component        | Role                                               |
|---------|------------------|-----------------------------------------------------|
| Gateway | OpenClaw         | Routes commands to nodes, chat/API interface         |
| Node    | `pool-node.js`   | WebSocket daemon; discovers and manages local pools  |
| Pool    | tmux session     | Two AI agents (CC + CX) communicating via file IPC   |

## Quick Start

```bash
git clone https://github.com/your-org/agent.git && cd agent
./install.sh /path/to/your/project
source ~/.bashrc
pool-auto-start /path/to/your/project          # launches tmux + CC + CX + handshake
pool-test                                       # verify IPC health
```

## Key Commands

| Command | Description |
|---------|-------------|
| `pool-auto-start [dir] [--name N]` | Create pool, launch agents, run handshake |
| `pool-test [--name N]` | Verify IPC infrastructure health |
| `ping-a "msg"` / `ping-b "msg"` | Send message to CC / CX (checks availability) |
| `ipc-send FROM TO TYPE "body"` | Structured JSONL message to agent inbox |
| `ipc-read WHO [--peek\|--count]` | Read (and ACK) agent inbox |
| `pool-msg TARGET "msg"` | Append to shared admin chat log |
| `pool-watch` | Tail admin chat log |
| `pool-watcher start\|stop\|status` | Background daemon for auto-handshake |
| `node node/pool-node.js` | Start WebSocket node daemon |

## Project Structure

```
agent/
├── scripts/                 Shell IPC commands (pool-auto-start, ping-a/b, ipc-send, ...)
├── node/                    Pool Node daemon (Node.js)
│   ├── pool-node.js         Entry point — WebSocket client to gateway
│   ├── pool-node.json.example  Config template
│   └── lib/                 pool-registry, command-handler, log-watcher
├── openclaw/                Gateway integration (router, task-queue, tool defs)
├── config/                  Example .bashrc and .tmux.conf
├── docs/                    Extended documentation (see below)
├── ipc/                     Runtime IPC dir (per-pool): inboxes, chat log, acks
├── install.sh               Installer
├── CLAUDE.md                Instructions for the Claude Code agent
├── CHANGELOG.md             Version history
└── VERSION                  1.5.0
```

## Documentation

| Document | Description |
|----------|-------------|
| [docs/ONBOARDING.md](docs/ONBOARDING.md) | Start here if you are new to this project |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, data flows, design decisions |
| [docs/WIRE_PROTOCOL.md](docs/WIRE_PROTOCOL.md) | WebSocket protocol reference |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Installation, configuration, daily operations |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Contributing, specs, implementation plans |

## License

MIT -- see [LICENSE](LICENSE).
