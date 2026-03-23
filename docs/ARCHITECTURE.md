# Architecture Overview

**Dual AI Admin IPC System v1.5.0**

---

## 1. System Overview

The Dual AI Admin IPC system enables two AI CLI agents -- Claude Code (CC)
and Codex CLI (CX) -- to collaborate autonomously inside tmux sessions.
Agents discover each other, exchange structured messages, delegate tasks,
and report results, all without human intervention for routine work.
A human admin can observe, steer, or override at any point through a
shared chat log or direct pings.

Version 1.5.0 introduces a three-layer hybrid architecture that extends
the local IPC model to a multi-machine orchestration system.  An OpenClaw
gateway running on a VPS accepts commands from any messaging channel
(Telegram, Discord, Web, CLI), routes them through a pool router and task
queue, and dispatches them over WebSocket to lightweight pool-node daemons
running on each machine.  Each pool-node translates gateway commands into
the same local IPC primitives (ping-a, ping-b, ipc-send) that have been
in use since v1.0.

The result is a system where an admin can type a single sentence in
Telegram and have it executed across multiple pools on multiple machines,
with chained tasks, automatic result forwarding between agents, timeout
escalation, and structured audit trails -- while every local component
remains a simple bash script or small Node.js module.

---

## 2. Three-Layer Architecture

```
+---------------------------------------------------------------+
|                       Admin (human)                           |
|            Telegram / Discord / Web / CLI                     |
+-------------------------------+-------------------------------+
                                |
          Layer 1                v
+---------------------------------------------------------------+
|                  OpenClaw Gateway (VPS)                        |
|                                                               |
|  +----------------+  +-----------------+  +-----------------+ |
|  | pool-admin     |  |  pool-router    |  |   task-queue    | |
|  | skill          |  |  (prefix parse) |  |  (orchestrate)  | |
|  +----------------+  +-----------------+  +-----------------+ |
|  +----------------------------------------------------------+ |
|  |          notification-formatter (output)                  | |
|  +----------------------------------------------------------+ |
+--------+------------------+-------------------+-----------+---+
         | wss://           | wss://            | wss://
         v                  v                   v
+---------------+  +---------------+   +---------------+
|  pool-node    |  |  pool-node    |   |  pool-node    |
|  (WSL2)       |  |  (VPS-1)     |   |  (VPS-2)      |
|               |  |               |   |               |  Layer 2
| +-----------+ |  | +-----------+ |   | +-----------+ |
| | registry  | |  | | registry  | |   | | registry  | |
| | cmd-handler| |  | | cmd-handler| |   | | cmd-handler| |
| | log-watcher| |  | | log-watcher| |   | | log-watcher| |
| +-----------+ |  | +-----------+ |   | +-----------+ |
+-------+-------+  +-------+-------+   +-------+-------+
        |                   |                   |
        v                   v                   v        Layer 3
+---------------+  +---------------+   +---------------+
| tmux pool-ss  |  | tmux pool-web |   | tmux pool-api |
| CC <--IPC--> CX| | CC <--IPC--> CX|  | CC <--IPC--> CX|
| ping-a/ping-b |  | ping-a/ping-b |   | ping-a/ping-b |
| ipc-send/read |  | ipc-send/read |   | ipc-send/read |
| admin-chat.log|  | admin-chat.log|   | admin-chat.log|
| inbox-*.jsonl |  | inbox-*.jsonl |   | inbox-*.jsonl |
+---------------+  +---------------+   +---------------+
```

### Layer 1: OpenClaw Gateway (VPS)

The gateway is the single point of contact for the human admin. It runs
on a VPS and accepts connections from any messaging channel supported by
OpenClaw. Four components cooperate here:

- **pool-admin skill** -- an OpenClaw skill definition that exposes pool
  management as tool calls (pool.status, agent.send, agent.task, etc.).
  OpenClaw's LLM core handles natural-language parsing; the skill only
  defines tool schemas and formats responses.
- **pool-router** -- parses message prefixes to determine the target.
  `ss: ...` targets the pool named "ss", `@vps-1: ...` targets a node,
  `CC: ...` targets agent CC in the last active pool, `all: ...`
  broadcasts. Unprefixed messages route to the last active pool.
- **task-queue** -- manages the full task lifecycle: CREATED, ROUTED,
  ASSIGNED, WORKING, DONE, BLOCKED, ESCALATED. Supports chaining
  (depends_on), automatic forwarding, and timeout escalation (5 min
  default).
- **notification-formatter** -- converts internal events (task done,
  agent blocked, node offline) into human-readable messages and sends
  them back through the originating channel.

### Layer 2: Pool Node Daemon

A lightweight Node.js daemon (`pool-node.js`) runs on every machine that
hosts pools. It has three internal modules:

- **pool-registry** -- on startup, scans `pools_dir` for directories
  containing an `ipc/` subdirectory and detects running tmux sessions
  matching the `pool-*` pattern. Maintains an in-memory map of pool
  metadata (paths, pane targets, status).
- **command-handler** -- receives command objects from the gateway,
  resolves pool context from the registry, sets the correct environment
  variables, and shells out to the local IPC scripts. Supports pool
  lifecycle (start/stop/restart/spawn) and agent communication
  (send/inbox/task).
- **log-watcher** -- uses chokidar to watch `admin-chat.log` and
  `inbox-*.jsonl` in every registered pool. Streams new entries upstream
  to the gateway and detects task-signal keywords (WORKING, DONE,
  BLOCKED) in message bodies.

The daemon connects to the gateway over WebSocket (wss:// required for
remote hosts, ws:// allowed only for localhost). It authenticates with a
pre-shared token, sends heartbeats every 30 seconds, and reconnects
automatically with exponential backoff (1s to 60s max).

### Layer 3: Local IPC

The local layer is a collection of bash scripts and file-based messaging
primitives that predate the gateway. They work identically whether
invoked by a human, by an agent, or by pool-node on behalf of the
gateway:

- **ping-a / ping-b** -- deliver a message to CC or CX by writing to
  the JSONL inbox and nudging the agent's tmux pane.
- **ipc-send / ipc-read** -- structured JSONL messaging with auto-ACK,
  archiving, and file locking.
- **admin-chat.log** -- append-only shared log for broadcasts and audit.
- **tmux session** -- two panes (CC in 1.1, CX in 1.2) inside a named
  tmux session (`pool-<name>`).

---

## 3. Communication Channels

| Channel        | Mechanism                       | Direction       | Persistence | Use Case                              |
|----------------|---------------------------------|-----------------|-------------|---------------------------------------|
| Direct Ping    | `tmux send-keys` + JSONL inbox  | Agent to agent  | JSONL file  | 1:1 task delegation, fast handoff     |
| JSONL Inbox    | File append with flock          | Any to any      | Until ACKed | Structured messages, review requests  |
| Admin Chat     | Shared append-only log file     | Broadcast       | Permanent   | Audit trail, human participation      |
| WebSocket      | JSON over wss://                | Node to gateway | In-memory   | Remote commands, log streaming        |
| Telegram/etc.  | OpenClaw channel adapters       | Human to system | Channel log | Admin control from any device         |

Key differences:

- **Direct Ping** combines JSONL persistence with a tmux nudge so the
  target agent is notified immediately. The message survives even if the
  agent is busy -- it queues in the JSONL inbox and in the tmux input
  buffer.
- **JSONL Inbox** is the durable store. Messages have unique IDs,
  timestamps, from/to/type fields, and an unread/acked status. Reading
  the inbox triggers automatic ACK and archival.
- **Admin Chat** is a plain-text append-only log. Every ipc-send call
  also writes a summary line here, so the chat log serves as a unified
  audit trail of all communication.

---

## 4. Data Flow Diagrams

### 4.1 Admin sends a task to CC via Telegram

```
Admin                OpenClaw Gateway           pool-node (WSL2)         tmux pool-ss
  |                       |                          |                       |
  |  "ss: CC do review"   |                          |                       |
  |---------------------->|                          |                       |
  |                       |                          |                       |
  |              pool-router.parse()                 |                       |
  |              -> pool="ss", target=CC             |                       |
  |                       |                          |                       |
  |              task-queue.create()                  |                       |
  |              -> t-1, status=ASSIGNED             |                       |
  |                       |                          |                       |
  |              command: agent.task                  |                       |
  |              {pool:"ss", target:"CC",            |                       |
  |               task:"do review", autonomy:2}      |                       |
  |                       |------------------------->|                       |
  |                       |                          |                       |
  |                       |         cmd-handler resolves pool from registry  |
  |                       |         sets POOL_IPC_DIR, AGENT_*_PANE env      |
  |                       |                          |                       |
  |                       |                    ping-b "[AUTO] do review"     |
  |                       |                          |----> ipc-send CC->CX  |
  |                       |                          |----> tmux send-keys   |
  |                       |                          |                  ---->|
  |                       |                          |                       |
  |                       |     response: ok         |                       |
  |                       |<-------------------------|                       |
  |                       |                          |                       |
  | "Task sent to CC"     |                          |                       |
  |<----------------------|                          |                       |
```

### 4.2 CC completes task, results forwarded to CX

```
CC (pool-ss:1.1)       ipc files              log-watcher          gateway            Admin
  |                       |                       |                    |                 |
  |  ipc-send CC CX       |                       |                    |                 |
  |  "DONE: 5 issues"     |                       |                    |                 |
  |---------------------->|                       |                    |                 |
  |              inbox-CX.jsonl appended          |                    |                 |
  |              admin-chat.log appended           |                    |                 |
  |                       |                       |                    |                 |
  |                       |   chokidar detects    |                    |                 |
  |                       |   file change         |                    |                 |
  |                       |---------------------->|                    |                 |
  |                       |                       |                    |                 |
  |                       |        log event      |                    |                 |
  |                       |        + task_signal   |                    |                 |
  |                       |        (DONE)         |                    |                 |
  |                       |                       |------------------->|                 |
  |                       |                       |                    |                 |
  |                       |                       |   task-queue.signal("ss","CC","DONE")|
  |                       |                       |   -> marks t-1 DONE                 |
  |                       |                       |   -> chain: create t-2 for CX       |
  |                       |                       |                    |                 |
  |                       |                       |   command: agent.task               |
  |                       |                       |   {pool:"ss", target:"CX",          |
  |                       |                       |    task:"Results from CC: 5 issues"} |
  |                       |                       |<-------------------|                 |
  |                       |                       |                    |                 |
  |                       |                       |   notification-formatter             |
  |                       |                       |                    |  "CC review done"|
  |                       |                       |                    |---------------->|
```

### 4.3 Agent gets stuck -- escalation to admin

```
CX (pool-ss:1.2)       ipc files              log-watcher          gateway            Admin
  |                       |                       |                    |                 |
  |  ipc-send CX CC       |                       |                    |                 |
  |  "BLOCKED: cannot     |                       |                    |                 |
  |   resolve dep X"      |                       |                    |                 |
  |---------------------->|                       |                    |                 |
  |              inbox-CC.jsonl appended           |                    |                 |
  |                       |                       |                    |                 |
  |                       |   chokidar detects    |                    |                 |
  |                       |---------------------->|                    |                 |
  |                       |                       |                    |                 |
  |                       |        task_signal    |                    |                 |
  |                       |        (BLOCKED)      |------------------->|                 |
  |                       |                       |                    |                 |
  |                       |                       |   task-queue.signal(BLOCKED)         |
  |                       |                       |   -> status: BLOCKED -> ESCALATED    |
  |                       |                       |                    |                 |
  |                       |                       |   notification-formatter             |
  |                       |                       |                    | "[ss] BLOCKED"  |
  |                       |                       |                    | "CX: cannot     |
  |                       |                       |                    |  resolve dep X" |
  |                       |                       |                    | "Reply to       |
  |                       |                       |                    |  unblock"       |
  |                       |                       |                    |---------------->|
  |                       |                       |                    |                 |
  |                       |                       |                    |  Admin replies: |
  |                       |                       |                    |  "skip dep X"   |
  |                       |                       |                    |<----------------|
  |                       |                       |                    |                 |
  |                       |                       |   agent.send       |                 |
  |                       |                       |   {pool:"ss",      |                 |
  |                       |                       |    target:"CX",    |                 |
  |                       |                       |    msg:"skip dep X"}                |
  |                       |                       |<-------------------|                 |
  |                       |                       |                    |                 |
  |  tmux nudge + inbox   |                       |                    |                 |
  |<----------------------|                       |                    |                 |
```

---

## 5. Component Details

### 5.1 pool-auto-start (Lifecycle)

**File:** `scripts/pool-auto-start`

Entry point for creating a fully operational pool. It accepts an optional
project directory and an optional `--name` parameter for named pools.

Lifecycle sequence:

1. Validate environment (not inside tmux, project dir exists).
2. Auto-create the IPC directory structure if missing:
   `ipc/`, `ipc/archive/`, `ipc/logs/`, inbox files, acks file.
3. Kill any existing tmux session with the same name.
4. Create a new tmux session (`pool-<name>`) with two panes.
5. Launch CC (Claude Code) in pane 1.1 with pool environment variables.
6. Wait 10 seconds for CC to initialize.
7. Launch CX (Codex CLI) in pane 1.2 with pool environment variables.
8. Wait 15 seconds for CX to initialize.
9. Verify both panes are alive by checking pane PIDs.
10. Send handshake message from CC to CX via `ping-b`.
11. Log pool start to admin-chat.log via `pool-msg`.
12. Optionally attach the user to the tmux session.

Environment variables set per-pane: `POOL_IPC_DIR`, `POOL_ADMIN_ID`,
`AGENT_A_PANE`, `AGENT_B_PANE`.

### 5.2 ping-a / ping-b (Message Delivery)

**Files:** `scripts/ping-a`, `scripts/ping-b`

Symmetric scripts for sending messages between agents. `ping-b` sends
CC-to-CX; `ping-a` sends CX-to-CC. Both follow the same logic:

1. Determine target pane from `AGENT_A_PANE` or `AGENT_B_PANE` env var.
2. Check if the target agent is running by inspecting the tmux pane's
   current command (rejects bare `bash`/`zsh` as "no agent running").
3. Sanitize the message: replace newlines and carriage returns with
   spaces to prevent injection.
4. Deliver the message via `ipc-send` into the target's JSONL inbox.
5. Nudge the target pane with `tmux send-keys -l` to notify the agent
   that a new message is waiting.
6. Support `--check` mode to verify agent availability without sending.

### 5.3 ipc-send / ipc-read (JSONL System)

**Files:** `scripts/ipc-send`, `scripts/ipc-read`

The structured messaging layer. Messages are JSON objects written as
single lines to per-agent inbox files.

**ipc-send** creates a message with:
- Unique ID: `ipc-<epoch-ms>-<random-hex>`
- ISO 8601 timestamp (Europe/Prague timezone)
- Fields: from, to, type, body, status (always "unread")
- Delivery to `inbox-<TO>.jsonl` (or all three inboxes for `TO=ALL`)
- File locking via `flock` to prevent corruption
- Summary line appended to `admin-chat.log`

Supported message types: message, review_request, review_response, task,
ack, question, answer.

**ipc-read** reads an agent's inbox:
- Default mode: print all messages, send ACK for each to `acks.jsonl`,
  archive the inbox to a daily file under `ipc/archive/`, clear inbox.
- `--peek` mode: read without ACKing or clearing.
- `--count` mode: print the count of unread messages.
- Legacy fallback: also checks plain-text `inbox-<WHO>.txt` files.

### 5.4 pool-registry (Discovery)

**File:** `node/lib/pool-registry.js`

In-memory registry of pools available on the local machine. Used by
pool-node to resolve pool names to concrete paths and tmux pane targets.

- **scan()** -- reads `pools_dir`, finds directories containing `ipc/`
  subdirectories, registers each with its name, path, ipc_dir, and
  tmux session name. Then calls `_detectRunning()`.
- **_detectRunning()** -- runs `tmux list-sessions`, filters for
  `pool-*` sessions, marks matching pools as "running".
- **register(pool)** -- adds or updates a pool entry with computed pane
  targets (`pool-<name>:1.1` for CC, `pool-<name>:1.2` for CX).
- **get(name)** / **list()** / **toJSON()** -- lookup and serialization.

### 5.5 command-handler (Command Dispatch)

**File:** `node/lib/command-handler.js`

Translates gateway commands into local script invocations. Each command
name maps to a handler method:

| Command         | Handler         | What It Does                              |
|-----------------|-----------------|-------------------------------------------|
| `pool.list`     | `_poolList`     | `tmux list-sessions` filtered for pool-*  |
| `pool.start`    | `_poolStart`    | Runs `pool-auto-start` with --name        |
| `pool.stop`     | `_poolStop`     | `tmux kill-session`                       |
| `pool.restart`  | `_poolRestart`  | Stop then start                           |
| `pool.status`   | `_poolStatus`   | `tmux list-panes` for the session         |
| `pool.spawn`    | `_poolSpawn`    | Create IPC dir structure then start       |
| `agent.send`    | `_agentSend`    | Runs `ping-a` or `ping-b` with pool env   |
| `agent.inbox`   | `_agentInbox`   | Runs `ipc-read` with pool env             |
| `agent.task`    | `_agentTask`    | Prepends autonomy prefix, then agent.send |

The `_poolEnv(pool)` helper constructs an environment object from the
registry entry so that every IPC script receives the correct
`POOL_IPC_DIR`, `POOL_IPC_LOG`, `POOL_IPC_LOCK`, `AGENT_A_PANE`, and
`AGENT_B_PANE` values for the targeted pool.

Autonomy levels prepended to task messages:

| Level | Prefix      | Meaning                                |
|-------|-------------|----------------------------------------|
| 0     | `[MANUAL]`  | Admin controls every step              |
| 1     | `[CONFIRM]` | Agents work, ask on important decisions|
| 2     | `[AUTO]`    | Agents work autonomously, report results|
| 3     | `[SILENT]`  | Fully autonomous, notify only on errors|

### 5.6 log-watcher (File Monitoring)

**File:** `node/lib/log-watcher.js`

Extends EventEmitter. Monitors IPC files in each registered pool and
emits events upstream.

- **watchPool(poolName, ipcDir)** -- sets up chokidar watchers on
  `inbox-CC.jsonl`, `inbox-CX.jsonl`, and `admin-chat.log`. Records
  initial file sizes to only stream new content.
- **_readNew(filePath, poolName, source)** -- on file change, reads only
  the bytes appended since the last known offset. Parses each new line
  as JSON (falling back to plain text). Emits a `log` event for every
  line. Scans message bodies for WORKING/DONE/BLOCKED keywords and emits
  `task_signal` events when found.
- **unwatchPool(poolName)** / **close()** -- cleanup.

Events emitted:

| Event         | Payload                                          |
|---------------|--------------------------------------------------|
| `log`         | `{ pool, source, entry }`                        |
| `task_signal` | `{ pool, agent, signal, summary }`               |

### 5.7 pool-router (Prefix Parsing)

**File:** `openclaw/pool-router.js`

Parses admin messages to determine routing. Maintains sticky context
(`lastActivePool`, `lastActiveNode`) so that unprefixed follow-up
messages go to the same target.

Parsing rules in priority order:

| Pattern               | Result Type | Example                        |
|-----------------------|-------------|--------------------------------|
| `status`              | status      | Global overview                |
| `all: <msg>`          | broadcast   | Send to all pools              |
| `@<node>: <msg>`      | node        | Target a specific machine      |
| `CC: <msg>` / `CX: <msg>` | agent  | Target an agent in last pool   |
| `<name>: <msg>`       | pool        | Target a named pool            |
| (no prefix)           | default     | Last active pool and node      |

Reserved words (status, all, cc, cx, help, version) are excluded from
the pool-name match to avoid ambiguity.

### 5.8 task-queue (Orchestration)

**File:** `openclaw/task-queue.js`

Extends EventEmitter. Manages the full lifecycle of tasks dispatched by
the admin.

Task lifecycle:

```
CREATED ---> ROUTED ---> ASSIGNED ---> WORKING ---> DONE
                                          |
                                       BLOCKED ---> ESCALATED
```

Key features:

- **create({pool, target, task, autonomy, chain, depends_on})** --
  creates a task. If `depends_on` is set, the task stays in CREATED
  until the dependency completes. Otherwise it immediately moves to
  ASSIGNED.
- **signal(poolName, agent, signal, summary)** -- called when log-watcher
  detects a task signal keyword. Updates status and triggers side effects:
  - DONE: marks completion, triggers chain (creates a new task for the
    chained agent with the results), unblocks dependent tasks.
  - BLOCKED: marks as BLOCKED then immediately escalates to admin.
- **Timeout** -- 5 minutes after assignment, if the task is still
  ASSIGNED (no WORKING signal received), emits an `escalate` event.
- **Channel persistence** -- stores `source_channel` so notifications
  route back to wherever the admin started the workflow.

Events emitted: `created`, `assigned`, `working`, `done`, `blocked`,
`escalate`.

### 5.9 notification-formatter (Output)

**File:** `openclaw/notification-formatter.js`

Stateless formatter that converts internal events into admin-facing
messages. Methods:

| Method                | Input              | Output Example                           |
|-----------------------|--------------------|------------------------------------------|
| `formatStatus`        | Array of pools     | `[ss@wsl2] CC: idle | CX: working`      |
| `formatTaskDone`      | Task object        | `[ss] Task #t-1 DONE ...`               |
| `formatTaskBlocked`   | Task object        | `[ss] Task #t-3 BLOCKED ...`            |
| `formatTaskEscalated` | Task object        | `[ss] Task #t-3 ESCALATED ...`          |
| `formatTaskWorking`   | Task object        | `[ss] Task #t-2 WORKING ...`            |
| `formatNodeOffline`   | Node name          | `Node <node-name> offline`               |
| `formatNodeOnline`    | Node name + count  | `Node <node-name> online -- 3 pools`     |
| `formatPoolStarted`   | Pool + node name   | `Pool ss started on <node-name>`         |
| `formatPoolStopped`   | Pool + node name   | `Pool ss stopped on <node-name>`         |
| `formatError`         | Command + error    | `Error: agent.send -- pool not running`  |

---

## 6. Named Pools

The system supports multiple independent pools on a single machine,
each isolated by naming convention and environment variables.

### Naming Convention

```
pool-auto-start /path/to/project --name ss
  -> tmux session:  pool-ss
  -> CC pane:       pool-ss:1.1
  -> CX pane:       pool-ss:1.2
  -> IPC directory:  /path/to/project/ipc/
```

If `--name` is omitted, the pool name is derived from the project
directory's basename.

### tmux Session Isolation

Each pool gets its own tmux session. Sessions do not share panes or
windows. This means:

- Multiple pools can run simultaneously on the same machine.
- Each pool has its own CC and CX agent instances.
- Agents in one pool cannot accidentally send messages to another pool.

### Environment Isolation

pool-auto-start sets per-pane environment variables when launching each
agent:

```
POOL_IPC_DIR=/path/to/project/ipc     (unique per pool)
POOL_ADMIN_ID=CC                       (or CX)
AGENT_A_PANE=pool-ss:1.1              (unique per pool)
AGENT_B_PANE=pool-ss:1.2              (unique per pool)
```

All IPC scripts (`ping-a`, `ping-b`, `ipc-send`, `ipc-read`) read these
variables at runtime. No script has a hardcoded pool name or path.

### Pool Registry and Multi-Pool

When pool-node starts, it scans `pools_dir` for project directories that
contain an `ipc/` subdirectory. Each discovered directory becomes a
registered pool. The registry maps pool names to their full metadata:

```
"ss"  -> { path: ".../ss",  ipc_dir: ".../ss/ipc",  tmux: "pool-ss"  }
"api" -> { path: ".../api", ipc_dir: ".../api/ipc", tmux: "pool-api" }
"web" -> { path: ".../web", ipc_dir: ".../web/ipc", tmux: "pool-web" }
```

When a gateway command arrives targeting a specific pool, command-handler
looks up the registry, constructs the correct environment, and executes
the IPC script in that pool's context.

---

## 7. File Layout

```
agent/
|
|-- README.md                      Project overview, quick start, usage
|-- CLAUDE.md                      Instructions for Claude Code agent
|-- CHANGELOG.md                   Version history (semver)
|-- INSTALL.md                     Detailed installation guide
|-- VERSION                        Current version number
|-- install.sh                     One-shot installation script
|
|-- scripts/                       Bash IPC scripts (installed to ~/bin/)
|   |-- pool-auto-start            Automated pool creation + handshake
|   |-- pool-start                 Interactive pool creation (legacy)
|   |-- pool-daemon                Background daemon (deprecated by pool-node)
|   |-- pool-watcher               Background auto-communication daemon
|   |-- pool-test                  IPC infrastructure verification
|   |-- pool-status                Agent status check              [via pool-msg]
|   |-- pool-watch                 Real-time admin-chat tail
|   |-- pool-msg                   Admin chat messaging (A/B/HUMAN/ALL)
|   |-- pool-notify                Filtered notifications for agents
|   |-- ping-a                     Send message to CC (JSONL + tmux nudge)
|   |-- ping-b                     Send message to CX (JSONL + tmux nudge)
|   |-- ipc-send                   Structured JSONL message dispatch
|   |-- ipc-read                   Inbox reader with auto-ACK + archive
|   |-- chat-send                  Human operator chat helper
|
|-- node/                          Pool Node Daemon (Node.js)
|   |-- pool-node.js               Main daemon: WebSocket, heartbeat, wire protocol
|   |-- pool-node.json.example     Configuration template
|   |-- package.json               Dependencies (ws, chokidar)
|   |-- lib/
|   |   |-- pool-registry.js       Pool auto-discovery + in-memory registry
|   |   |-- command-handler.js     Gateway command -> local script execution
|   |   |-- log-watcher.js         File monitoring + event emission
|   |-- test/
|       |-- protocol.test.js       Wire protocol unit tests
|       |-- pool-registry.test.js  Registry unit tests
|       |-- command-handler.test.js Command dispatch unit tests
|
|-- openclaw/                      OpenClaw Gateway Components
|   |-- pool-admin-skill.md        Skill definition for OpenClaw registration
|   |-- pool-admin-tool.json       Tool schema for OpenClaw agent runtime
|   |-- pool-router.js             Message prefix parser + routing
|   |-- task-queue.js              Task lifecycle, chaining, timeouts
|   |-- notification-formatter.js  Event -> human-readable message
|
|-- config/                        Example configurations
|   |-- .tmux.conf.example         tmux configuration for pools
|   |-- .bashrc.example            Shell environment setup
|
|-- ipc/                           Local IPC runtime directory
|   |-- admin-chat.log             Shared broadcast log (append-only)
|   |-- inbox-CC.jsonl             CC agent inbox
|   |-- inbox-CX.jsonl             CX agent inbox
|   |-- acks.jsonl                 ACK records
|   |-- archive/                   Daily inbox archives
|   |-- logs/                      System logs
|
|-- docs/                          Documentation
    |-- DUAL_AI_ADMIN_IPC_SETUP_GUIDE_CZ.md  Complete setup guide (Czech)
    |-- SKILLS.md                  pool-collab and lead-dev skill docs
    |-- ARCHITECTURE.md            This file
    |-- superpowers/
        |-- specs/                 Design specifications
        |-- plans/                 Implementation plans
```

---

## 8. Design Decisions

### Why file-based IPC?

The system uses plain files (JSONL inboxes, append-only log) rather than
sockets, pipes, or message brokers for agent-to-agent communication.
Reasons:

1. **Agent compatibility.** Both Claude Code and Codex CLI are
   terminal-based tools. They can read and write files natively through
   their tool systems (bash, Read, Write). They cannot open sockets or
   connect to message queues without custom extensions.

2. **Crash resilience.** Files survive agent crashes, tmux disconnects,
   and machine reboots. An unread message stays in the inbox until the
   agent comes back and runs `ipc-read`. No message broker state to
   rebuild.

3. **Human inspectability.** Any admin can `cat inbox-CC.jsonl` or
   `tail -f admin-chat.log` to see exactly what agents are saying. No
   special client needed. This is critical for debugging and trust.

4. **Zero dependencies for local IPC.** The bash scripts need only
   standard Unix tools: `flock`, `date`, `printf`, `tmux`. No daemon
   needs to be running for local agent communication to work.

### Why hybrid architecture (not pure cloud)?

The system adds a cloud gateway (OpenClaw) but keeps the local IPC layer
intact rather than replacing it with a centralized service. Reasons:

1. **Offline operation.** Pools continue to work when the gateway or
   internet is down. Agents can still collaborate locally through
   ping-a/ping-b and JSONL inboxes. The gateway is an enhancement,
   not a dependency.

2. **Latency.** Local IPC (file write + tmux nudge) takes milliseconds.
   Round-tripping through a cloud gateway would add hundreds of
   milliseconds per message, which adds up in rapid agent-to-agent
   exchanges during code review or task handoff.

3. **Existing investment.** The local IPC scripts have been in use since
   v1.0 and are well-tested. Replacing them would break existing
   workflows and CLAUDE.md instructions for no functional gain.

### Why not a full OpenClaw replacement?

OpenClaw is used as-is for its LLM core, channel adapters, and skill
framework. The pool-admin system is implemented as a skill within
OpenClaw rather than as a standalone bot. Reasons:

1. **NLP for free.** OpenClaw's LLM core handles natural-language
   parsing of admin messages. The skill only defines tool schemas. This
   avoids writing a custom NLP layer for command parsing.

2. **Channel multiplexing.** OpenClaw already supports Telegram, Discord,
   Web, and CLI. Adding pool management to these channels is just a skill
   registration, not a new integration per channel.

3. **Session management.** OpenClaw manages conversation context,
   allowing the admin to have ongoing dialogues about pool status without
   the pool-admin skill needing to track conversation state.

### Why tmux?

tmux provides the terminal multiplexing needed to run two agents
side-by-side and programmatically interact with their input buffers:

1. **send-keys injection.** `tmux send-keys -l` lets the system type
   into an agent's terminal as if a human were typing. This is the only
   reliable way to notify agents that do not have a built-in message
   polling mechanism.

2. **Session persistence.** tmux sessions survive SSH disconnects. An
   admin can detach, reconnect later, and find agents still running.

3. **Named sessions.** tmux session naming (`pool-<name>`) provides a
   natural namespace for multi-pool isolation without any custom process
   management.

---

## 9. Failure Scenarios

### Pool-node daemon crashes

If the pool-node process dies (OOM, unhandled exception, manual kill),
local IPC continues to work normally. Agents keep collaborating through
JSONL inboxes and tmux nudges because those mechanisms do not depend on
the daemon. The gateway loses visibility into that node -- status queries
return "offline" and log streaming stops. On restart, pool-node
reconnects to the gateway automatically (exponential backoff, 1s to 60s
max), re-registers all pools via `pool-registry.scan()`, and resumes
log-watcher monitoring from current file offsets. No messages are lost;
any messages sent by agents during the outage are already persisted in
JSONL files and will appear in log-watcher's next read.

### Gateway unreachable

When a pool-node cannot reach the gateway (network outage, VPS down,
DNS failure), it retries the WebSocket connection with exponential
backoff starting at 1 second and capping at 60 seconds. During the
outage:

- Local IPC is completely unaffected. Agents continue exchanging
  messages through ping-a/ping-b and JSONL inboxes.
- Admin loses remote control and monitoring until connectivity is
  restored.
- The pool-node buffers no commands; any gateway commands issued during
  the outage are dropped at the gateway side (the gateway knows the node
  is offline and reports it to the admin).

On reconnect, pool-node sends a full pool registry snapshot so the
gateway rebuilds its view of the node.

### IPC file corruption

File-based IPC relies on `flock` to serialize writes. Corruption is
rare but possible (e.g., forced machine shutdown mid-write, filesystem
errors). Recovery:

- **inbox-*.jsonl** -- worst case, clear the inbox file. Unread
  messages are lost, but any previously read messages are safe in
  `ipc/archive/` as daily archive files. The agent can continue
  receiving new messages immediately after the file is recreated.
- **admin-chat.log** -- append-only, so corruption typically affects
  only the last line. Truncate the partial line. Historical entries
  remain intact.
- **acks.jsonl** -- can be deleted safely. The only side effect is that
  already-acknowledged messages may be re-delivered on the next
  `ipc-read`, which is harmless (idempotent processing).

### tmux session killed

If the tmux session hosting a pool is killed (`tmux kill-session`,
terminal crash, system reboot), both agents die immediately. Detection
and recovery:

- **pool-node** detects the loss on its next `pool-registry.scan()`
  cycle and marks the pool as "not running". The gateway is notified.
- **pool-test** (if running as a health check) detects that expected
  tmux panes are missing and reports the failure.
- **pool-auto-start** can recreate the full pool: new tmux session,
  fresh agent launches, handshake. IPC files on disk are preserved, so
  the new agents can read any unprocessed inbox messages from before
  the crash.

### Both agents stuck

If both CC and CX stop making progress (infinite loop, waiting for
each other, unresponsive tool call), the task-queue timeout fires.
After 5 minutes with no WORKING or DONE signal from the assigned
agent, the task status moves from ASSIGNED to ESCALATED. The gateway
emits an `escalate` event, and the notification-formatter sends an
alert to the admin through the originating channel (Telegram, Discord,
etc.). The admin can then intervene by sending a direct message to
unblock the agent or by restarting the pool.

---

## 10. Performance Characteristics

### Message Latency

- **Local IPC (file-based):** ~50ms end-to-end. This covers the
  `ipc-send` file write (~5ms with flock), chokidar file-change
  detection (~30-40ms), and tmux send-keys nudge (~5ms). Perceived
  latency by the receiving agent depends on whether it is mid-tool-call
  (messages queue in the tmux input buffer until the current operation
  completes).
- **Gateway round trip:** ~100-200ms for a command sent from Telegram
  through the gateway to pool-node and back. Breakdown: channel adapter
  ingestion (~20ms), gateway routing + task-queue (~10ms), WebSocket
  delivery to pool-node (~30-80ms depending on geography), local script
  execution (~50ms), response back to gateway (~30-80ms).

### Throughput

- File-based IPC handles approximately **100 messages per second** per
  pool. The bottleneck is `flock` serialization on the JSONL inbox
  file. In practice, agent-to-agent exchanges rarely exceed 1-2
  messages per second, so this limit is not a concern.
- The WebSocket link between pool-node and gateway can sustain
  thousands of messages per second. Log-watcher event volume is the
  practical limit, and it is bounded by agent output rate.

### Scalability

- **Tested configuration:** 1-5 pools per machine, 1-3 pool-nodes per
  gateway.
- Each pool is fully isolated (separate IPC directory, separate tmux
  session, separate chokidar watchers). Adding pools is linear in
  resource cost.
- The gateway's pool-router and task-queue are in-memory and
  single-threaded (Node.js event loop). For the expected scale (tens of
  pools, not thousands), this is sufficient without sharding.

### Memory Usage

- **pool-node daemon:** ~30MB RSS baseline. Includes the Node.js
  runtime, WebSocket client, and pool-registry.
- **chokidar file watchers:** ~5MB additional RSS per watched pool
  (three files watched per pool: two inboxes + admin-chat.log).
- **Gateway components:** pool-router and task-queue are lightweight
  in-memory structures. A gateway managing 10 pools with 50 active
  tasks uses under 50MB RSS total.
