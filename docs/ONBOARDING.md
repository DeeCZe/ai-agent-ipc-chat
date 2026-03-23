# Onboarding Guide

**Dual AI Admin IPC v1.5.0 -- Your first day on the project.**

---

## 1. Welcome

This project is a communication framework that lets two AI CLI agents -- Claude Code (CC) and Codex CLI (CX) -- collaborate autonomously inside tmux sessions, with optional remote management through an OpenClaw gateway. It solves the problem of coordinating multiple AI agents across multiple machines from a single admin interface (Telegram, Discord, or CLI). Your role is to extend, maintain, and operate this system -- from the bash scripts that move messages between agents to the Node.js daemon that bridges local pools to the cloud.

---

## 2. Mental Model

Start here. Everything else builds on this picture.

Two AI agents run side-by-side in a tmux session. The left pane is CC (Claude Code), the right pane is CX (Codex CLI). They need to talk to each other: delegate tasks, request reviews, report results. But neither agent has a built-in messaging API. They are terminal programs that read input and write output.

The simplest solution: files. Agent CC writes a JSON line to CX's inbox file. A bash script then types a nudge into CX's tmux pane so it knows to check. CX reads the inbox, processes the message, writes its response to CC's inbox file, and nudges CC's pane. That is the entire local IPC layer -- append-only JSONL files plus `tmux send-keys`. No daemon needed, no dependencies beyond standard Unix tools.

A "pool" is one tmux session containing one CC and one CX, pointed at one project directory. You can run multiple pools on one machine: `pool-api`, `pool-webapp`, `pool-docs`. Each pool has its own IPC directory with its own inbox files and chat log. Pools are isolated by environment variables, not by code.

Now add remote management. A lightweight Node.js daemon (`pool-node`) runs on each machine. It connects over WebSocket to an OpenClaw gateway on a VPS. The gateway accepts commands from the admin (typing on a phone in Telegram, for example), routes them to the right node and pool, and the daemon translates them into the same local bash scripts: `ping-a`, `ping-b`, `ipc-send`. The gateway also receives live log streams back from every pool and formats them into human-readable notifications.

The key insight: the gateway does not replace local IPC. It wraps it. If the internet goes down, agents keep collaborating locally. The gateway is an enhancement layer, not a dependency.

---

## 3. Key Concepts

| Term | Meaning |
|------|---------|
| **Pool** | One tmux session with two agent panes (CC + CX) and a shared IPC directory. Named `pool-<name>`. |
| **Node** | One machine running `pool-node.js`. Hosts one or more pools. Identified by name (e.g. `wsl2-niksa`). |
| **CC** | Claude Code -- the AI agent in tmux pane `pool-<name>:1.1`. Typically the lead developer. |
| **CX** | Codex CLI -- the AI agent in tmux pane `pool-<name>:1.2`. Typically the supporting agent. |
| **IPC** | Inter-Process Communication. Here: file-based messaging between CC and CX using JSONL inboxes and a shared chat log. |
| **Named Pool** | A pool with an explicit `--name` parameter. Enables multiple isolated pools on one machine. |
| **Gateway** | The OpenClaw instance (cloud/VPS) that the admin talks to. Routes commands to nodes over WebSocket. |
| **Skill** | An OpenClaw plugin. `pool-admin` is the skill that exposes pool management as tool calls to the gateway's LLM. |
| **Task Queue** | Gateway-side orchestration: tracks task lifecycle (CREATED through DONE), supports chaining and timeouts. |
| **Autonomy Level** | Controls how much human approval an agent needs: 0=MANUAL, 1=CONFIRM, 2=AUTO (default), 3=SILENT. |

---

## 4. How Messages Flow

Trace a single message: admin types "api: CC review auth module" in Telegram.

**Step 1 -- Gateway receives message.**
OpenClaw's channel adapter delivers the raw text to the `pool-admin` skill.

**Step 2 -- PoolRouter parses the prefix.**
`openclaw/pool-router.js` matches `api:` as a pool name. Result: `{ type: 'pool', pool: 'api', message: 'CC review auth module' }`. The router stores `api` as `lastActivePool` for sticky context on follow-up messages.

**Step 3 -- TaskQueue creates a task.**
`openclaw/task-queue.js` creates task `t-1` with `pool: 'api'`, `target: 'CC'`, `status: 'ASSIGNED'`, `autonomy: 2`. A 5-minute timeout starts.

**Step 4 -- Gateway sends command to node.**
A WebSocket message goes to the pool-node daemon on the machine hosting the `api` pool:
```json
{ "type": "command", "id": "c-17", "command": "agent.task", "args": { "pool": "api", "target": "CC", "task": "review auth module", "autonomy": 2 } }
```

**Step 5 -- CommandHandler resolves pool context.**
`node/lib/command-handler.js` looks up `api` in the PoolRegistry, gets the IPC directory path and tmux pane targets. `_agentTask()` prepends `[AUTO]` to the message, then delegates to `_agentSend()`.

**Step 6 -- Local script execution.**
CommandHandler runs `ping-b '[AUTO] review auth module'` with environment variables pointing to the `api` pool's IPC directory and pane targets.

**Step 7 -- ping-b delivers the message.**
`scripts/ping-b` calls `ipc-send CC CX message "[AUTO] review auth module"`, which appends a JSON line to `inbox-CX.jsonl`. It also appends a summary line to `admin-chat.log`. Then it runs `tmux send-keys -l` to type a nudge into CX's pane.

Wait -- this message is for CC, not CX. Let me correct: when `target` is CC, CommandHandler runs `ping-a` (not `ping-b`). `ping-a` writes to `inbox-CC.jsonl` and nudges pane `pool-api:1.1`.

**Step 8 -- CC reads the inbox.**
CC sees the tmux nudge, runs `ipc-read CC`, gets the message, and starts working.

**Step 9 -- LogWatcher streams the update.**
`node/lib/log-watcher.js` detects the change to `inbox-CC.jsonl` via chokidar, reads the new bytes, and emits a `log` event. The daemon sends it upstream to the gateway.

**Step 10 -- Admin gets confirmation.**
`openclaw/notification-formatter.js` formats the event and sends it back through Telegram: "Task sent to CC in pool api."

---

## 5. How Tasks Work

Trace a chained task: admin says "api: CC review auth, then CX fix the issues."

1. **TaskQueue creates task t-1**: `pool: 'api'`, `target: 'CC'`, `task: 'review auth'`, `chain: 'CX'`, `status: 'ASSIGNED'`.

2. **CC receives the task** via the message flow above. CC starts working.

3. **CC sends a progress update**: `ipc-send CC CX message "WORKING on auth review"`. LogWatcher detects the `WORKING` keyword and emits a `task_signal` event. TaskQueue updates t-1 to `status: 'WORKING'`. NotificationFormatter sends "[api] Task #t-1 WORKING" to the admin.

4. **CC completes the task**: `ipc-send CC CX message "DONE: found 5 issues in auth.ts"`. LogWatcher detects `DONE` and emits the signal.

5. **TaskQueue processes DONE on t-1**:
   - Marks t-1 as `status: 'DONE'`, stores the summary.
   - Sees `chain: 'CX'` -- creates a new task t-2: `pool: 'api'`, `target: 'CX'`, `task: 'Results from CC: found 5 issues in auth.ts'`, `status: 'ASSIGNED'`.
   - Calls `_unblock()` to check if any tasks had `depends_on: 't-1'`.

6. **CX receives t-2** through the same message delivery flow. CX works on fixing the issues.

7. **If CX gets stuck**: CX sends `ipc-send CX CC message "BLOCKED: cannot resolve dependency X"`. LogWatcher detects `BLOCKED`. TaskQueue marks the task `BLOCKED`, then immediately `ESCALATED`. NotificationFormatter sends an alert to the admin with the block reason and instructions to reply.

8. **Timeout fallback**: If CC never sends a `WORKING` signal within 5 minutes of assignment, TaskQueue emits an `escalate` event. The admin gets a notification that the task may be stuck.

---

## 6. Where Things Live

```
agent/
|
|-- scripts/                        <-- START HERE. Read these first.
|   |-- ipc-send                    Core: writes JSONL messages to inboxes
|   |-- ipc-read                    Core: reads inbox, ACKs, archives
|   |-- ping-a                      Delivers message to CC (ipc-send + tmux nudge)
|   |-- ping-b                      Delivers message to CX (ipc-send + tmux nudge)
|   |-- pool-auto-start             Creates tmux session, launches agents, handshake
|   |-- pool-test                   Health check for IPC infrastructure
|   |-- pool-msg                    Legacy plain-text admin chat messaging
|   |-- pool-watcher                Background daemon for auto-communication
|   |-- pool-daemon                 DEPRECATED -- use pool-node instead
|   |-- pool-watch                  Tail admin-chat.log in real time
|   |-- pool-notify                 Filtered notifications for agents
|   |-- chat-send                   Human operator shortcut for pool-msg
|
|-- node/                           <-- YOU WILL MODIFY THESE MOST.
|   |-- pool-node.js                Main daemon: WS connect, heartbeat, command dispatch
|   |-- lib/
|   |   |-- command-handler.js      Maps gateway commands to local script calls
|   |   |-- pool-registry.js        Discovers pools by scanning for ipc/ directories
|   |   |-- log-watcher.js          Watches IPC files, emits log + task_signal events
|   |-- test/
|   |   |-- protocol.test.js        Wire protocol message building/parsing
|   |   |-- pool-registry.test.js   Registry scan and lookup
|   |   |-- command-handler.test.js Command dispatch and env construction
|   |-- package.json                Dependencies: ws, chokidar (v3)
|
|-- openclaw/                       <-- GATEWAY-SIDE LOGIC.
|   |-- pool-router.js              Parses message prefixes to determine routing target
|   |-- task-queue.js               Task lifecycle, chaining, timeouts, escalation
|   |-- notification-formatter.js   Converts internal events to admin-facing messages
|   |-- pool-admin-tool.json        OpenClaw tool schema (pool.status, agent.send, etc.)
|   |-- pool-admin-skill.md         LLM skill prompt for pool administration
|
|-- ipc/                            <-- RUNTIME DATA (per-pool, created by pool-auto-start).
|   |-- inbox-CC.jsonl              CC's message inbox (JSONL, one line per message)
|   |-- inbox-CX.jsonl              CX's message inbox
|   |-- admin-chat.log              Append-only shared log (audit trail)
|   |-- acks.jsonl                  ACK records from ipc-read
|   |-- archive/                    Daily inbox archives (after ipc-read clears inbox)
|
|-- docs/                           <-- DOCUMENTATION.
|   |-- ARCHITECTURE.md             Deep design: all three layers, data flow diagrams
|   |-- WIRE_PROTOCOL.md            WebSocket message types and fields
|   |-- SKILLS.md                   pool-collab and lead-dev skill documentation
|
|-- CLAUDE.md                       Instructions for the Claude Code agent itself
|-- README.md                       Project overview, quick start, usage reference
|-- CHANGELOG.md                    Semver version history
|-- VERSION                         Current version number (1.5.0)
|-- install.sh                      One-shot installer
```

**Reading order for your first day:**
1. This file (you are here)
2. `scripts/ipc-send` and `scripts/ipc-read` -- the atomic messaging primitives
3. `scripts/ping-a` -- see how ipc-send + tmux nudge combine
4. `node/lib/command-handler.js` -- see how gateway commands map to scripts
5. `node/pool-node.js` -- the daemon lifecycle
6. `openclaw/pool-router.js` and `openclaw/task-queue.js` -- gateway-side logic
7. `docs/ARCHITECTURE.md` -- the full picture with diagrams

---

## 7. Common Workflows

| I want to... | Do this |
|--------------|---------|
| Start a new pool | `pool-auto-start /path/to/project --name mypool` |
| Start a pool with default name | `pool-auto-start /path/to/project` (name derived from directory basename) |
| Send a message to CX | `ping-b "message"` |
| Send a message to CC | `ping-a "message"` |
| Send a structured message | `ipc-send CC CX review_request "Review auth module"` |
| Check agent inboxes | `ipc-read CC --peek` (read without clearing) |
| Check unread count | `ipc-read CX --count` |
| Check pool health | `pool-test --name mypool` |
| Watch the chat log live | `pool-watch` |
| Attach to a running pool | `tmux attach -t pool-mypool` |
| Run multiple pools | Use `--name` on each: `pool-auto-start /proj/api --name api` and `pool-auto-start /proj/web --name web` |
| Start the node daemon | `cd node && npm install && node pool-node.js` |
| Run tests | `cd node && npm test` |
| Add a new gateway command | Add a handler method to `node/lib/command-handler.js`, register it in the `handlers` map in `execute()` |
| Change message routing logic | Edit `openclaw/pool-router.js` -- modify the `parse()` method's regex chain |
| Add a new notification type | Add a `format*` method to `openclaw/notification-formatter.js` |
| Add a new task lifecycle state | Modify `openclaw/task-queue.js` -- update the `signal()` method and emit a new event |
| Add a new IPC file to watch | Edit `node/lib/log-watcher.js` -- add the file path to the `files` array in `watchPool()` |

---

## 8. Design Decisions You Should Know

These are the non-obvious choices. Understanding the "why" will save you from accidentally undoing them.

### Why file-based IPC instead of sockets or a message broker?

Both CC and CX are terminal tools. They can read and write files through their built-in tool systems (bash, Read, Write). They cannot open sockets or connect to Redis without custom extensions. Files also survive crashes -- if CX dies mid-task, the unread messages sit in `inbox-CX.jsonl` waiting for it to come back. And anyone can debug the system with `cat` and `tail -f`. No special tooling required.

### Why hybrid architecture instead of pure OpenClaw?

The local IPC layer (bash scripts + JSONL files) has been in production since v1.0 and works offline. The OpenClaw gateway was added in v1.5.0 as a remote management layer. It wraps the local scripts rather than replacing them. If the internet or gateway goes down, agents continue collaborating locally without interruption. This also keeps latency low for agent-to-agent exchanges -- a local file write is milliseconds, not the hundreds of milliseconds a cloud round-trip would add.

### Why tmux?

AI agents need an interactive terminal. tmux provides: (1) `send-keys` injection to type into an agent's input as if a human were typing, which is the only reliable way to notify these agents; (2) session persistence across SSH disconnects; (3) named sessions (`pool-<name>`) as a natural namespace for multi-pool isolation. There is no lighter-weight alternative that provides all three.

### Why JSONL instead of SQLite?

JSONL is append-only, requires no dependencies, and is human-readable with standard Unix tools. `flock` provides concurrency safety. Each inbox file is small (cleared after reading), so query performance is irrelevant. SQLite would add a binary dependency and make debugging harder for zero practical benefit at this scale.

### Why CommonJS instead of ESM?

chokidar v3 (our file watcher) is CommonJS. chokidar v4 is ESM-only and introduced breaking changes. Since `pool-node.js` and all its modules use `require()`, switching to ESM would mean upgrading chokidar (risking regressions) and rewriting all imports. The tradeoff is not worth it until the Node.js ecosystem settles.

---

## 9. Testing

### Running tests

```bash
cd node && npm test
```

This runs all `*.test.js` files in `node/test/` using Node.js built-in test runner (`node --test`). No test framework dependency.

### What tests cover

| Test file | Covers |
|-----------|--------|
| `protocol.test.js` | Wire protocol message building (`buildRegister`, `buildHeartbeat`, `buildResponse`) and parsing (`parseCommand`). Verifies JSON structure and field presence. |
| `pool-registry.test.js` | Pool discovery (`scan()`), registration, lookup (`get()`), and tmux session detection. |
| `command-handler.test.js` | Command dispatch mapping, environment construction (`_poolEnv()`), and argument handling for each command type. |

### Adding new tests

1. Create a file in `node/test/` named `your-module.test.js`.
2. Use `require('node:test')` for `describe` and `it`, and `require('node:assert')` for assertions.
3. Import the module under test from `../lib/your-module.js` or `../pool-node.js`.
4. Run with `npm test` -- it picks up all `test/*.test.js` files automatically.

### Testing shell scripts

There is no automated test harness for the bash scripts in `scripts/`. The `pool-test` script serves as a manual integration check -- it verifies tmux sessions, pane status, script availability, IPC directory structure, and attempts a test ping. Run it after any change to the scripts:

```bash
pool-test --name mypool
```

---

## 10. Gotchas

Things that will bite you if you do not know about them.

**ipc-read clears the inbox after reading.** The default mode archives messages to `ipc/archive/inbox-<WHO>-<YYYYMMDD>.jsonl` and then truncates the inbox file. If you read twice, the second read returns `(empty)`. Use `--peek` to read without clearing. This is by design -- it prevents agents from re-processing old messages.

**tmux send-keys needs the `-l` flag for literal text.** Without `-l`, tmux interprets characters like `C-` as control sequences. The ping scripts always use `-l`. If you add a new script that types into a tmux pane, use `-l` or you risk injecting control characters.

**chokidar v4 is ESM-only. We use v3.** Do not upgrade chokidar to v4. It will break all `require()` imports in the node daemon. If you see a vulnerability warning for chokidar v3, assess the actual risk before upgrading.

**pool-daemon is deprecated. Use pool-node.** `scripts/pool-daemon` is the old background watcher from before v1.5.0. `node/pool-node.js` replaces it with WebSocket connectivity and the full command handler. The old script still exists in the repo but should not be used.

**Multiple pools need unique names.** If you run `pool-auto-start /proj/a --name api` and then `pool-auto-start /proj/b --name api`, the second call kills the first pool's tmux session before creating its own. Each pool must have a distinct `--name` value. When `--name` is omitted, it defaults to the project directory's basename.

**The handshake message is in Czech.** `pool-auto-start` sends a Czech-language greeting from CC to CX. This is an artifact of the project's origin. If you localize the system, update the `HANDSHAKE_MSG` variable in `scripts/pool-auto-start` (line 162).

**Environment variables drive all path resolution.** No script has hardcoded pool paths. `POOL_IPC_DIR`, `AGENT_A_PANE`, `AGENT_B_PANE`, and `POOL_ADMIN_ID` must be set correctly for every context. `pool-auto-start` sets them per-pane at launch, and `command-handler.js` constructs them per-command via `_poolEnv()`. If messages go to the wrong pool, check these variables first.

**ipc-send falls back silently on flock failure.** If `flock` cannot acquire the lock within 5 seconds, `ipc-send` writes the message anyway without the lock. This prioritizes message delivery over perfect concurrency safety. In practice, collisions are rare because agents alternate between reading and writing.

---

## 11. Next Steps

Once you have the mental model and can run `pool-test` successfully, dig deeper:

| Document | What you will learn |
|----------|---------------------|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Full three-layer design, data flow diagrams, component details, named pool isolation, all design decisions |
| [WIRE_PROTOCOL.md](WIRE_PROTOCOL.md) | WebSocket message types, fields, and examples for node-gateway communication |
| [SKILLS.md](SKILLS.md) | pool-collab and lead-dev skill documentation for CC-CX collaboration patterns |
| OPERATIONS.md *(planned)* | Installation, deployment, monitoring, and maintenance procedures |
| DEVELOPMENT.md *(planned)* | Contributing guidelines, coding standards, release process |
