# Multi-Pool Management & OpenClaw Integration

**Date:** 2026-03-25
**Status:** Reviewed
**Version:** 2.0.0 (target)

## Summary

Upgrade the agent IPC system from single-pool-with-workarounds to true multi-pool architecture, and integrate pool management into OpenClaw as a first-class plugin. This enables controlling multiple CC-CX pools across machines from any messaging channel (WhatsApp, Telegram, Discord) or the OpenClaw Control UI.

## Problem Statement

The current IPC system (v1.5.0) has three critical limitations:

1. **Single-pool defaults** — 6 bash scripts fallback to `/root/projekty/creator/ipc` when `POOL_IPC_DIR` is unset, silently operating on the wrong pool
2. **Hardcoded session names** — `ping-a`, `ping-b`, `pool-watcher` assume tmux session named `pool` exists
3. **No central management** — pools run independently with no unified status view, no cross-pool task routing, no remote control

## Goals

- Any number of pools can run simultaneously on one machine without conflicts
- OpenClaw can start/stop/monitor pools on any connected node
- Users can interact with pools from any OpenClaw messaging channel
- Zero breaking changes to existing single-pool setups that have correct env vars

## Non-Goals

- Multi-tenant / multi-user access control (OpenClaw is single-user)
- Agent-to-agent communication across different pools (future scope)
- Replacing the local IPC scripts (they remain the ground truth)

---

## Architecture

### Current (v1.5.0)

```
[OpenClaw Gateway] --wss--> [pool-node.js] --exec--> [bash scripts] --files--> [ipc/]
                                                                                  ^
                                                           single pool, hardcoded defaults
```

### Target (v2.0.0)

```
┌──────────────────────────────────────────────────────┐
│  OpenClaw Gateway                                    │
│  ┌────────────────────────────────────────────────┐  │
│  │  pool-manager plugin                           │  │
│  │  ├── NodeRegistry    (connected pool-nodes)    │  │
│  │  ├── PoolRouter      (message → command)       │  │
│  │  ├── TaskQueue       (persistent, cross-pool)  │  │
│  │  └── PoolNotifier    (events → channels)       │  │
│  └────────────┬───────────────────────────────────┘  │
│               │ gateway methods (pool.*, agent.*)     │
│  ┌────────────┴───────────────────────────────────┐  │
│  │  Existing channels: WhatsApp, Telegram, etc.   │  │
│  └────────────────────────────────────────────────┘  │
└───────────────┬──────────────────────────────────────┘
                │ WSS (existing wire protocol)
      ┌─────────┴──────────┐
      │                    │
┌─────┴─────┐        ┌────┴──────┐
│  Node A   │        │  Node B   │     pool-node.js instances
│  (VPS)    │        │  (laptop) │
├───────────┤        ├───────────┤
│ pool-     │        │ pool-     │     auto-discovered via ipc/ dirs
│ creator   │        │ webapp    │
│ pool-     │        └───────────┘
│ agent     │
└───────────┘
```

### Key Principle

**Local scripts are the execution layer.** OpenClaw and pool-node never bypass them. The command chain is always: OpenClaw → pool-node → bash script → filesystem. This preserves the simplicity and debuggability of the current system.

---

## Component Design

### Part 1: Multi-Pool Script Hardening

**Scope:** `/root/projekty/agent/scripts/`

#### 1.1 Remove Hardcoded Fallback Paths

**Affected files:** `ipc-send`, `ipc-read`, `pool-msg`, `pool-notify`, `pool-watcher`, `pool-daemon`

**Current (broken for multi-pool):**
```bash
IPC_DIR="${POOL_IPC_DIR:-/root/projekty/creator/ipc}"
```

**New behavior:**
```bash
IPC_DIR="${POOL_IPC_DIR:-}"
if [ -z "$IPC_DIR" ]; then
  echo "ERROR: POOL_IPC_DIR not set." >&2
  echo "Use: eval \$(pool-env POOL_NAME)  or  export POOL_IPC_DIR=/path/to/project/ipc" >&2
  exit 1
fi
```

**No auto-discovery by working directory.** Agents frequently `cd` into subdirectories during work — relative path discovery (`./ipc/`) would silently target wrong locations. Only the explicit env var is supported. The `pool-env` helper and `pool-auto-start` both set this correctly.

#### 1.2 Multi-Pool ping-a / ping-b

**Current (broken):**
```bash
if ! tmux has-session -t pool 2>/dev/null; then
```

**New: add `--pool NAME` flag + auto-discovery:**
```bash
# Parse --pool flag
POOL_NAME=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --pool) POOL_NAME="$2"; shift 2 ;;
    --check) CHECK_ONLY=1; shift ;;
    *) MSG="$1"; shift ;;
  esac
done

# Resolve target pane
if [ -n "$AGENT_B_PANE" ]; then
  TARGET="$AGENT_B_PANE"
elif [ -n "$POOL_NAME" ]; then
  TARGET="pool-${POOL_NAME}:1.2"
else
  # Auto-discover: find any pool-* session
  SESSION=$(tmux list-sessions -F '#{session_name}' 2>/dev/null | grep '^pool' | head -1)
  if [ -z "$SESSION" ]; then
    echo "ERROR: No pool session found. Use --pool NAME or set AGENT_B_PANE" >&2
    exit 1
  fi
  TARGET="${SESSION}:1.2"
fi
```

#### 1.3 Multi-Pool pool-watcher

**Current:** Hardcoded `SESSION="pool"`, watches single session.

**New:** Watch all `pool-*` sessions, report per-pool status:
```bash
# Discover all pool sessions
discover_pools() {
  tmux list-sessions -F '#{session_name}' 2>/dev/null | grep '^pool' || true
}

# Main loop watches all discovered pools
while true; do
  POOLS=$(discover_pools)
  for SESSION in $POOLS; do
    check_pool_health "$SESSION"
  done
  sleep "${POLL_INTERVAL:-10}"
done
```

#### 1.4 New Helper: pool-env

**Purpose:** Set environment for a specific pool in current shell.

```bash
#!/bin/bash
# Usage: eval $(pool-env creator)
#        eval $(pool-env --dir /root/projekty/creator)

POOL_NAME="$1"

if [ "$1" = "--dir" ]; then
  PROJECT_DIR="$2"
  POOL_NAME=$(basename "$PROJECT_DIR")
else
  # Search common locations
  for base in /root/projekty ~/projekty; do
    if [ -d "$base/$POOL_NAME/ipc" ]; then
      PROJECT_DIR="$base/$POOL_NAME"
      break
    fi
  done
fi

if [ -z "$PROJECT_DIR" ] || [ ! -d "$PROJECT_DIR/ipc" ]; then
  echo "echo 'ERROR: Pool $POOL_NAME not found'" >&2
  exit 1
fi

cat <<EOF
export POOL_IPC_DIR="$PROJECT_DIR/ipc"
export POOL_IPC_LOG="$PROJECT_DIR/ipc/admin-chat.log"
export POOL_IPC_LOCK="$PROJECT_DIR/ipc/.lock"
export AGENT_A_PANE="pool-${POOL_NAME}:1.1"
export AGENT_B_PANE="pool-${POOL_NAME}:1.2"
export POOL_ADMIN_ID="${POOL_ADMIN_ID:-CC}"
EOF
```

#### 1.5 Remove Deprecated pool-daemon

`pool-daemon` is superseded by `pool-node.js`. Remove from scripts/, update install.sh, note in CHANGELOG.

---

### Part 2: Pool-Node.js Improvements

**Scope:** `/root/projekty/agent/node/`

#### 2.1 Persistent Task State

**Problem:** TaskQueue is in-memory only — crash loses all task state.

**Solution:** Append-only JSONL file per pool:

```javascript
// lib/task-store.js
class TaskStore {
  constructor(ipcDir) {
    this.path = path.join(ipcDir, 'tasks.jsonl');
  }

  append(task) {
    const line = JSON.stringify({ ...task, updated: new Date().toISOString() });
    fs.appendFileSync(this.path, line + '\n');
  }

  load() {
    // Replay JSONL, last entry per task_id wins
    if (!fs.existsSync(this.path)) return new Map();
    const tasks = new Map();
    const lines = fs.readFileSync(this.path, 'utf-8').trim().split('\n');
    for (const line of lines) {
      if (!line) continue;
      const task = JSON.parse(line);
      tasks.set(task.id, task);
    }
    return tasks;
  }

  compact() {
    // Rewrite file keeping only non-terminal tasks (removes DONE/CANCELLED entries)
    const tasks = this.load();
    const active = [...tasks.values()].filter(t =>
      !['DONE', 'CANCELLED', 'ESCALATED'].includes(t.status)
    );
    fs.writeFileSync(this.path, active.map(t => JSON.stringify(t)).join('\n') + '\n');
  }
}
```

**Compaction strategy:** `compact()` is called on startup after `load()`, and optionally via a daily cron. Terminal tasks (DONE, CANCELLED, ESCALATED) are removed from the active file. Historical task data is preserved in daily archives (`ipc/archive/tasks-YYYYMMDD.jsonl`) written before compaction.
```

#### 2.2 Health Endpoint

Local HTTP endpoint for monitoring (not exposed externally):

```javascript
// In pool-node.js, after WebSocket setup
const http = require('http');
const healthServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      node: config.name,
      connected: ws.readyState === WebSocket.OPEN,
      pools: registry.toJSON(),
      uptime: process.uptime(),
      tasks: { pending: taskQueue.pending().length, active: taskQueue.active().length }
    }));
  } else {
    res.writeHead(404);
    res.end();
  }
});
healthServer.listen(config.health_port || 18790, '127.0.0.1');
```

#### 2.3 Graceful Shutdown

```javascript
async function shutdown(signal) {
  console.log(`[pool-node] ${signal} received, shutting down...`);

  // 1. Stop accepting new commands
  shuttingDown = true;

  // 2. Notify gateway
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'deregister', node: config.name }));
  }

  // 3. Wait for active tasks (max 30s) using event-driven drain
  await Promise.race([
    taskQueue.drain(),  // resolves when no WORKING/ASSIGNED tasks remain
    new Promise(r => setTimeout(r, 30000)),
  ]);

  // 4. Close connections
  logWatcher.close();
  ws.close();
  healthServer.close();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
```

#### 2.4 Full State Dump on Reconnect

**Current:** After reconnect, sends only `register` message.

**New:** After register ACK, send full state including active tasks:

```javascript
function onReconnect() {
  // Send register
  ws.send(buildRegister(config.name, config.token, registry.toJSON(), version));

  // After register succeeds, dump active task state
  const activeTasks = taskQueue.list({ status: ['WORKING', 'ASSIGNED'] });
  for (const task of activeTasks) {
    ws.send(buildTaskSignal(config.name, task.pool, task.agent, task.status, task.summary, task.id));
  }
}
```

#### 2.5 New Commands

Add to command-handler.js:

| Command | Purpose |
|---------|---------|
| `pool.logs` | Return last N lines of admin-chat.log |
| `pool.health` | Detailed pool health (uptime, agent PIDs, disk usage of ipc/) |
| `task.list` | List tasks with optional status/pool filter |
| `task.cancel` | Cancel a running task (sends SIGINT to agent) |
| `node.info` | Node metadata (hostname, OS, uptime, pool count) |

---

### Part 3: OpenClaw Pool Plugin

**Scope:** New plugin at `/root/projekty/openclaw/extensions/pool-manager/`

#### 3.1 Plugin Structure

```
extensions/pool-manager/
├── openclaw.plugin.json          # Plugin manifest
├── src/
│   ├── plugin.ts                 # Main plugin entry (registers everything)
│   ├── node-registry.ts          # Track connected pool-node instances
│   ├── pool-router.ts            # Parse natural language → commands
│   ├── task-queue.ts             # Cross-node persistent task tracking
│   ├── ws-handler.ts             # WebSocket server for pool-node connections
│   └── notifier.ts               # Event → channel notification bridge
└── package.json
```

#### 3.2 Plugin Manifest

```json
{
  "id": "pool-manager",
  "name": "Pool Manager",
  "description": "Manage CC-CX agent pools across nodes",
  "version": "2.0.0",
  "kind": "service"
}
```

#### 3.3 Plugin Entry Point

```typescript
// src/plugin.ts
import type { OpenClawPluginApi } from '@openclaw/types';
import { NodeRegistry } from './node-registry';
import { PoolRouter } from './pool-router';
import { TaskQueue } from './task-queue';
import { createWsHandler } from './ws-handler';
import { PoolNotifier } from './notifier';

export default function poolManagerPlugin(api: OpenClawPluginApi) {
  const nodeRegistry = new NodeRegistry();
  const taskQueue = new TaskQueue(api.runtime.stateDir);
  const router = new PoolRouter(nodeRegistry);
  const notifier = new PoolNotifier(api);

  // --- Gateway Methods (RPC) ---

  api.registerGatewayMethod('pool.list', async () => {
    return nodeRegistry.allPools();
  });

  // Helper: resolve node automatically when not specified
  function resolveNode(pool: string, node?: string): string {
    if (node) return node;
    return nodeRegistry.findNodeForPool(pool);
  }

  api.registerGatewayMethod('pool.status', async ({ params }) => {
    const { pool } = params;
    const node = resolveNode(pool, params.node);
    return nodeRegistry.sendCommand(node, 'pool.status', { pool });
  });

  api.registerGatewayMethod('pool.start', async ({ params }) => {
    const { pool, project } = params;
    const node = resolveNode(pool, params.node);
    const result = await nodeRegistry.sendCommand(node, 'pool.start', { project, name: pool });
    notifier.emit('pool.started', { pool, node });
    return result;
  });

  api.registerGatewayMethod('pool.stop', async ({ params }) => {
    const { pool } = params;
    const node = resolveNode(pool, params.node);
    const result = await nodeRegistry.sendCommand(node, 'pool.stop', { pool });
    notifier.emit('pool.stopped', { pool, node });
    return result;
  });

  api.registerGatewayMethod('pool.spawn', async ({ params }) => {
    const { pool, project } = params;
    const node = resolveNode(pool, params.node);
    return nodeRegistry.sendCommand(node, 'pool.spawn', { project, name: pool });
  });

  api.registerGatewayMethod('agent.send', async ({ params }) => {
    const { pool, target, message } = params;
    const node = resolveNode(pool, params.node);
    return nodeRegistry.sendCommand(node, 'agent.send', { pool, target, msg: message });
  });

  api.registerGatewayMethod('agent.task', async ({ params }) => {
    const { pool, target, task, autonomy, chain } = params;
    const node = resolveNode(pool, params.node);
    const taskObj = taskQueue.create({ pool, node, target, task, autonomy, chain });
    const result = await nodeRegistry.sendCommand(node, 'agent.task', {
      pool, target, task, autonomy
    });
    notifier.emit('task.created', taskObj);
    return { task_id: taskObj.id, status: 'assigned' };
  });

  api.registerGatewayMethod('task.list', async ({ params }) => {
    return taskQueue.list(params?.filter);
  });

  api.registerGatewayMethod('task.cancel', async ({ params }) => {
    return taskQueue.cancel(params.task_id);
  });

  // --- WebSocket Handler for pool-node connections ---

  const wsHandler = createWsHandler({
    nodeRegistry,
    taskQueue,
    notifier,
    authToken: api.pluginConfig?.nodeToken as string,
  });

  api.registerHttpRoute({
    path: '/pool-node',
    handler: wsHandler,  // Handles WebSocket upgrade
  });

  // --- Hook: Intercept chat messages for pool commands ---
  // Only intercept from authorized admin peers (configured in plugin config)

  const adminPeers = new Set<string>(
    (api.pluginConfig?.adminPeers as string[]) || []
  );

  api.on('chat.inject', ({ message, session }) => {
    // Auth gate: only admin peers can issue pool commands
    if (!adminPeers.has(session?.peerId)) return;

    const parsed = router.parse(message.text);
    if (!parsed) return;  // Not a pool command, pass through

    // Execute pool command instead of sending to agent
    return { intercept: true, handler: () => router.execute(parsed) };
  });

  // --- Service: Task timeout monitor ---

  api.registerService({
    name: 'pool-task-monitor',
    interval: 30_000,  // Check every 30s
    async run() {
      const escalated = taskQueue.checkTimeouts();
      for (const task of escalated) {
        notifier.emit('task.escalated', task);
      }
    },
  });

  // --- Agent Tools (optional: let agents manage pools) ---

  api.registerTool({
    name: 'pool_status',
    description: 'Get status of all pools or a specific pool',
    parameters: {
      type: 'object',
      properties: {
        pool: { type: 'string', description: 'Pool name (optional, omit for all)' },
      },
    },
    async execute({ pool }) {
      if (pool) {
        return nodeRegistry.getPoolStatus(pool);
      }
      return nodeRegistry.allPools();
    },
  });

  api.registerTool({
    name: 'pool_send',
    description: 'Send a message to an agent in a pool',
    parameters: {
      type: 'object',
      properties: {
        pool: { type: 'string' },
        target: { type: 'string', enum: ['CC', 'CX'] },
        message: { type: 'string' },
      },
      required: ['pool', 'target', 'message'],
    },
    async execute({ pool, target, message }) {
      const node = nodeRegistry.findNodeForPool(pool);
      return nodeRegistry.sendCommand(node, 'agent.send', { pool, target, msg: message });
    },
  });
}
```

#### 3.4 Node Registry

```typescript
// src/node-registry.ts
import { WebSocket } from 'ws';

interface PoolInfo {
  name: string;
  path: string;
  status: 'running' | 'stopped';
  tmux_session: string;
  pane_cc: string;
  pane_cx: string;
}

interface NodeInfo {
  name: string;
  ws: WebSocket;
  pools: PoolInfo[];
  lastHeartbeat: Date;
  version: string;
}

export class NodeRegistry {
  private nodes = new Map<string, NodeInfo>();
  private pendingCommands = new Map<string, {
    resolve: (v: any) => void;
    reject: (e: Error) => void;
    timeout: NodeJS.Timeout;
  }>();

  register(name: string, ws: WebSocket, pools: PoolInfo[], version: string) {
    this.nodes.set(name, { name, ws, pools, lastHeartbeat: new Date(), version });
  }

  deregister(name: string) {
    this.nodes.delete(name);
  }

  heartbeat(name: string, pools: PoolInfo[]) {
    const node = this.nodes.get(name);
    if (node) {
      node.pools = pools;
      node.lastHeartbeat = new Date();
    }
  }

  allPools(): Array<PoolInfo & { node: string }> {
    const result: Array<PoolInfo & { node: string }> = [];
    for (const [nodeName, node] of this.nodes) {
      for (const pool of node.pools) {
        result.push({ ...pool, node: nodeName });
      }
    }
    return result;
  }

  findNodeForPool(poolName: string): string {
    for (const [nodeName, node] of this.nodes) {
      if (node.pools.some(p => p.name === poolName)) return nodeName;
    }
    throw new Error(`Pool '${poolName}' not found on any node`);
  }

  getPoolStatus(poolName: string): PoolInfo & { node: string } | null {
    for (const [nodeName, node] of this.nodes) {
      const pool = node.pools.find(p => p.name === poolName);
      if (pool) return { ...pool, node: nodeName };
    }
    return null;
  }

  async sendCommand(nodeName: string, command: string, args: Record<string, any>): Promise<any> {
    const node = this.nodes.get(nodeName);
    if (!node) throw new Error(`Node '${nodeName}' not connected`);
    if (node.ws.readyState !== WebSocket.OPEN) throw new Error(`Node '${nodeName}' disconnected`);

    const id = `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingCommands.delete(id);
        reject(new Error(`Command ${command} timed out after 60s`));
      }, 60_000);

      this.pendingCommands.set(id, { resolve, reject, timeout });
      node.ws.send(JSON.stringify({ type: 'command', id, command, args }));
    });
  }

  handleResponse(id: string, status: string, data: any, error: string | null) {
    const pending = this.pendingCommands.get(id);
    if (!pending) return;

    clearTimeout(pending.timeout);
    this.pendingCommands.delete(id);

    if (status === 'ok') {
      pending.resolve(data);
    } else {
      pending.reject(new Error(error || 'Unknown error'));
    }
  }

  connectedNodes(): string[] {
    return [...this.nodes.keys()];
  }

  isHealthy(nodeName: string): boolean {
    const node = this.nodes.get(nodeName);
    if (!node) return false;
    const staleMs = Date.now() - node.lastHeartbeat.getTime();
    return staleMs < 90_000;  // 3x heartbeat interval
  }
}
```

#### 3.5 WebSocket Handler

```typescript
// src/ws-handler.ts
import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import type { NodeRegistry } from './node-registry';
import type { TaskQueue } from './task-queue';
import type { PoolNotifier } from './notifier';

interface WsHandlerConfig {
  nodeRegistry: NodeRegistry;
  taskQueue: TaskQueue;
  notifier: PoolNotifier;
  authToken?: string;
}

export function createWsHandler(config: WsHandlerConfig) {
  const { nodeRegistry, taskQueue, notifier, authToken } = config;
  const wss = new WebSocketServer({ noServer: true });

  // Returns an HTTP handler that upgrades to WebSocket
  return (req: IncomingMessage, socket: any, head: Buffer) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      let nodeName: string | null = null;
      let authenticated = false;

      ws.on('message', (raw: Buffer) => {
        let msg: any;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          ws.send(JSON.stringify({ type: 'error', error: 'Invalid JSON' }));
          return;
        }

        // --- Register ---
        if (msg.type === 'register') {
          if (authToken && msg.token !== authToken) {
            ws.send(JSON.stringify({ type: 'error', error: 'Invalid token' }));
            ws.close();
            return;
          }
          authenticated = true;
          nodeName = msg.node;
          nodeRegistry.register(msg.node, ws, msg.pools || [], msg.version || '?');
          // Send both 'registered' (new) and 'register_ack' (legacy) for transition period.
          // pool-node.js v1.5.0 listens for 'register_ack'; v2.0.0+ accepts both.
          ws.send(JSON.stringify({ type: 'registered', node: msg.node }));
          notifier.emit('node.connected', { node: msg.node, pools: msg.pools });
          return;
        }

        if (!authenticated) {
          ws.send(JSON.stringify({ type: 'error', error: 'Not authenticated' }));
          return;
        }

        // --- Heartbeat ---
        if (msg.type === 'heartbeat') {
          nodeRegistry.heartbeat(msg.node, msg.pools || []);
          return;
        }

        // --- Response (to a command we sent) ---
        if (msg.type === 'response') {
          nodeRegistry.handleResponse(msg.id, msg.status, msg.data, msg.error);
          return;
        }

        // --- Log stream ---
        if (msg.type === 'log') {
          notifier.emit('pool.log', {
            node: msg.node,
            pool: msg.pool,
            source: msg.source,
            entry: msg.entry,
          });
          return;
        }

        // --- Task signal ---
        // NOTE: TaskQueue.signal() extended with optional task_id (5th param) for precise matching.
        // Breaking change from v1.5.0 which matched by pool+agent+status only.
        if (msg.type === 'task_signal') {
          taskQueue.signal(msg.pool, msg.agent, msg.signal, msg.summary, msg.task_id);
          notifier.emit(`task.${msg.signal.toLowerCase()}`, {
            node: msg.node,
            pool: msg.pool,
            agent: msg.agent,
            signal: msg.signal,
            summary: msg.summary,
          });
          return;
        }

        // --- Deregister ---
        if (msg.type === 'deregister') {
          nodeRegistry.deregister(msg.node);
          notifier.emit('node.disconnected', { node: msg.node, reason: 'graceful' });
          return;
        }
      });

      ws.on('close', () => {
        if (nodeName) {
          nodeRegistry.deregister(nodeName);
          notifier.emit('node.disconnected', { node: nodeName, reason: 'connection_lost' });
        }
      });
    });
  };
}
```

#### 3.6 Pool Router (Natural Language → Commands)

```typescript
// src/pool-router.ts
import type { NodeRegistry } from './node-registry';

interface ParsedCommand {
  type: 'status' | 'broadcast' | 'node' | 'agent' | 'pool' | 'task' | 'default';
  node?: string;
  pool?: string;
  target?: 'CC' | 'CX';
  message?: string;
  command?: string;
  args?: Record<string, any>;
}

export class PoolRouter {
  private lastActivePool: string | null = null;
  private lastActiveNode: string | null = null;

  // Reserved words that cannot be pool names (prevents collision with common text patterns)
  private static RESERVED = new Set([
    'note', 'error', 'warning', 'info', 'debug', 'ok', 'yes', 'no',
    'http', 'https', 'ftp', 'ssh', 'the', 'a', 'an', 'is', 'are',
    're', 'fw', 'fwd', 'subject', 'from', 'to', 'update', 'fix',
  ]);

  constructor(private nodeRegistry: NodeRegistry) {}

  parse(text: string): ParsedCommand | null {
    const t = text.trim();

    // "status" / "stav poolů" / "pool status"
    if (/^(status|stav|pool\s+status|pool\s+list)$/i.test(t)) {
      return { type: 'status' };
    }

    // "start pool creator" / "spusť pool creator"
    const startMatch = t.match(/^(start|spusť|spust)\s+pool\s+(\S+)$/i);
    if (startMatch) {
      return {
        type: 'pool',
        pool: startMatch[2],
        command: 'pool.start',
        args: { name: startMatch[2] },
      };
    }

    // "stop pool creator"
    const stopMatch = t.match(/^(stop|zastav)\s+pool\s+(\S+)$/i);
    if (stopMatch) {
      return {
        type: 'pool',
        pool: stopMatch[2],
        command: 'pool.stop',
        args: { pool: stopMatch[2] },
      };
    }

    // "all: message" — broadcast
    if (t.startsWith('all:')) {
      return { type: 'broadcast', message: t.slice(4).trim() };
    }

    // "@node-name: message"
    const nodeMatch = t.match(/^@(\S+):\s*(.+)/);
    if (nodeMatch) {
      this.lastActiveNode = nodeMatch[1];
      return { type: 'node', node: nodeMatch[1], message: nodeMatch[2] };
    }

    // "CC: message" / "CX: message" — target agent
    const agentMatch = t.match(/^(CC|CX):\s*(.+)/i);
    if (agentMatch) {
      return {
        type: 'agent',
        target: agentMatch[1].toUpperCase() as 'CC' | 'CX',
        message: agentMatch[2],
        pool: this.lastActivePool || undefined,
        node: this.lastActiveNode || undefined,
      };
    }

    // "pool-name: message" — target pool (skip reserved words to avoid false matches)
    const poolMatch = t.match(/^([\w-]+):\s*(.+)/);
    if (poolMatch) {
      const poolName = poolMatch[1].toLowerCase();
      if (PoolRouter.RESERVED.has(poolName)) return null;
      const poolExists = this.nodeRegistry.getPoolStatus(poolName);
      if (poolExists) {
        this.lastActivePool = poolName;
        this.lastActiveNode = poolExists.node;
        return { type: 'pool', pool: poolName, message: poolMatch[2] };
      }
    }

    // Not a pool command
    return null;
  }

  async execute(cmd: ParsedCommand): Promise<string> {
    switch (cmd.type) {
      case 'status': {
        const pools = this.nodeRegistry.allPools();
        if (pools.length === 0) return 'No pools connected.';
        return pools.map(p =>
          `${p.node}/${p.name}: ${p.status} (${p.tmux_session})`
        ).join('\n');
      }

      case 'pool': {
        if (cmd.command) {
          const node = cmd.node || this.nodeRegistry.findNodeForPool(cmd.pool!);
          const result = await this.nodeRegistry.sendCommand(node, cmd.command, cmd.args || {});
          return typeof result === 'string' ? result : JSON.stringify(result);
        }
        if (cmd.message) {
          // Default: send to CC in the pool
          const node = this.nodeRegistry.findNodeForPool(cmd.pool!);
          return this.nodeRegistry.sendCommand(node, 'agent.send', {
            pool: cmd.pool, target: 'CC', msg: cmd.message,
          });
        }
        return 'Unknown pool command';
      }

      case 'agent': {
        const pool = cmd.pool || this.lastActivePool;
        if (!pool) return 'No active pool. Specify pool: "pool-name: CC: message"';
        const node = cmd.node || this.nodeRegistry.findNodeForPool(pool);
        return this.nodeRegistry.sendCommand(node, 'agent.send', {
          pool, target: cmd.target, msg: cmd.message,
        });
      }

      case 'broadcast': {
        const pools = this.nodeRegistry.allPools();
        const results = await Promise.allSettled(
          pools.filter(p => p.status === 'running').map(p =>
            this.nodeRegistry.sendCommand(p.node, 'agent.send', {
              pool: p.name, target: 'CC', msg: cmd.message,
            })
          )
        );
        const ok = results.filter(r => r.status === 'fulfilled').length;
        return `Broadcast sent to ${ok}/${pools.length} pools`;
      }

      default:
        return 'Unknown command type';
    }
  }
}
```

#### 3.7 Notifier (Events → Channels)

```typescript
// src/notifier.ts
import type { OpenClawPluginApi } from '@openclaw/types';

type PoolEvent =
  | 'node.connected' | 'node.disconnected'
  | 'pool.started' | 'pool.stopped' | 'pool.log'
  | 'task.created' | 'task.working' | 'task.done' | 'task.blocked' | 'task.escalated';

export class PoolNotifier {
  private subscribers: Array<{ event: string; channelId: string; peerId: string }> = [];

  constructor(private api: OpenClawPluginApi) {}

  subscribe(event: string, channelId: string, peerId: string) {
    this.subscribers.push({ event, channelId, peerId });
  }

  emit(event: PoolEvent, data: Record<string, any>) {
    const message = this.format(event, data);
    // Log to plugin logger
    this.api.logger.info(`[pool-event] ${event}: ${JSON.stringify(data)}`);

    // Send to subscribed channels
    for (const sub of this.subscribers) {
      if (sub.event === '*' || sub.event === event || event.startsWith(sub.event + '.')) {
        // Use OpenClaw's outbound messaging to send notification
        this.api.runtime.sendMessage?.(sub.channelId, sub.peerId, message);
      }
    }
  }

  private format(event: PoolEvent, data: Record<string, any>): string {
    const icons: Record<string, string> = {
      'node.connected': '🟢',
      'node.disconnected': '🔴',
      'pool.started': '▶️',
      'pool.stopped': '⏹',
      'task.created': '📋',
      'task.working': '⚙️',
      'task.done': '✅',
      'task.blocked': '🚫',
      'task.escalated': '🚨',
    };

    const icon = icons[event] || '📢';
    const parts = [icon];

    if (data.node) parts.push(`[${data.node}]`);
    if (data.pool) parts.push(data.pool);
    if (data.agent) parts.push(`${data.agent}:`);
    if (data.summary) parts.push(data.summary);
    if (data.reason) parts.push(`(${data.reason})`);

    return parts.join(' ');
  }
}
```

#### 3.8 Plugin Configuration

In `openclaw.json`:

```json5
{
  "plugins": {
    "pool-manager": {
      "nodeToken": "generate-with-openssl-rand-hex-32",
      "adminPeers": ["telegram:123456789", "whatsapp:420xxx"],  // Peers authorized to issue pool commands via chat
      "notifications": {
        "channels": [
          {
            "event": "task.*",
            "channel": "telegram",
            "peer": "admin-chat-id"
          },
          {
            "event": "node.disconnected",
            "channel": "telegram",
            "peer": "admin-chat-id"
          }
        ]
      }
    }
  }
}
```

---

### Part 4: Wire Protocol Changes

#### 4.1 New Message Type: `deregister`

```json
{ "type": "deregister", "node": "my-node" }
```

Sent by pool-node during graceful shutdown. Gateway removes node from registry.

#### 4.2 New Command: `pool.logs`

```json
// Request
{ "type": "command", "id": "c5", "command": "pool.logs", "args": { "pool": "creator", "lines": 50 } }

// Response
{ "type": "response", "id": "c5", "status": "ok", "data": "[2026-03-25 10:00:00] CC: Started working on auth..." }
```

#### 4.3 New Command: `pool.health`

```json
// Request
{ "type": "command", "id": "c6", "command": "pool.health", "args": { "pool": "creator" } }

// Response
{
  "type": "response", "id": "c6", "status": "ok",
  "data": {
    "pool": "creator",
    "status": "running",
    "agents": { "CC": { "pane": "pool-creator:1.1", "process": "claude" }, "CX": { "pane": "pool-creator:1.2", "process": "codex" } },
    "ipc": { "inbox_cc": 0, "inbox_cx": 2, "chat_lines": 847 },
    "tasks": { "active": 1, "pending": 0, "completed_today": 5 }
  }
}
```

#### 4.4 New Command: `node.info`

```json
// Request
{ "type": "command", "id": "c7", "command": "node.info", "args": {} }

// Response
{
  "type": "response", "id": "c7", "status": "ok",
  "data": {
    "hostname": "vps-1",
    "os": "Linux 6.8.0",
    "uptime_hours": 142.5,
    "pools_total": 3,
    "pools_running": 2,
    "node_version": "2.0.0"
  }
}
```

---

### Part 5: Migration & Backwards Compatibility

#### 5.1 Script Migration

Scripts that have `POOL_IPC_DIR` set correctly will work identically. Only the fallback behavior changes (from wrong-pool-silent to error-loud).

**install.sh update:** New installs configure `POOL_IPC_DIR` explicitly in `.bashrc`. Existing installs keep working if env vars are set.

#### 5.2 pool-node.json Migration

Add optional new fields, all backward-compatible:

```json5
{
  "name": "my-node",
  "gateway": "wss://your-vps:18789",
  "token": "abc123",
  "pools_dir": "/root/projekty",
  "auto_register_pools": true,
  "heartbeat_interval": 30,
  // New in v2.0.0:
  "health_port": 18790,           // Optional, default 18790
  "task_persistence": true,        // Optional, default true
  "graceful_shutdown_timeout": 30  // Optional, seconds
}
```

#### 5.3 OpenClaw Integration Path

**Phase 1 (can be done independently):** pool-node.js connects to OpenClaw's `/pool-node` WebSocket endpoint instead of a standalone gateway. Same wire protocol, just different server.

**Phase 2:** OpenClaw pool plugin accepts connections and exposes gateway methods.

**Phase 3:** Channel routing — natural language pool commands from messaging apps.

The pool-node side doesn't need to know or care whether the gateway is a standalone server or OpenClaw — the wire protocol is identical.

---

## Implementation Order

| Phase | Scope | Effort | Dependencies |
|-------|-------|--------|-------------|
| **1. Script hardening** | Fix 6 scripts + new pool-env + remove pool-daemon | Small | None |
| **2. pool-node improvements** | Task persistence, health endpoint, graceful shutdown, new commands | Medium | Phase 1 (for testing) |
| **3. OpenClaw plugin skeleton** | Plugin structure, node registry, WS handler, basic gateway methods | Medium | OpenClaw plugin API knowledge |
| **4. Pool router** | Natural language parsing, chat.inject hook | Small | Phase 3 |
| **5. Notifications** | Event → channel bridge, configurable subscriptions | Small | Phase 3 |
| **6. Wire protocol updates** | deregister, pool.logs, pool.health, node.info | Small | Phase 2 + 3 |

**Phases 1-2 are in the agent repo. Phases 3-6 are in the openclaw repo.** Phases 1 and 2 can run in parallel.

---

## Testing Strategy

### Script Tests (Phase 1)
- Test each script without `POOL_IPC_DIR` → must fail with clear error
- Test with `POOL_IPC_DIR` set → must work as before
- Test `./ipc/` auto-discovery → must find local ipc dir
- Test ping-a/b with `--pool NAME` → must resolve correct pane
- Test pool-watcher with multiple `pool-*` sessions

### Node Tests (Phase 2)
- TaskStore: write, read, replay after restart
- Health endpoint: correct JSON response
- Graceful shutdown: deregister sent, tasks drained
- Reconnect: full state dump sent

### Plugin Tests (Phase 3-6)
- NodeRegistry: register, heartbeat, deregister, stale detection
- PoolRouter: parse all command patterns
- WS handler: auth, message routing, error handling
- Notifier: event formatting, channel delivery

### Integration Test
- Start pool-node → connects to OpenClaw → register succeeds
- Send `pool.list` from WhatsApp → receive formatted pool list
- Assign task from Telegram → task routed to correct pool/agent
- Kill pool-node → OpenClaw detects disconnect → notification sent

---

## Design Decisions (resolved)

1. **Pool-node connections use the main OpenClaw port (18789) via `/pool-node` path.** Separate ports add firewall and certificate complexity for zero benefit. HTTP path routing is the standard solution.

2. **No dual task persistence.** Pool-nodes are the source of truth for task state. OpenClaw caches in memory, populated from heartbeats and task signals. On gateway restart, connected nodes send full state dumps (section 2.4). No reconciliation complexity needed for single-user system.

3. **Signal-only streaming by default.** Only DONE/BLOCKED/WORKING signals are streamed to OpenClaw. Full log streaming is opt-in via `pool.logs.subscribe` command when a dashboard session is open. Keeps baseline traffic low.
