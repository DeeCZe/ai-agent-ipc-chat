# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This repository contains the **Dual AI Admin IPC system** (v1.5.0) for inter-process communication between two AI CLI agents (Claude Code and Codex CLI). The system enables two AI agents running in tmux panes to communicate autonomously via:

1. **Direct pings** -- `tmux send-keys` to inject messages into another agent's terminal input
2. **Admin chat** -- Shared append-only log file for broadcast messages and audit trail
3. **OpenClaw gateway** -- Remote orchestration layer for multi-pool, multi-machine control (v1.5.0)

## Repository Structure

```
.
├── CLAUDE.md                   # This file
├── CHANGELOG.md                # Version history
├── VERSION                     # Current version (1.5.0)
├── install.sh                  # Installation script (--with-node for daemon)
├── README.md                   # Project overview
├── config/                     # Configuration templates
├── ipc/                        # IPC directory template (inboxes, logs)
├── scripts/                    # Bash IPC scripts
│   ├── pool-auto-start         # Auto-start pool with CC-CX handshake (--name support)
│   ├── pool-msg                # Admin chat messaging
│   ├── ipc-send                # Structured JSONL messaging
│   ├── ipc-read                # Read agent inbox with auto-ACK
│   ├── ping-a / ping-b         # Direct ping to agent's pane
│   ├── pool-notify             # Real-time filtered notifications
│   ├── pool-watch              # Simple tail of admin chat
│   ├── pool-start              # Manual pool start (no auto-handshake)
│   ├── pool-test               # Verification script (--name support)
│   ├── pool-watcher            # Background daemon for auto-communication
│   ├── pool-daemon             # DEPRECATED -- use node/pool-node.js
│   └── chat-send               # Human operator helper
├── node/                       # Pool-node daemon (Node.js)
│   ├── pool-node.js            # Main daemon -- WebSocket bridge to OpenClaw
│   ├── pool-node.json.example  # Configuration template
│   ├── package.json            # Dependencies: ws, chokidar
│   ├── lib/
│   │   ├── pool-registry.js    # Auto-discovers and tracks pools
│   │   ├── command-handler.js  # Executes commands via local IPC scripts
│   │   └── log-watcher.js      # Streams inbox/log changes to gateway
│   └── test/                   # Tests (node:test runner)
│       ├── pool-registry.test.js
│       ├── command-handler.test.js
│       └── protocol.test.js
├── openclaw/                   # OpenClaw gateway components
│   ├── pool-admin-tool.json    # Tool definition (JSON schema)
│   ├── pool-admin-skill.md     # LLM skill instructions
│   ├── pool-router.js          # Message prefix routing
│   ├── task-queue.js           # Task lifecycle, chaining, timeouts
│   └── notification-formatter.js  # Formats events for messaging channels
└── docs/
    ├── ARCHITECTURE.md         # Full architecture documentation
    ├── SKILLS.md               # pool-collab and lead-dev skill docs
    ├── WIRE_PROTOCOL.md        # Node-gateway wire protocol spec
    └── superpowers/
        ├── specs/              # Design documents (pre-implementation)
        └── plans/              # Step-by-step implementation plans
```

## High-Level Architecture

### Three-Layer Hybrid System (v1.5.0)

```
Admin (Telegram / Discord / Web / CLI)
        |
        v
OpenClaw Gateway (VPS)         -- Layer 1: routing, task queue, skills
  pool-admin-skill
  pool-router
  task-queue
  notification-formatter
        |  (WebSocket)
        v
pool-node daemon (per machine) -- Layer 2: bridge gateway to local IPC
  pool-registry
  command-handler
  log-watcher
        |
        v
Local IPC (tmux pool)          -- Layer 3: bash scripts, unchanged since v1.0
  ping-a / ping-b
  ipc-send / ipc-read
  admin-chat.log / inbox-*.jsonl
```

### IPC Scripts

Scripts are installed to `~/bin/` by `install.sh`:

| Script | Purpose | Protocol |
|--------|---------|----------|
| `pool-msg` | Admin chat messaging | Text (A/B/HUMAN/ALL) |
| `ipc-send` | Structured inbox messaging | JSONL (CC/CX/CCM) |
| `ipc-read` | Read agent inbox with auto-ACK | JSONL |
| `pool-notify` | Real-time filtered notifications | -- |
| `pool-watch` | Simple tail -F of admin chat | -- |
| `ping-a` / `ping-b` | Direct ping to agent's pane | Hybrid |
| `chat-send` | Human operator helper | Text |
| `pool-auto-start` | Auto-start pool with CC-CX handshake | -- |
| `pool-test` | Verify IPC infrastructure | -- |
| `pool-watcher` | Background daemon for auto-communication | -- |

### Named Pools (v1.5.0)

Pools can be named for multi-pool operation on a single machine:

```bash
# Start a named pool (tmux session: pool-myproject)
pool-auto-start --name myproject /path/to/project

# Test a named pool
pool-test --name myproject

# Default (no --name): derives name from directory basename
pool-auto-start /path/to/myproject   # tmux session: pool-myproject
```

Named pools use isolated tmux sessions (`pool-{name}`) and per-pool environment variables. The pool-node daemon auto-discovers named pools via `PoolRegistry`.

### Pool-Node Daemon

The pool-node daemon (`node/pool-node.js`) bridges the OpenClaw gateway to local IPC:

```bash
# Configure (copy template and edit)
cp node/pool-node.json.example node/pool-node.json

# Start the daemon
cd node && npm start

# Run tests
cd node && npm test
```

The daemon:
- Connects to the OpenClaw gateway via WebSocket
- Registers local pools and sends heartbeats
- Receives commands and executes them via local IPC scripts
- Streams log/inbox changes back to the gateway

### Two Parallel Messaging Systems

**IMPORTANT:** There are TWO parallel messaging systems:

1. **Legacy Text System (A/B agents):**
   - Script: `pool-msg A/B/HUMAN/ALL "message" --from X`
   - Log: `$POOL_IPC_DIR/admin-chat.log`
   - Format: Plain text with timestamps
   - Used by: Human operators, simple broadcasts

2. **Modern JSONL System (CC/CX/CCM agents):**
   - Script: `ipc-send FROM TO TYPE "message"`
   - Inboxes: `$POOL_IPC_DIR/inbox-{CC,CX,CCM}.jsonl`
   - Format: Structured JSONL with ACK tracking
   - Used by: Agent-to-agent collaboration, skills

### Skills for Agent Collaboration

Two skills enable CC-CX collaboration:

| Skill | Pattern | Use When |
|-------|---------|----------|
| `pool-collab` | General collaboration | Task handoff, shared work |
| `lead-dev` | CC leads, CX ideates | CC implements, CX reviews |

See `docs/SKILLS.md` for detailed skill documentation.

## Environment Configuration

Required environment variables (written to `~/.bashrc` by `install.sh`):

```bash
# Agent identity (A/B for legacy, CC/CX/CCM for JSONL)
export POOL_ADMIN_ID="CC"

# IPC paths (set by install.sh based on your project)
export POOL_IPC_DIR="/path/to/project/ipc"
export POOL_IPC_LOG="$POOL_IPC_DIR/admin-chat.log"
export POOL_IPC_LOCK="$POOL_IPC_DIR/.lock"

# tmux pane targets
export AGENT_A_PANE="pool:1.1"   # Target pane for Agent A (CC)
export AGENT_B_PANE="pool:1.2"   # Target pane for Agent B (CX)
```

**Note:** Agents can run in any directory. IPC works as long as `POOL_IPC_*` paths point to a valid IPC directory with proper permissions.

## Common Commands

### Setup (One-time)

```bash
# Install dependencies
apt install tmux inotify-tools

# Create IPC directory (or let install.sh do it)
mkdir -p /path/to/project/ipc/archive
touch /path/to/project/ipc/admin-chat.log

# Create tmux session
tmux new-session -d -s pool -n admin
tmux split-window -h -t pool:admin
```

### Launch Agents

**Agent A (Claude Code) in pane pool:1.1:**
```bash
# Important: Unset CLAUDECODE when launching from within another Claude session
tmux send-keys -t pool:1.1 "cd /your/project && unset CLAUDECODE && claude --dangerously-skip-permissions" Enter
```

**Agent B (Codex CLI) in pane pool:1.2:**
```bash
tmux send-keys -t pool:1.2 "cd /your/project && codex --yolo" Enter
```

**Note:** Agents can work in any directory. The IPC system uses `POOL_IPC_*` environment variables to locate the shared communication directory.

### Daily Operations

#### Legacy Text System (A/B)

```bash
# Send message to other agent via admin chat
pool-msg B "Your message here" --from A
pool-msg ALL "Broadcast message" --from HUMAN --priority high

# Monitor admin chat in real-time
pool-watch

# Filtered notifications (for agent use)
pool-notify --for A --last 10

# Human sends message to all
chat-send all "Hello agents" high
```

#### Modern JSONL System (CC/CX/CCM)

```bash
# Send structured message to CX
ipc-send CC CX message "Check this implementation"

# Request review
ipc-send CC CX review_request "Review src/auth.ts"

# Read your inbox
ipc-read CC              # Read and ACK all messages
ipc-read CC --peek       # Read without ACKing
ipc-read CC --count      # Just count unread

# Direct ping with inbox notification
ping-b "CX: Review the PR and reply via ping-a"
```

#### Using Skills

```bash
# Check collaboration status
/skill pool-collab status

# Start new pool session
/skill pool-collab start ./my-project

# Send task to CX
/skill pool-collab task "Review auth module"

# Lead-dev workflow
/skill lead-dev idea "Landing page sections"
/skill lead-dev review "src/feature.ts"
```

## Automatic CC-CX Communication

### Quick Start (Fully Automatic)

```bash
# Start pool with automatic handshake
pool-auto-start [project-directory]

# Start a named pool
pool-auto-start --name myproject /path/to/project

# Start background watcher for continuous auto-communication
pool-watcher start

# Check watcher status
pool-watcher status
```

### How It Works

1. **pool-auto-start** creates a tmux session, launches CC and CX, waits for both agents to initialize, then CC auto-sends handshake via `ping-b`.
2. **pool-watcher** (optional daemon) runs in background, monitors pools, detects agent starts/stops, auto-sends handshake when both agents are active.
3. **ping-a / ping-b** check if the target agent is running before sending, show colored status, and auto-notify via tmux. Use `ping-b --check` to verify CX is running.

### Manual Fallback

```bash
pool-start                              # Traditional start (no auto-handshake)
ping-b "Hello CX, let's work together"  # Manual ping
```

## Communication Patterns

### Basic Handoff Pattern
```
A -> B: "B: implement X. ACK <=60s, DONE ping to pool:1.1"
B -> A: "A: ACK, starting. ETA 8-12 min."
B -> A: "A: DONE. Files: ... Tests: ..."
```

### Status Keywords
- `ACK` -- Acknowledged + estimate
- `WORKING` -- Progress update (optional)
- `DONE` -- Completed + evidence
- `BLOCKED` -- Missing input/dependency

### Channel Selection
- **Direct ping** -- 1:1 delegated tasks, fast and quiet
- **Admin chat** -- Human approval needed, broadcast progress, audit trail

## Critical Implementation Details

### tmux send-keys Requirements
Always use literal flag and delay:
```bash
tmux send-keys -t pool:1.2 -l "your message"  # -l = literal
sleep 0.2                                      # TUI needs time to process
tmux send-keys -t pool:1.2 Enter
```

### Message Sanitization
Ping scripts normalize newlines to prevent injection:
```bash
msg="${msg//$'\n'/ }"
msg="${msg//$'\r'/ }"
```

### Queue Behavior
When an agent is busy (running a tool), incoming pings queue in tmux input buffer. They are processed when the current operation completes. This is expected behavior, not a bug.

## Anti-Patterns to Avoid

1. **Never sleep-wait after sending a ping** -- blocks your own input queue
2. **Never spam pings** -- creates backlog of stale messages
3. **Never omit ACK timeout / escalation path** -- sender cannot distinguish busy/stuck/ignored

## Verification Checklist

```bash
# Verify tmux layout
tmux list-panes -t pool:1 -F '#{pane_index}: #{pane_current_command}'

# Verify scripts in PATH
command -v pool-msg pool-notify pool-watch chat-send ping-a ping-b pool-auto-start

# Test admin chat
pool-msg ALL "Health check" --from A
tail -1 "$POOL_IPC_DIR/admin-chat.log"

# Test direct ping
ping-b "B: ping test, please confirm"

# Test pool-node
cd node && npm test
```

## Changelog Tracking

All changes are tracked in `CHANGELOG.md`:

Categories:
- `Added` -- new features
- `Changed` -- modifications to existing features
- `Fixed` -- bug fixes
- `Deprecated` -- features marked for removal
- `Security` -- security improvements

## Git Workflow

Commit message format: `[type] description`

```bash
git add CHANGELOG.md scripts/new-script
git commit -m "[ipc] Add new-script for X

- Detail about what it does
- Detail about why

Co-Authored-By: Claude <noreply@anthropic.com>"

# Push to remote
GIT_SSH_COMMAND="ssh -p 2222" git push origin master
```

**Rule:** Every change to scripts must be:
1. Documented in `CHANGELOG.md` under `[Unreleased]`
2. Committed with clear message explaining WHAT and WHY
3. Pushed to git repository after verification

## Related Documentation

| File | Purpose |
|------|---------|
| `README.md` | Project overview and quick start |
| `CHANGELOG.md` | Version history and changes |
| `INSTALL.md` | Detailed installation instructions |
| `docs/ARCHITECTURE.md` | Full architecture documentation |
| `docs/SKILLS.md` | pool-collab and lead-dev skill docs |
| `docs/WIRE_PROTOCOL.md` | Node-gateway wire protocol spec |
| `docs/DEVELOPMENT.md` | Development guide and conventions |
| `docs/superpowers/specs/` | Design specifications |
| `docs/superpowers/plans/` | Implementation plans |
