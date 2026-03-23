# Wire Protocol & API Reference

**Version:** 1.5.0
**Last updated:** 2026-03-23

## 1. Overview

The Dual AI Admin IPC wire protocol defines how **pool-node** daemons communicate
with the **OpenClaw gateway**. Each machine running AI agent pools (CC + CX in tmux)
runs a pool-node daemon that maintains a persistent WebSocket connection to the
central gateway on the VPS. The gateway aggregates state from all nodes and exposes
it to admin channels (Telegram, Discord, Web, CLI).

Participants:

| Role | Location | Responsibility |
|------|----------|----------------|
| **pool-node** | Each worker machine | Executes local IPC commands, streams logs, sends heartbeats |
| **OpenClaw gateway** | VPS | Routes admin commands, manages task queue, delivers notifications |

Message flow is bidirectional: the gateway sends commands to nodes, and nodes send
registration, heartbeats, responses, logs, and task signals back to the gateway.

## 2. Transport

- **Protocol:** WebSocket (RFC 6455)
- **Serialization:** Every frame is a single UTF-8 JSON object (no batching, no binary frames)
- **Encryption:** `wss://` (TLS) is **required** for all remote connections
- **Local exception:** `ws://` is permitted only when the hostname is `localhost`, `127.0.0.1`, or `::1`
- **Default port:** `18789`

```
Production:   wss://vps-address:18789
Local dev:    ws://127.0.0.1:18789
```

The pool-node enforces this at startup. If a `ws://` URL targets a non-loopback host,
the daemon exits with a security error.

## 3. Authentication

Authentication uses a **pre-shared key (PSK)** token model.

1. Generate a token once: `openssl rand -hex 32`
2. Store the same token in both the gateway configuration and the node's `pool-node.json`
3. The node sends the token in its `register` message (the first message after connection)
4. The gateway validates the token and responds with `register_ack` or closes the connection

There is no session cookie or bearer header — the token travels inside the JSON payload
over an already-encrypted TLS connection.

**Placeholder detection:** If the token equals the literal string
`generate-with-openssl-rand-hex-32`, pool-node refuses to start.

## 4. Message Types

Every message has a `type` field that determines its schema.

| Type | Direction | Purpose |
|------|-----------|---------|
| `register` | node -> gateway | Initial authentication and pool inventory |
| `register_ack` | gateway -> node | Confirms successful registration |
| `heartbeat` | node -> gateway | Periodic status update (default every 30 s) |
| `command` | gateway -> node | Request to execute a pool/agent operation |
| `response` | node -> gateway | Result of a command (success or error) |
| `log` | node -> gateway | Real-time log entry from a pool |
| `task_signal` | node -> gateway | Agent reports task progress (WORKING/DONE/BLOCKED) |

## 5. Registration Flow

### 5.1 Node sends `register`

Immediately after the WebSocket `open` event, the node sends:

```json
{
  "type": "register",
  "token": "a1b2c3d4e5f6...64-hex-chars",
  "node": "wsl2-niksa",
  "pools": [
    {
      "name": "ss",
      "path": "/mnt/c/Users/niksa/Documents/ss",
      "status": "running",
      "agents": ["CC", "CX"],
      "ipc_dir": "/mnt/c/Users/niksa/Documents/ss/ipc",
      "tmux_session": "pool-ss"
    }
  ],
  "version": "1.5.0"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `token` | string | PSK for authentication |
| `node` | string | Unique human-readable node name |
| `pools` | array | All pools discovered during auto-scan |
| `version` | string | Protocol / daemon version |

### 5.2 Gateway responds with `register_ack`

```json
{
  "type": "register_ack",
  "status": "ok",
  "node_id": "uuid-assigned-by-gateway"
}
```

If the token is invalid, the gateway closes the WebSocket without sending an ack.

### 5.3 Reconnection

On disconnect the node reconnects with exponential backoff:

```
1 s -> 2 s -> 4 s -> 8 s -> 16 s -> 32 s -> 60 s (max)
```

The backoff resets to 1 s on successful reconnection.

## 6. Commands

Commands flow from the gateway to the node. Every command carries a unique `id`
so that the asynchronous response can be correlated.

### 6.1 Command envelope

```json
{
  "type": "command",
  "id": "cmd-uuid-1",
  "command": "<command-name>",
  "args": { ... }
}
```

### 6.2 Response envelope

**Success:**

```json
{
  "type": "response",
  "id": "cmd-uuid-1",
  "status": "ok",
  "data": { "result": "..." }
}
```

**Error:**

```json
{
  "type": "response",
  "id": "cmd-uuid-1",
  "status": "error",
  "error": "pool 'foo' not registered"
}
```

### 6.3 pool.list

List running tmux pool sessions on the node.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-1",
  "command": "pool.list",
  "args": {}
}
```

**Response:**

```json
{
  "type": "response",
  "id": "cmd-1",
  "status": "ok",
  "data": { "result": ["pool-ss", "pool-api"] }
}
```

### 6.4 pool.start

Start a pool on the node using `pool-auto-start`.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-2",
  "command": "pool.start",
  "args": {
    "project": "/mnt/c/Users/niksa/Documents/ss",
    "name": "ss"
  }
}
```

**Response:**

```json
{
  "type": "response",
  "id": "cmd-2",
  "status": "ok",
  "data": { "result": "pool-ss started" }
}
```

### 6.5 pool.stop

Stop a running pool by killing its tmux session.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-3",
  "command": "pool.stop",
  "args": { "pool": "ss" }
}
```

**Response:**

```json
{
  "type": "response",
  "id": "cmd-3",
  "status": "ok",
  "data": { "result": "" }
}
```

### 6.6 pool.restart

Stop then start a pool. Internally calls `pool.stop` followed by `pool.start`.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-4",
  "command": "pool.restart",
  "args": { "pool": "ss" }
}
```

**Response:**

```json
{
  "type": "response",
  "id": "cmd-4",
  "status": "ok",
  "data": { "result": "pool-ss restarted" }
}
```

### 6.7 pool.status

Query the tmux pane status of a pool (running processes per pane).

**Request:**

```json
{
  "type": "command",
  "id": "cmd-5",
  "command": "pool.status",
  "args": { "pool": "ss" }
}
```

**Response (running):**

```json
{
  "type": "response",
  "id": "cmd-5",
  "status": "ok",
  "data": { "result": "0:claude\n1:codex" }
}
```

**Response (not running):**

```json
{
  "type": "response",
  "id": "cmd-5",
  "status": "ok",
  "data": { "result": "not_running" }
}
```

### 6.8 pool.spawn

Create the IPC directory structure for a new pool, then start it.
Initializes `ipc/archive/`, `ipc/logs/`, `admin-chat.log`, inbox files, and `acks.jsonl`.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-6",
  "command": "pool.spawn",
  "args": {
    "project": "/root/projekty/api",
    "name": "api"
  }
}
```

**Response:**

```json
{
  "type": "response",
  "id": "cmd-6",
  "status": "ok",
  "data": { "result": "pool-api spawned" }
}
```

### 6.9 agent.send

Send a message to an agent (CC or CX) in a pool via `ping-a` or `ping-b`.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-7",
  "command": "agent.send",
  "args": {
    "pool": "ss",
    "target": "CX",
    "msg": "Review the auth module"
  }
}
```

Target `CX` maps to `ping-b`; target `CC` maps to `ping-a`. The pool-node resolves
the correct `POOL_IPC_DIR`, `AGENT_A_PANE`, and `AGENT_B_PANE` environment variables
from its pool registry before invoking the script.

**Response:**

```json
{
  "type": "response",
  "id": "cmd-7",
  "status": "ok",
  "data": { "result": "delivered" }
}
```

### 6.10 agent.inbox

Read an agent's inbox using `ipc-read`.

**Request:**

```json
{
  "type": "command",
  "id": "cmd-8",
  "command": "agent.inbox",
  "args": {
    "pool": "ss",
    "who": "CC"
  }
}
```

**Response:**

```json
{
  "type": "response",
  "id": "cmd-8",
  "status": "ok",
  "data": { "result": "{\"from\":\"CX\",\"type\":\"message\",\"body\":\"review done\"}\n" }
}
```

### 6.11 agent.task

Assign a tracked task to an agent with an autonomy level. The message is prefixed
with the autonomy tag before being sent via `agent.send`.

**Autonomy levels:**

| Level | Tag | Behavior |
|-------|-----|----------|
| 0 | `[MANUAL]` | Admin controls every step |
| 1 | `[CONFIRM]` | Agent works, asks on important decisions |
| 2 | `[AUTO]` | Agent works autonomously, reports results (default) |
| 3 | `[SILENT]` | Fully autonomous, notify only on errors |

**Request:**

```json
{
  "type": "command",
  "id": "cmd-9",
  "command": "agent.task",
  "args": {
    "pool": "ss",
    "target": "CC",
    "task": "Run /code-review-god on src/",
    "autonomy": 2
  }
}
```

The node sends the following text to the agent: `[AUTO] Run /code-review-god on src/`

**Response:**

```json
{
  "type": "response",
  "id": "cmd-9",
  "status": "ok",
  "data": { "result": "task sent" }
}
```

## 7. Heartbeat

### 7.1 Format

The node sends a heartbeat at a configurable interval (default 30 seconds).
Before each heartbeat, the pool registry is rescanned to capture current state.

```json
{
  "type": "heartbeat",
  "node": "wsl2-niksa",
  "ts": "2026-03-23T14:00:00.000Z",
  "pools": [
    {
      "name": "ss",
      "path": "/mnt/c/Users/niksa/Documents/ss",
      "status": "running",
      "agents": ["CC", "CX"],
      "ipc_dir": "/mnt/c/Users/niksa/Documents/ss/ipc",
      "tmux_session": "pool-ss"
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `node` | string | Node name (matches `register.node`) |
| `ts` | string | ISO 8601 timestamp of when the heartbeat was generated |
| `pools` | array | Current pool inventory (same schema as `register.pools`) |

### 7.2 Interval and configuration

Set in `pool-node.json`:

```json
{
  "heartbeat_interval": 30
}
```

The value is in seconds. The timer starts after a successful `register_ack`.

### 7.3 Offline detection

The gateway tracks the last heartbeat timestamp for each node.

- **3 missed heartbeats** (default 90 s with a 30 s interval) marks the node **offline**
- The gateway emits a notification: `Node wsl2-niksa offline -- 3 missed heartbeats`
- When the node reconnects and re-registers, the gateway emits: `Node wsl2-niksa online -- 2 pools registered`

## 8. Log Streaming

### 8.1 Log events

The pool-node runs a `LogWatcher` that monitors `admin-chat.log` and inbox files
in each pool's IPC directory using filesystem watchers. New entries are forwarded
to the gateway in real time.

```json
{
  "type": "log",
  "node": "wsl2-niksa",
  "pool": "ss",
  "source": "inbox-CX",
  "entry": {
    "from": "CC",
    "type": "message",
    "body": "review done",
    "ts": "2026-03-23T14:05:00.000Z"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `node` | string | Originating node |
| `pool` | string | Pool name |
| `source` | string | Log source, e.g. `admin-chat`, `inbox-CC`, `inbox-CX` |
| `entry` | object/string | Log payload (structured for JSONL inboxes, string for admin-chat) |

### 8.2 Task signal events

When an agent writes a completion message (containing `DONE`, `BLOCKED`, or `WORKING`
keywords) to an inbox, the LogWatcher detects it and the node emits a `task_signal`.

```json
{
  "type": "task_signal",
  "node": "wsl2-niksa",
  "pool": "ss",
  "agent": "CC",
  "signal": "DONE",
  "summary": "code-review-god completed, 5 issues found",
  "task_id": "t-1"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `agent` | string | `CC` or `CX` |
| `signal` | string | One of: `WORKING`, `DONE`, `BLOCKED` |
| `summary` | string | Agent-provided summary of the result |
| `task_id` | string/null | Task queue ID if the signal correlates to a tracked task |

The gateway feeds these signals into the task queue to advance task lifecycle state.

## 9. Task Lifecycle

Tasks are managed by the `TaskQueue` on the gateway side. Each task transitions
through a defined set of states.

### 9.1 State machine

```
CREATED ──► ROUTED ──► ASSIGNED ──► WORKING ──► DONE
                                       │
                                       ▼
                                    BLOCKED ──► ESCALATED
```

| State | Meaning |
|-------|---------|
| `CREATED` | Task exists but is waiting on a dependency (`depends_on`) |
| `ROUTED` | No dependencies (or dependencies met); ready for assignment |
| `ASSIGNED` | Sent to the target agent; timeout timer starts |
| `WORKING` | Agent acknowledged and is actively processing |
| `DONE` | Agent reported completion |
| `BLOCKED` | Agent reported it cannot proceed |
| `ESCALATED` | Blocked task or assignment timeout (>5 min); admin notified |

### 9.2 Task object

```json
{
  "id": "t-1",
  "pool": "ss",
  "target": "CC",
  "task": "Run /code-review-god on src/",
  "autonomy": 2,
  "chain": "CX",
  "depends_on": null,
  "source_channel": "telegram:123456",
  "status": "WORKING",
  "created_at": "2026-03-23T14:00:00.000Z",
  "started_at": "2026-03-23T14:00:01.000Z",
  "completed_at": null,
  "summary": null
}
```

### 9.3 Chaining

When a task with a `chain` field completes (`DONE`), the queue automatically creates
a follow-up task targeting the chained agent:

```json
{
  "id": "t-2",
  "pool": "ss",
  "target": "CX",
  "task": "Results from CC: code-review-god completed, 5 issues found",
  "autonomy": 2,
  "source_channel": "telegram:123456",
  "status": "ROUTED"
}
```

### 9.4 Dependencies

A task with `depends_on: "t-1"` stays in `CREATED` state until task `t-1` reaches
`DONE`. At that point it transitions to `ROUTED` and is immediately assigned.

### 9.5 Timeout escalation

When a task remains in `ASSIGNED` state for longer than the configured timeout
(default 5 minutes), the queue emits an `escalate` event and the admin is notified.

## 10. Message Routing

The `PoolRouter` on the gateway parses incoming admin messages to determine the
target pool, node, or agent. Routing is based on message prefixes.

### 10.1 Prefix patterns

| Prefix | Pattern | Route type | Example |
|--------|---------|------------|---------|
| Pool name | `<pool>: <msg>` | Send to specific pool | `ss: run tests` |
| Node target | `@<node>: <msg>` | Send to specific node | `@vps-1: restart all` |
| Agent target | `CC: <msg>` or `CX: <msg>` | Send to agent in last active pool | `CC: check logs` |
| Broadcast | `all: <msg>` | Send to all pools | `all: status report` |
| Status | `status` | Global status query (no routing) | `status` |
| No prefix | `<msg>` | Default: last active pool and node | `how is the review going?` |

### 10.2 Routing resolution

```
Input: "ss: CC do a review"
  → type: "pool", pool: "ss", message: "CC do a review"
  → router remembers "ss" as lastActivePool

Input: "CC: what is your status?"
  → type: "agent", target: "CC", pool: "ss" (from memory), message: "what is your status?"

Input: "@vps-1: list pools"
  → type: "node", node: "vps-1", message: "list pools"
  → router remembers "vps-1" as lastActiveNode

Input: "any progress?"
  → type: "default", pool: "ss" (from memory), node: "vps-1" (from memory)
```

### 10.3 Reserved words

The following prefixes are reserved and will not be treated as pool names:
`status`, `all`, `cc`, `cx`, `help`, `version`.

## 11. Notification Formats

The `NotificationFormatter` produces human-readable messages for admin channels.

### 11.1 Status overview

```
[ss@wsl2] CC: idle | CX: busy
[api@vps-1] CC: working | CX: idle
```

When no pools are running: `No pools running.`

### 11.2 Task done

```
[ss] Task #t-1 DONE
  CC: code-review-god completed, 5 issues found
  → Auto-forwarded to CX
```

The chain line appears only when the task has a `chain` value.

### 11.3 Task blocked

```
[ss] Task #t-3 BLOCKED
  CX: Cannot resolve dependency X
  Reply to unblock or reassign
```

### 11.4 Task escalated

```
[ss] Task #t-3 ESCALATED
  CX: stuck >5 min on "fix auth bug"
  Reply to intervene
```

### 11.5 Task working

```
[ss] Task #t-1 WORKING
  CC: Run /code-review-god on src/
```

### 11.6 Node offline

```
Node wsl2-niksa offline — 3 missed heartbeats
```

### 11.7 Node online

```
Node wsl2-niksa online — 2 pools registered
```

### 11.8 Pool started

```
Pool ss started on wsl2-niksa, CC+CX ready
```

### 11.9 Pool stopped

```
Pool ss stopped on wsl2-niksa
```

### 11.10 Command error

```
Error: pool.stop — pool 'foo' not registered
```

## 12. Error Handling

### 12.1 Error response format

Every command that fails returns a response with `status: "error"` and an `error`
string. The `data` field is absent on errors.

```json
{
  "type": "response",
  "id": "cmd-uuid-1",
  "status": "error",
  "error": "pool 'foo' not registered"
}
```

### 12.2 Common errors

| Error | Cause | `error` value |
|-------|-------|---------------|
| Pool not found | Pool name not in node's registry | `pool 'foo' not registered` |
| Unknown command | Gateway sent an unrecognized command name | `Unknown command: pool.frobnicate` |
| tmux not running | tmux session for the pool does not exist | tmux error message from `execSync` |
| Agent pane empty | Agent process is not running in its pane | exec error from ping script |
| IPC dir missing | Pool's IPC directory was not initialized | exec error from ipc-read |
| Path not found | Project path does not exist on the node | exec error from pool.spawn |
| Command timeout | Command execution exceeded 30 s | Node.js `execSync` timeout error |

### 12.3 Parse errors

If the node receives a message that is not valid JSON or lacks a recognized `type`,
it logs the error locally and does not send a response. The gateway should implement
its own timeout for unacknowledged commands.

### 12.4 Pool resolution

When a command's `args.pool` is a string, the node looks it up in its pool registry
before executing. If the pool is not found, an error response is sent immediately
without invoking the command handler.

## 13. Security Considerations

### 13.1 Token generation

Generate a cryptographically random 32-byte (256-bit) hex token:

```bash
openssl rand -hex 32
```

Store it in `pool-node.json` on the node and in the gateway configuration on the VPS.
Do not commit tokens to version control.

### 13.2 Transport security

| Scenario | URL scheme | Allowed |
|----------|------------|---------|
| Production (remote host) | `wss://` | Yes (required) |
| Local development | `ws://localhost:18789` | Yes |
| Local development | `ws://127.0.0.1:18789` | Yes |
| Remote host without TLS | `ws://remote-host:18789` | **No** -- daemon exits |

The pool-node validates the gateway URL at startup. If the scheme is `ws://` and the
hostname is not a loopback address, it prints a security error and refuses to start.

### 13.3 Authorization boundaries

- A node can only execute commands for pools it discovered and registered
- The gateway validates that admin commands target existing nodes and pools
- No cross-node command injection: node A cannot issue commands to pools on node B
- Command execution uses `execSync` with a 30-second timeout to prevent hangs

### 13.4 Token in transit

The PSK token is sent exactly once per connection, in the `register` message.
Because the transport is TLS-encrypted (`wss://`), the token is not exposed on
the wire. On localhost connections (`ws://`), the token still travels in cleartext
but is confined to the loopback interface.

### 13.5 Placeholder detection

The pool-node checks for the default placeholder token string
`generate-with-openssl-rand-hex-32` at startup. If detected, it prints instructions
and exits, preventing accidental deployment with a known token.
