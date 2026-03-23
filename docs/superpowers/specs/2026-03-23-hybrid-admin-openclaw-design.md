# Hybrid Admin — OpenClaw + IPC Pool System

**Date:** 2026-03-23
**Status:** Approved
**Version:** 1.5.0 (planned)

## Summary

An admin orchestration layer that connects the existing IPC pool system (CC+CX agents in tmux) to OpenClaw gateway running on VPS. Enables controlling multiple pools across multiple machines from any messaging channel (Telegram, Discord, Web, CLI).

## Architecture

Three-layer system:

1. **OpenClaw Gateway (VPS)** — admin skill, router, task queue
2. **Pool Node Daemon (`pool-node`)** — WebSocket bridge on each machine
3. **Local IPC** — existing ping-a/ping-b/ipc-send unchanged

```
┌─────────────────────────────────────────────────────┐
│                    Admin (human)                    │
│         Telegram / Discord / Web / CLI              │
└───────────────────────┬─────────────────────────────┘
                        ↓
┌───────────────────────────────────────────────────────┐
│              OpenClaw Gateway (VPS)                   │
│  ┌─────────────┐  ┌──────────────┐  ┌─────────────┐  │
│  │ pool-admin  │  │ pool-router  │  │  task-queue  │  │
│  │   skill     │  │   (routing)  │  │  (orchestr.) │  │
│  └─────────────┘  └──────────────┘  └─────────────┘  │
└──────┬──────────────────┬───────────────────┬─────────┘
       ↓                  ↓                   ↓
┌──────────────┐  ┌──────────────┐   ┌──────────────┐
│  pool-node   │  │  pool-node   │   │  pool-node   │
│  (WSL2)      │  │  (VPS-1)     │   │  (VPS-2)     │
│  pool-ss     │  │  pool-web    │   │  pool-api    │
│  CC ←→ CX    │  │  CC ←→ CX   │   │  CC ←→ CX   │
└──────────────┘  └──────────────┘   └──────────────┘
```

## Component 1: Pool Node Daemon (`pool-node`)

Thin daemon running on each machine where pools operate. Written in Node.js.

### Responsibilities

| Function | Direction | Mechanism |
|----------|-----------|-----------|
| Registration | node → gateway | On start: sends name, running pools, capabilities |
| Commands | gateway → node | Receives command, executes local IPC script |
| Log stream | node → gateway | Watches `admin-chat.log` + inboxes, streams changes |
| Heartbeat | node → gateway | Every 30s: pool status, running agents, load |
| Pool lifecycle | gateway → node | Start/stop/restart pools remotely |

### Commands

```
pool.list                        → list running pools on this node
pool.start {project, name}       → pool-auto-start with --name
pool.stop {pool}                 → kill tmux session
pool.restart {pool}              → stop + start + handshake
pool.status {pool}               → agent states (running/idle/busy)
pool.spawn {project, name}       → create IPC structure + start
agent.send {pool, target, msg}   → ping-a / ping-b
agent.inbox {pool, who}          → ipc-read
agent.task {pool, target, task, autonomy}  → send task with autonomy level
```

### Configuration (`pool-node.json`)

```json
{
  "name": "wsl2-niksa",
  "gateway": "wss://vps-address:18789",
  "token": "auth-token-here",
  "pools_dir": "/mnt/c/Users/niksa/Documents",
  "auto_register_pools": true,
  "heartbeat_interval": 30
}
```

### Auto-discovery

On startup, pool-node:
1. Scans `pools_dir` for projects containing `ipc/` directory
2. Detects running tmux sessions matching `pool-*` pattern
3. Combines both → registers with gateway

### Reconnect & Resilience

- Auto-reconnect on gateway disconnect (exponential backoff: 1s, 2s, 4s, 8s, max 60s)
- Gateway remembers last known node state, compares on reconnect
- 3 missed heartbeats (90s) → gateway marks node offline, notifies admin

### Size estimate: ~300 lines

## Component 2: OpenClaw Pool Admin Skill

Skill registered in OpenClaw that understands pool commands from any channel.

### Routing Rules

Prefix or mention determines target:

```
"ss: ..."        → pool "ss" on any node
"@vps-1: ..."    → all pools on node vps-1
"CC: ..."        → CC in last active pool
"all: ..."       → broadcast to all pools
"status"         → global overview (no routing)
```

No prefix → message goes to last active pool (like `cd -` in shell).

### Example Interactions

```
User (Telegram): "co dělaj agenti na ss projektu?"
   → pool.status {node: auto, pool: "ss"}
   → "SS@wsl2: CC idle, CX working on review (4 min)"

User (Discord): "ss: CC udělej /code-review-god a výsledky pošli CX"
   → agent.task {pool: "ss", target: "CC", task: "...", chain: "CX"}
   → CC runs review → results forwarded to CX
   → "CC review done, CX fixing 3 issues"

User (CLI): "spusť nový pool pro api na vps-1"
   → pool.spawn {node: "vps-1", project: "/root/projekty/api", name: "api"}
   → "Pool api started on vps-1, CC+CX ready"
```

### Autonomy Levels (per task)

```
Level 0 (manual):   Admin controls every step
Level 1 (confirm):  Agents work, ask on important decisions
Level 2 (auto):     Agents work autonomously, report results
Level 3 (silent):   Fully autonomous, notify only on errors
```

Set per task: `"ss: CC review --auto"` or `"ss: CX fix bugs --confirm"`

### Size estimate: ~100 lines (skill definition) + ~150 lines (router)

## Component 3: Task Queue & Orchestration

Manages task lifecycle within OpenClaw, part of pool-admin skill.

### Task Lifecycle

```
CREATED → ROUTED → ASSIGNED → WORKING → DONE
                                  ↓
                               BLOCKED → ESCALATED (admin notification)
```

### Features

| Feature | Description |
|---------|-------------|
| Queue | Multiple tasks queued, parallelized where possible |
| Chaining | `depends_on` — automatic sequential execution |
| Timeout | Agent stuck >5 min → escalate to admin |
| Broadcast | Send command to all pools |
| History | Tasks persisted in OpenClaw sessions |

### Example Workflow

```
User: "ss: full review a oprav co najdeš"

Orchestrator creates:
  Task 1: CC → /code-review-god              [auto]
  Task 2: CC → send results to CX            [depends_on: 1]
  Task 3: CX → fix found issues              [depends_on: 2, confirm]
  Task 4: CC → review CX fixes               [depends_on: 3]
  Task 5: report to admin                    [depends_on: 4]
```

### Size estimate: ~200 lines

## Component 4: Notifications

Messages back to admin through the same channel that sent the command.

### Notification Types

| Event | Channel | Example |
|-------|---------|---------|
| Task DONE | Source channel | "SS: CC review done. 5 issues, CX fixing." |
| BLOCKED | Broadcast all channels | "SS: CX stuck >5 min on task #3" |
| Heartbeat fail | Broadcast all channels | "Node wsl2-niksa offline" |
| Pool start/stop | Primary channel | "Pool api started on vps-1" |

### Message Format

```
📊 [ss@wsl2] Status
  CC: idle | CX: working (task #3, 4 min)
  Queue: 2 pending, 1 active

✅ [ss@wsl2] Task #1 DONE
  CC: code-review-god — 5 issues found
  → Auto-forwarded to CX

⚠️ [ss@wsl2] Task #3 BLOCKED
  CX: "Cannot resolve dependency X"
  Reply to unblock or reassign
```

### Inline Replies

Admin can reply directly to escalations:
```
Admin: "pokračuj, ignoruj ten dependency"
   → pool-admin recognizes context → sends instruction to CX
```

## Component 5: Named Pools

Support multiple pools on one machine.

### Naming Convention

```
pool-ss     → tmux session for project ss
pool-api    → tmux session for project api
pool-web    → tmux session for project web
```

### Changes to pool-auto-start

Add `--name` parameter:

```bash
pool-auto-start /path/to/project --name ss
# creates tmux session "pool-ss" instead of "pool"
# panes: pool-ss:1.1 (CC), pool-ss:1.2 (CX)
```

Environment variables become pool-scoped:
```bash
POOL_IPC_DIR="/path/to/project/ipc"  # per pool, set by pool-auto-start
```

## File Changes Summary

### New Files (in agent repo)

| File | Description | Lines |
|------|-------------|-------|
| `node/pool-node.js` | Node daemon — WebSocket client, commands, heartbeat | ~300 |
| `node/pool-node.json.example` | Configuration template | ~15 |
| `node/package.json` | Dependency: `ws` | ~10 |
| `openclaw/pool-admin-skill.md` | OpenClaw skill definition | ~100 |
| `openclaw/pool-router.js` | Routing logic (prefix parsing, pool lookup) | ~150 |
| `openclaw/task-queue.js` | Task lifecycle, chaining, timeouts | ~200 |

### Modified Files

| File | Change |
|------|--------|
| `scripts/pool-auto-start` | Add `--name` parameter for named pools |
| `scripts/pool-test` | Add WebSocket connectivity test to gateway |
| `install.sh` | Add pool-node installation, npm install, config setup |
| `VERSION` | 1.4.0 → 1.5.0 |
| `CHANGELOG.md` | Add 1.5.0 entries |

### On OpenClaw VPS

| What | How |
|------|-----|
| Skill registration | Copy `pool-admin-skill.md` to OpenClaw skills dir |
| Router + queue | Install as OpenClaw workspace tools |
| Channel config | Set routing rules in OpenClaw config |

## Total Estimate

~800 lines of new code + modifications to existing scripts.

## Security

### Authentication

- Pool-node authenticates to gateway using a **pre-shared token** (PSK)
- Token is generated once via `openssl rand -hex 32` and shared between gateway config and `pool-node.json`
- All connections MUST use `wss://` (TLS) — plain `ws://` only allowed for `localhost`/`127.0.0.1`
- Gateway rejects any connection without valid token in the initial handshake

### Authorization

- Pool-node can only execute commands for pools it owns (registered at startup)
- Gateway validates that incoming admin commands target existing nodes/pools
- No cross-node command injection — node A cannot issue commands to node B's pools

### Transport

```
pool-node.json:
  "gateway": "wss://vps-address:18789"    ← production (required)
  "gateway": "ws://127.0.0.1:18789"       ← local dev only
```

## Wire Protocol

All messages between pool-node and gateway are JSON over WebSocket.

### Handshake (node → gateway)

```json
{
  "type": "register",
  "token": "psk-token-here",
  "node": "wsl2-niksa",
  "pools": [
    {"name": "ss", "path": "/mnt/c/.../ss", "status": "running", "agents": ["CC","CX"], "ipc_dir": "/mnt/c/.../ss/ipc", "tmux_session": "pool-ss"}
  ],
  "version": "1.5.0"
}
```

### Gateway acknowledgment (gateway → node)

```json
{"type": "register_ack", "status": "ok", "node_id": "uuid"}
```

### Command request (gateway → node)

```json
{
  "type": "command",
  "id": "cmd-uuid-1",
  "command": "agent.send",
  "args": {"pool": "ss", "target": "CX", "msg": "do review"}
}
```

### Command response (node → gateway)

```json
{"type": "response", "id": "cmd-uuid-1", "status": "ok", "data": {"delivered": true}}
```

```json
{"type": "response", "id": "cmd-uuid-1", "status": "error", "error": "pool 'ss' not running"}
```

### Heartbeat (node → gateway, every 30s)

```json
{
  "type": "heartbeat",
  "node": "wsl2-niksa",
  "ts": "2026-03-23T14:00:00+01:00",
  "pools": [
    {"name": "ss", "status": "running", "cc": "idle", "cx": "busy", "uptime": 3600}
  ],
  "load": {"cpu": 0.4, "mem_pct": 62}
}
```

### Log stream event (node → gateway)

```json
{
  "type": "log",
  "node": "wsl2-niksa",
  "pool": "ss",
  "source": "inbox-CX",
  "entry": {"from": "CC", "type": "message", "body": "review done", "ts": "..."}
}
```

### Task completion signal (node → gateway)

```json
{
  "type": "task_signal",
  "node": "wsl2-niksa",
  "pool": "ss",
  "agent": "CC",
  "signal": "DONE",
  "summary": "code-review-god completed, 5 issues found",
  "task_id": "cmd-uuid-1"
}
```

Pool-node detects task completion by watching inbox files for messages containing DONE/BLOCKED/ACK keywords and parsing structured IPC messages. When an agent writes a DONE message via ipc-send, pool-node intercepts it from the inbox file and emits a `task_signal` upstream.

## Multi-Pool Environment Resolution

When pool-node receives a command targeting a specific pool, it resolves the correct environment by looking up its **pool registry** — an in-memory map built during auto-discovery and updated on pool start/stop.

### Pool Registry Structure

```json
{
  "ss": {
    "path": "/mnt/c/Users/niksa/Documents/ss",
    "ipc_dir": "/mnt/c/Users/niksa/Documents/ss/ipc",
    "tmux_session": "pool-ss",
    "pane_cc": "pool-ss:1.1",
    "pane_cx": "pool-ss:1.2"
  },
  "api": {
    "path": "/root/projekty/api",
    "ipc_dir": "/root/projekty/api/ipc",
    "tmux_session": "pool-api",
    "pane_cc": "pool-api:1.1",
    "pane_cx": "pool-api:1.2"
  }
}
```

### Command Execution with Pool Context

When pool-node receives `agent.send {pool: "ss", target: "CX", msg: "..."}`:

```bash
# pool-node resolves from registry:
POOL_IPC_DIR="/mnt/c/.../ss/ipc" \
AGENT_A_PANE="pool-ss:1.1" \
AGENT_B_PANE="pool-ss:1.2" \
ping-b "message"
```

Each IPC script already reads these from environment variables — pool-node just sets them per-invocation. No changes to ping-a/ping-b/ipc-send needed.

## Error Handling

### Command Errors

Every command returns a response with `status: "ok"` or `status: "error"`:

| Error | Response | Admin sees |
|-------|----------|------------|
| Pool not found | `{"status": "error", "error": "pool 'foo' not registered"}` | "Pool 'foo' not found on wsl2-niksa" |
| tmux not running | `{"status": "error", "error": "tmux not available"}` | "Node wsl2-niksa: tmux not running" |
| Agent not responding | `{"status": "error", "error": "CC pane empty"}` | "SS: CC not running, restart pool?" |
| IPC dir missing | `{"status": "error", "error": "ipc dir not found"}` | "SS: IPC directory missing, run install?" |
| Project path invalid | `{"status": "error", "error": "path does not exist"}` | "Cannot spawn: path not found" |

### Graceful Restart

`pool.restart` follows a graceful sequence:

1. Send "shutting down in 10s" to both agents via ipc-send
2. Wait 10s for agents to finish current operation
3. Kill tmux session
4. Start new pool with pool-auto-start
5. Verify handshake
6. Report success/failure to gateway

In-flight tasks are marked INTERRUPTED and re-queued if `--requeue` flag is set.

## Deprecations

- `scripts/pool-daemon` — superseded by `pool-node.js`. Will be removed in v2.0.0. Pool-node provides all daemon functionality plus WebSocket connectivity.
- `pool-start` (interactive) — superseded by `pool-auto-start --name`. Kept for backward compatibility.

## Notification Channel Persistence

The task queue stores the **originating channel ID** with each task:

```json
{
  "task_id": "t-1",
  "source_channel": "telegram:123456",
  "pool": "ss",
  "agent": "CC",
  "status": "WORKING"
}
```

All notifications for chained tasks (depends_on) inherit the source channel from the root task. This ensures the full workflow reports back to wherever the admin started it.

## NLP / Command Parsing

Natural language parsing is handled by **OpenClaw's LLM core**, not by the pool-admin skill itself. The skill defines available tools (pool.status, agent.send, etc.) as OpenClaw tool definitions. OpenClaw's agent runtime maps user intent to tool calls — same as any other OpenClaw skill. The ~100 line estimate covers tool definitions and response formatting only.

## Implementation Order

1. Named pools (`pool-auto-start --name`)
2. Pool node daemon (`pool-node.js`) with wire protocol
3. OpenClaw pool-admin skill + router
4. Task queue + orchestration
5. Notification formatting
6. Security hardening (wss://, token rotation)
7. End-to-end testing
