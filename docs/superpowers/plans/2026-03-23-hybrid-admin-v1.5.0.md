# Hybrid Admin v1.5.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the IPC pool system to OpenClaw gateway via a pool-node daemon, enabling multi-pool orchestration from any messaging channel.

**Architecture:** Three-layer hybrid — OpenClaw Gateway (VPS) orchestrates via WebSocket, pool-node daemon (per machine) bridges to local IPC scripts (ping-a/ping-b/ipc-send), local IPC unchanged. See `docs/superpowers/specs/2026-03-23-hybrid-admin-openclaw-design.md` for full spec.

**Tech Stack:** Node.js 22+, `ws` (WebSocket), existing bash IPC scripts, OpenClaw skill system.

**Spec:** `docs/superpowers/specs/2026-03-23-hybrid-admin-openclaw-design.md`

---

## File Structure

### New files

| File | Responsibility |
|------|---------------|
| `node/pool-node.js` | Main daemon — WebSocket client, command dispatcher, heartbeat, log watcher |
| `node/lib/pool-registry.js` | Auto-discovers and tracks pools (name → ipc_dir, tmux session, pane targets) |
| `node/lib/command-handler.js` | Executes commands by shelling out to IPC scripts with correct env vars |
| `node/lib/log-watcher.js` | Watches inbox files and admin-chat.log, emits events upstream |
| `node/pool-node.json.example` | Configuration template |
| `node/package.json` | Dependencies: `ws`, `chokidar` v3.x (file watcher, CommonJS) |
| `node/.gitignore` | Ignore node_modules/ and pool-node.json (contains tokens) |
| `node/test/pool-registry.test.js` | Tests for pool discovery and registry |
| `node/test/command-handler.test.js` | Tests for command execution |
| `node/test/protocol.test.js` | Tests for wire protocol message format |
| `openclaw/pool-admin-tool.json` | OpenClaw tool definition (JSON schema for function calling) |
| `openclaw/pool-admin-skill.md` | OpenClaw skill instructions (how LLM uses tools, formats responses) |
| `openclaw/pool-router.js` | Parses message prefixes, resolves target pool/node |
| `openclaw/task-queue.js` | Task lifecycle, chaining, timeouts, escalation |
| `openclaw/notification-formatter.js` | Formats task/status/error events into channel-friendly messages |

### Modified files

| File | Change |
|------|--------|
| `scripts/pool-auto-start` | Add `--name` param, named tmux sessions (`pool-{name}`), per-pool env vars |
| `scripts/pool-test` | Accept `--name`, test named pools, add WebSocket connectivity test |
| `install.sh` | Add `--with-node` flag for pool-node installation (npm install, config) |
| `VERSION` | 1.4.0 → 1.5.0 |
| `CHANGELOG.md` | Add 1.5.0 section |

---

## Task 1: Named Pools — `pool-auto-start --name`

**Files:**
- Modify: `scripts/pool-auto-start`
- Modify: `scripts/pool-test`

- [ ] **Step 1: Update pool-auto-start to accept --name**

In `scripts/pool-auto-start`, replace lines 7-8 (both `SESSION="pool"` AND `IPC_DIR="${POOL_IPC_DIR:-/root/projekty/creator/ipc}"`) with the new argument parsing block:

```bash
# Replace lines 7-8:
#   SESSION="pool"
#   IPC_DIR="${POOL_IPC_DIR:-/root/projekty/creator/ipc}"
# With:

# Parse arguments
POOL_NAME=""
PROJECT_DIR=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --name)
            POOL_NAME="$2"
            shift 2
            ;;
        -h|--help)
            echo "Usage: pool-auto-start [project-dir] [--name pool-name]"
            echo "       pool-auto-start /path/to/project --name mypool"
            exit 0
            ;;
        *)
            PROJECT_DIR="$1"
            shift
            ;;
    esac
done

PROJECT_DIR="${PROJECT_DIR:-$(pwd)}"

# Derive pool name from project dir if not provided
if [[ -z "$POOL_NAME" ]]; then
    POOL_NAME=$(basename "$PROJECT_DIR")
fi

SESSION="pool-${POOL_NAME}"
IPC_DIR="${POOL_IPC_DIR:-$PROJECT_DIR/ipc}"
```

- [ ] **Step 2: Update all SESSION references AND add per-pool env injection**

Replace hardcoded `pool:1.1` and `pool:1.2` pane references throughout the script with `$SESSION:1.1` and `$SESSION:1.2`. Also ADD per-pool environment variable injection (`POOL_IPC_DIR`, `POOL_ADMIN_ID`, `AGENT_A_PANE`, `AGENT_B_PANE`) into the tmux send-keys commands — this is NEW, the original script did not inject these:

```bash
# Line 71 — start CC with pool-scoped env vars
tmux send-keys -t "$SESSION:1.1" "cd $CLAUDE_DIR && export POOL_IPC_DIR=$IPC_DIR && export POOL_ADMIN_ID=CC && export AGENT_A_PANE=$SESSION:1.1 && export AGENT_B_PANE=$SESSION:1.2 && claude --dangerously-skip-permissions" Enter

# Line 79 — start CX with pool-scoped env vars
tmux send-keys -t "$SESSION:1.2" "cd $CODEX_DIR && export POOL_IPC_DIR=$IPC_DIR && export POOL_ADMIN_ID=CX && export AGENT_A_PANE=$SESSION:1.1 && export AGENT_B_PANE=$SESSION:1.2 && codex --yolo" Enter
```

- [ ] **Step 3: Update handshake and output messages**

Replace all remaining hardcoded `pool` references in the output:

```bash
# Line 134 — handshake needs POOL_IPC_DIR
POOL_IPC_DIR="$IPC_DIR" POOL_ADMIN_ID="CC" AGENT_B_PANE="$SESSION:1.2" ping-b "$HANDSHAKE_MSG"

# Lines 155-164 — update user-facing messages
echo "Pripojeni k poolu:"
echo "  tmux attach -t $SESSION"
echo ""
echo "Pro rucni zpravu CC -> CX:"
echo "  POOL_IPC_DIR=$IPC_DIR ping-b \"tvoje zprava\""
echo ""
echo "Pro rucni zpravu CX -> CC:"
echo "  POOL_IPC_DIR=$IPC_DIR ping-a \"tvoje zprava\""

# Line 172 — attach to named session
tmux attach -t "$SESSION"
```

- [ ] **Step 4: Ensure IPC dir is created automatically**

Add after PROJECT_DIR validation:

```bash
# Create IPC structure if not exists
if [[ ! -d "$IPC_DIR" ]]; then
    log_info "Vytvarim IPC adresar: $IPC_DIR"
    mkdir -p "$IPC_DIR/archive" "$IPC_DIR/logs"
    touch "$IPC_DIR/admin-chat.log" "$IPC_DIR/inbox-CC.jsonl" "$IPC_DIR/inbox-CX.jsonl" "$IPC_DIR/acks.jsonl"
fi
```

- [ ] **Step 5: Test named pools manually**

```bash
# Test 1: Start named pool
pool-auto-start /mnt/c/Users/niksa/Documents/ss --name ss

# Verify tmux session name
tmux list-sessions | grep pool-ss

# Test 2: Start second pool (different project)
pool-auto-start /mnt/c/Users/niksa/Documents/agent --name agent
tmux list-sessions | grep pool-agent

# Test 3: Backward compatibility (no --name)
pool-auto-start /mnt/c/Users/niksa/Documents/ss
# Should create session "pool-ss" (derived from dirname)
```

- [ ] **Step 6: Update pool-test for named pools**

In `scripts/pool-test`, add `--name` argument support:

```bash
# Replace line 30:
#   if tmux has-session -t pool 2>/dev/null; then
# With:
POOL_NAME="${1:-}"
if [[ "$POOL_NAME" == "--name" ]]; then
    POOL_NAME="$2"
fi

if [[ -n "$POOL_NAME" ]]; then
    SESSION="pool-${POOL_NAME}"
else
    # Auto-detect: find any pool-* session
    SESSION=$(tmux list-sessions -F '#{session_name}' 2>/dev/null | grep '^pool-' | head -1 || echo "pool")
fi

# Then replace all hardcoded "pool" session references with "$SESSION"
# pool:1.1 → $SESSION:1.1
# pool:1.2 → $SESSION:1.2
```

- [ ] **Step 7: Copy updated scripts to ~/bin and test**

```bash
cp scripts/pool-auto-start ~/bin/pool-auto-start
cp scripts/pool-test ~/bin/pool-test
chmod +x ~/bin/pool-auto-start ~/bin/pool-test
```

- [ ] **Step 8: Commit**

```bash
git add scripts/pool-auto-start scripts/pool-test
git commit -m "[ipc] Named pools — pool-auto-start --name for multiple pools per machine

- Accept --name parameter for explicit pool naming
- Auto-derive name from project directory basename
- Per-pool env vars injected into agent panes
- pool-test updated for named pool support
- Backward compatible: no --name uses dirname"
```

---

## Task 2: Pool Registry Module

**Files:**
- Create: `node/package.json`
- Create: `node/lib/pool-registry.js`
- Create: `node/test/pool-registry.test.js`

- [ ] **Step 1: Initialize node project**

```bash
mkdir -p node/lib node/test
```

Create `node/.gitignore`:

```
node_modules/
pool-node.json
```

Create `node/package.json`:

```json
{
  "name": "pool-node",
  "version": "1.5.0",
  "description": "Pool Node Daemon — WebSocket bridge between OpenClaw and local IPC",
  "main": "pool-node.js",
  "scripts": {
    "start": "node pool-node.js",
    "test": "node --test test/*.test.js"
  },
  "dependencies": {
    "ws": "^8.18.0",
    "chokidar": "^3.6.0"
  }
}
```

- [ ] **Step 2: Write pool-registry tests**

Create `node/test/pool-registry.test.js`:

```js
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { PoolRegistry } = require('../lib/pool-registry');

describe('PoolRegistry', () => {
  let tmpDir;
  let registry;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-test-'));
    registry = new PoolRegistry(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('discovers pools by ipc/ directory', () => {
    // Create fake project with ipc dir
    const projDir = path.join(tmpDir, 'myproject');
    fs.mkdirSync(path.join(projDir, 'ipc'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'ipc', 'admin-chat.log'), '');

    registry.scan();

    const pool = registry.get('myproject');
    assert.ok(pool, 'pool should be discovered');
    assert.strictEqual(pool.name, 'myproject');
    assert.strictEqual(pool.ipc_dir, path.join(projDir, 'ipc'));
    assert.strictEqual(pool.tmux_session, 'pool-myproject');
  });

  it('returns null for unknown pool', () => {
    registry.scan();
    assert.strictEqual(registry.get('nonexistent'), null);
  });

  it('registers a pool manually', () => {
    registry.register({
      name: 'custom',
      path: '/tmp/custom',
      ipc_dir: '/tmp/custom/ipc',
      tmux_session: 'pool-custom'
    });

    const pool = registry.get('custom');
    assert.ok(pool);
    assert.strictEqual(pool.tmux_session, 'pool-custom');
  });

  it('unregisters a pool', () => {
    registry.register({ name: 'temp', path: '/tmp/temp', ipc_dir: '/tmp/temp/ipc', tmux_session: 'pool-temp' });
    registry.unregister('temp');
    assert.strictEqual(registry.get('temp'), null);
  });

  it('lists all pools', () => {
    registry.register({ name: 'a', path: '/a', ipc_dir: '/a/ipc', tmux_session: 'pool-a' });
    registry.register({ name: 'b', path: '/b', ipc_dir: '/b/ipc', tmux_session: 'pool-b' });

    const all = registry.list();
    assert.strictEqual(all.length, 2);
  });

  it('toJSON returns registration payload', () => {
    registry.register({ name: 'x', path: '/x', ipc_dir: '/x/ipc', tmux_session: 'pool-x' });
    const json = registry.toJSON();
    assert.ok(Array.isArray(json));
    assert.strictEqual(json[0].name, 'x');
  });
});
```

- [ ] **Step 3: Run tests — expect failure**

```bash
cd node && npm test
# Expected: FAIL — module not found
```

- [ ] **Step 4: Implement pool-registry**

Create `node/lib/pool-registry.js`:

```js
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

class PoolRegistry {
  constructor(poolsDir) {
    this.poolsDir = poolsDir;
    this.pools = new Map();
  }

  scan() {
    if (!fs.existsSync(this.poolsDir)) return;

    const entries = fs.readdirSync(this.poolsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const ipcDir = path.join(this.poolsDir, entry.name, 'ipc');
      if (fs.existsSync(ipcDir)) {
        this.register({
          name: entry.name,
          path: path.join(this.poolsDir, entry.name),
          ipc_dir: ipcDir,
          tmux_session: `pool-${entry.name}`
        });
      }
    }

    // Also detect running tmux sessions
    this._detectRunning();
  }

  _detectRunning() {
    try {
      const output = execSync('tmux list-sessions -F "#{session_name}" 2>/dev/null', { encoding: 'utf8' });
      const sessions = output.trim().split('\n').filter(s => s.startsWith('pool-'));
      for (const session of sessions) {
        const name = session.replace('pool-', '');
        const existing = this.pools.get(name);
        if (existing) {
          existing.status = 'running';
          existing.tmux_session = session;
        }
      }
    } catch {
      // tmux not running or no sessions
    }
  }

  register(pool) {
    const entry = {
      name: pool.name,
      path: pool.path,
      ipc_dir: pool.ipc_dir,
      tmux_session: pool.tmux_session || `pool-${pool.name}`,
      pane_cc: `${pool.tmux_session || 'pool-' + pool.name}:1.1`,
      pane_cx: `${pool.tmux_session || 'pool-' + pool.name}:1.2`,
      status: pool.status || 'stopped'
    };
    this.pools.set(pool.name, entry);
    return entry;
  }

  unregister(name) {
    this.pools.delete(name);
  }

  get(name) {
    return this.pools.get(name) || null;
  }

  list() {
    return Array.from(this.pools.values());
  }

  toJSON() {
    return this.list();
  }
}

module.exports = { PoolRegistry };
```

- [ ] **Step 5: Run tests — expect pass**

```bash
cd node && npm test
# Expected: all tests pass
```

- [ ] **Step 6: Commit**

```bash
git add node/.gitignore node/package.json node/lib/pool-registry.js node/test/pool-registry.test.js
git commit -m "[node] Pool registry — auto-discovers and tracks pools by name

- Scans directory for projects with ipc/ subdirectory
- Detects running tmux sessions matching pool-* pattern
- Register/unregister/list/get API
- toJSON for gateway registration payload"
```

---

## Task 3: Command Handler Module

**Files:**
- Create: `node/lib/command-handler.js`
- Create: `node/test/command-handler.test.js`

- [ ] **Step 1: Write command-handler tests**

Create `node/test/command-handler.test.js`:

```js
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { CommandHandler } = require('../lib/command-handler');

describe('CommandHandler', () => {
  let handler;
  let executedCommands;

  beforeEach(() => {
    executedCommands = [];
    handler = new CommandHandler({
      exec: (cmd, opts) => {
        executedCommands.push({ cmd, opts });
        return '';
      }
    });
  });

  it('builds correct env for agent.send to CX', () => {
    const pool = {
      name: 'ss', ipc_dir: '/tmp/ipc', tmux_session: 'pool-ss',
      pane_cc: 'pool-ss:1.1', pane_cx: 'pool-ss:1.2'
    };

    handler.execute('agent.send', { pool: pool, target: 'CX', msg: 'hello' });

    assert.strictEqual(executedCommands.length, 1);
    assert.ok(executedCommands[0].cmd.includes('ping-b'));
    assert.strictEqual(executedCommands[0].opts.env.POOL_IPC_DIR, '/tmp/ipc');
  });

  it('builds correct env for agent.send to CC', () => {
    const pool = {
      name: 'ss', ipc_dir: '/tmp/ipc', tmux_session: 'pool-ss',
      pane_cc: 'pool-ss:1.1', pane_cx: 'pool-ss:1.2'
    };

    handler.execute('agent.send', { pool: pool, target: 'CC', msg: 'hi' });

    assert.strictEqual(executedCommands.length, 1);
    assert.ok(executedCommands[0].cmd.includes('ping-a'));
  });

  it('builds correct command for agent.inbox', () => {
    const pool = { name: 'ss', ipc_dir: '/tmp/ipc', tmux_session: 'pool-ss', pane_cc: 'pool-ss:1.1', pane_cx: 'pool-ss:1.2' };

    handler.execute('agent.inbox', { pool: pool, who: 'CC' });

    assert.ok(executedCommands[0].cmd.includes('ipc-read'));
    assert.ok(executedCommands[0].cmd.includes('CC'));
  });

  it('rejects unknown command', () => {
    assert.throws(() => handler.execute('unknown.cmd', {}), /Unknown command/);
  });
});
```

- [ ] **Step 2: Run tests — expect failure**

```bash
cd node && npm test
```

- [ ] **Step 3: Implement command-handler**

Create `node/lib/command-handler.js`:

```js
const { execSync: defaultExecSync } = require('node:child_process');

class CommandHandler {
  constructor(opts = {}) {
    this.exec = opts.exec || ((cmd, options) => defaultExecSync(cmd, { encoding: 'utf8', timeout: 30000, ...options }));
  }

  execute(command, args) {
    const handlers = {
      'pool.list': () => this._poolList(),
      'pool.start': () => this._poolStart(args),
      'pool.stop': () => this._poolStop(args),
      'pool.restart': () => this._poolRestart(args),
      'pool.status': () => this._poolStatus(args),
      'pool.spawn': () => this._poolSpawn(args),
      'agent.send': () => this._agentSend(args),
      'agent.inbox': () => this._agentInbox(args),
      'agent.task': () => this._agentTask(args),
    };

    const fn = handlers[command];
    if (!fn) throw new Error(`Unknown command: ${command}`);
    return fn();
  }

  _poolEnv(pool) {
    return {
      ...process.env,
      POOL_IPC_DIR: pool.ipc_dir,
      POOL_IPC_LOG: `${pool.ipc_dir}/admin-chat.log`,
      POOL_IPC_LOCK: `${pool.ipc_dir}/.lock`,
      AGENT_A_PANE: pool.pane_cc,
      AGENT_B_PANE: pool.pane_cx,
    };
  }

  _poolList() {
    try {
      const output = this.exec('tmux list-sessions -F "#{session_name}" 2>/dev/null', {});
      return output.trim().split('\n').filter(s => s.startsWith('pool-'));
    } catch {
      return [];
    }
  }

  _poolStart(args) {
    const cmd = `pool-auto-start "${args.project}" --name "${args.name}"`;
    return this.exec(cmd, { env: process.env });
  }

  _poolStop(args) {
    const session = `pool-${args.pool.name}`;
    return this.exec(`tmux kill-session -t "${session}"`, {});
  }

  _poolRestart(args) {
    this._poolStop(args);
    return this._poolStart({ project: args.pool.path, name: args.pool.name });
  }

  _poolStatus(args) {
    const session = args.pool.tmux_session;
    try {
      const output = this.exec(
        `tmux list-panes -t "${session}" -F '#{pane_index}:#{pane_current_command}' 2>/dev/null`,
        {}
      );
      return output.trim();
    } catch {
      return 'not_running';
    }
  }

  _poolSpawn(args) {
    // Create IPC structure then start
    const ipcDir = `${args.project}/ipc`;
    this.exec(`mkdir -p "${ipcDir}/archive" "${ipcDir}/logs" && touch "${ipcDir}/admin-chat.log" "${ipcDir}/inbox-CC.jsonl" "${ipcDir}/inbox-CX.jsonl" "${ipcDir}/acks.jsonl"`, {});
    return this._poolStart(args);
  }

  _agentSend(args) {
    const env = this._poolEnv(args.pool);
    const script = args.target === 'CX' ? 'ping-b' : 'ping-a';
    const escapedMsg = args.msg.replace(/'/g, "'\\''");
    return this.exec(`${script} '${escapedMsg}'`, { env });
  }

  _agentInbox(args) {
    const env = this._poolEnv(args.pool);
    return this.exec(`ipc-read ${args.who}`, { env });
  }

  _agentTask(args) {
    // Send task with autonomy level prefix
    const levels = { 0: '[MANUAL]', 1: '[CONFIRM]', 2: '[AUTO]', 3: '[SILENT]' };
    const prefix = levels[args.autonomy || 2] || '[AUTO]';
    const msg = `${prefix} ${args.task}`;
    return this._agentSend({ pool: args.pool, target: args.target, msg });
  }
}

module.exports = { CommandHandler };
```

- [ ] **Step 4: Run tests — expect pass**

```bash
cd node && npm test
```

- [ ] **Step 5: Commit**

```bash
git add node/lib/command-handler.js node/test/command-handler.test.js
git commit -m "[node] Command handler — executes pool/agent commands with per-pool env

- Maps command names to IPC script invocations
- Injects POOL_IPC_DIR, AGENT_A_PANE, AGENT_B_PANE per pool
- Supports: pool.list/start/stop/restart/status/spawn, agent.send/inbox/task
- Autonomy levels prefix task messages"
```

---

## Task 4: Wire Protocol & WebSocket Client

**Files:**
- Create: `node/test/protocol.test.js`
- Create: `node/pool-node.js`
- Create: `node/pool-node.json.example`

- [ ] **Step 1: Write protocol tests**

Create `node/test/protocol.test.js`:

```js
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { buildRegister, buildHeartbeat, buildResponse, parseCommand } = require('../pool-node');

describe('Wire Protocol', () => {
  it('builds register message', () => {
    const msg = buildRegister('test-node', 'tok123', [{ name: 'ss' }], '1.5.0');
    const parsed = JSON.parse(msg);
    assert.strictEqual(parsed.type, 'register');
    assert.strictEqual(parsed.node, 'test-node');
    assert.strictEqual(parsed.token, 'tok123');
    assert.strictEqual(parsed.version, '1.5.0');
    assert.ok(Array.isArray(parsed.pools));
  });

  it('builds heartbeat message', () => {
    const msg = buildHeartbeat('test-node', [{ name: 'ss', status: 'running' }]);
    const parsed = JSON.parse(msg);
    assert.strictEqual(parsed.type, 'heartbeat');
    assert.strictEqual(parsed.node, 'test-node');
    assert.ok(parsed.ts);
    assert.ok(Array.isArray(parsed.pools));
  });

  it('builds success response', () => {
    const msg = buildResponse('cmd-1', 'ok', { delivered: true });
    const parsed = JSON.parse(msg);
    assert.strictEqual(parsed.type, 'response');
    assert.strictEqual(parsed.id, 'cmd-1');
    assert.strictEqual(parsed.status, 'ok');
  });

  it('builds error response', () => {
    const msg = buildResponse('cmd-1', 'error', null, 'pool not found');
    const parsed = JSON.parse(msg);
    assert.strictEqual(parsed.status, 'error');
    assert.strictEqual(parsed.error, 'pool not found');
  });

  it('parses command message', () => {
    const raw = JSON.stringify({ type: 'command', id: 'c1', command: 'pool.status', args: { pool: 'ss' } });
    const cmd = parseCommand(raw);
    assert.strictEqual(cmd.type, 'command');
    assert.strictEqual(cmd.command, 'pool.status');
    assert.strictEqual(cmd.args.pool, 'ss');
  });

  it('rejects non-command message in parseCommand', () => {
    const raw = JSON.stringify({ type: 'heartbeat' });
    assert.throws(() => parseCommand(raw), /not a command/i);
  });
});
```

- [ ] **Step 2: Run tests — expect failure**

```bash
cd node && npm test
```

- [ ] **Step 3: Implement pool-node.js**

Create `node/pool-node.js`:

```js
const WebSocket = require('ws');
const fs = require('node:fs');
const path = require('node:path');
const { PoolRegistry } = require('./lib/pool-registry');
const { CommandHandler } = require('./lib/command-handler');

// --- Wire Protocol helpers (exported for testing) ---

function buildRegister(nodeName, token, pools, version) {
  return JSON.stringify({ type: 'register', token, node: nodeName, pools, version });
}

function buildHeartbeat(nodeName, pools) {
  return JSON.stringify({
    type: 'heartbeat',
    node: nodeName,
    ts: new Date().toISOString(),
    pools
  });
}

function buildResponse(id, status, data, error) {
  const msg = { type: 'response', id, status };
  if (data) msg.data = data;
  if (error) msg.error = error;
  return JSON.stringify(msg);
}

function buildLog(nodeName, pool, source, entry) {
  return JSON.stringify({ type: 'log', node: nodeName, pool, source, entry });
}

function buildTaskSignal(nodeName, pool, agent, signal, summary, taskId) {
  return JSON.stringify({ type: 'task_signal', node: nodeName, pool, agent, signal, summary, task_id: taskId });
}

function parseCommand(raw) {
  const msg = JSON.parse(raw);
  if (msg.type !== 'command') throw new Error('Not a command message');
  return msg;
}

// --- Main daemon ---

function loadConfig() {
  const configPath = process.argv[2] || path.join(__dirname, 'pool-node.json');
  if (!fs.existsSync(configPath)) {
    console.error(`Config not found: ${configPath}`);
    console.error('Copy pool-node.json.example to pool-node.json and edit it.');
    process.exit(1);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  // Security: validate gateway URL
  const url = new URL(config.gateway);
  if (url.protocol === 'ws:' && !['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    console.error(`[SECURITY] Plain ws:// not allowed for remote host '${url.hostname}'.`);
    console.error('Use wss:// for production. ws:// is only allowed for localhost.');
    process.exit(1);
  }

  if (config.token === 'generate-with-openssl-rand-hex-32') {
    console.error('[SECURITY] Default placeholder token detected. Generate a real token:');
    console.error('  openssl rand -hex 32');
    process.exit(1);
  }

  return config;
}

function startDaemon() {
  const config = loadConfig();
  const registry = new PoolRegistry(config.pools_dir);
  const handler = new CommandHandler();

  // Scan for existing pools
  registry.scan();
  console.log(`[pool-node] ${config.name}: found ${registry.list().length} pools`);

  let ws;
  let heartbeatTimer;
  let reconnectDelay = 1000;

  function connect() {
    console.log(`[pool-node] Connecting to ${config.gateway}...`);
    ws = new WebSocket(config.gateway);

    ws.on('open', () => {
      console.log('[pool-node] Connected to gateway');
      reconnectDelay = 1000;

      // Send registration
      ws.send(buildRegister(config.name, config.token, registry.toJSON(), '1.5.0'));

      // Start heartbeat
      const interval = (config.heartbeat_interval || 30) * 1000;
      heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          registry.scan(); // refresh status
          ws.send(buildHeartbeat(config.name, registry.toJSON()));
        }
      }, interval);
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());

        if (msg.type === 'register_ack') {
          console.log(`[pool-node] Registered as ${msg.node_id || config.name}`);
          return;
        }

        if (msg.type === 'command') {
          handleCommand(msg);
          return;
        }
      } catch (err) {
        console.error('[pool-node] Message parse error:', err.message);
      }
    });

    ws.on('close', () => {
      console.log('[pool-node] Disconnected from gateway');
      clearInterval(heartbeatTimer);
      scheduleReconnect();
    });

    ws.on('error', (err) => {
      console.error('[pool-node] WebSocket error:', err.message);
    });
  }

  function handleCommand(msg) {
    const { id, command, args } = msg;

    try {
      // Resolve pool from registry if args.pool is a string name
      let resolvedArgs = { ...args };
      if (typeof args.pool === 'string') {
        const pool = registry.get(args.pool);
        if (!pool) {
          ws.send(buildResponse(id, 'error', null, `pool '${args.pool}' not registered`));
          return;
        }
        resolvedArgs.pool = pool;
      }

      const result = handler.execute(command, resolvedArgs);
      ws.send(buildResponse(id, 'ok', { result }));
    } catch (err) {
      ws.send(buildResponse(id, 'error', null, err.message));
    }
  }

  function scheduleReconnect() {
    console.log(`[pool-node] Reconnecting in ${reconnectDelay / 1000}s...`);
    setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 2, 60000);
      connect();
    }, reconnectDelay);
  }

  connect();
}

// Export for testing
module.exports = { buildRegister, buildHeartbeat, buildResponse, buildLog, buildTaskSignal, parseCommand };

// Run if main
if (require.main === module) {
  startDaemon();
}
```

- [ ] **Step 4: Create config template**

Create `node/pool-node.json.example`:

```json
{
  "name": "my-node",
  "gateway": "wss://your-vps:18789",
  "token": "generate-with-openssl-rand-hex-32",
  "pools_dir": "/path/to/your/projects",
  "auto_register_pools": true,
  "heartbeat_interval": 30
}
```

- [ ] **Step 5: Run tests — expect pass**

```bash
cd node && npm test
```

- [ ] **Step 6: Install dependencies**

```bash
cd node && npm install
```

- [ ] **Step 7: Smoke test with fake config**

```bash
# Create test config pointing to localhost (will fail to connect but should not crash)
echo '{"name":"test","gateway":"ws://127.0.0.1:19999","token":"test","pools_dir":"/tmp","heartbeat_interval":5}' > /tmp/pool-node-test.json
timeout 5 node node/pool-node.js /tmp/pool-node-test.json || true
# Expected: "Connecting to ws://127.0.0.1:19999..." then reconnect attempts
```

- [ ] **Step 8: Commit**

```bash
git add node/pool-node.js node/pool-node.json.example node/test/protocol.test.js
git commit -m "[node] Pool node daemon — WebSocket client with wire protocol

- Connects to OpenClaw gateway, registers pools, sends heartbeat
- Receives commands, dispatches to CommandHandler
- Exponential backoff reconnect (1s → 60s max)
- Wire protocol: register, heartbeat, command/response, log, task_signal
- Config via pool-node.json"
```

---

## Task 5: Log Watcher Module

**Files:**
- Create: `node/lib/log-watcher.js`

- [ ] **Step 1: Implement log-watcher**

Create `node/lib/log-watcher.js`:

```js
const chokidar = require('chokidar');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

class LogWatcher extends EventEmitter {
  constructor() {
    super();
    this.watchers = new Map();
    this.fileOffsets = new Map();
  }

  watchPool(poolName, ipcDir) {
    const files = [
      { path: path.join(ipcDir, 'inbox-CC.jsonl'), source: 'inbox-CC' },
      { path: path.join(ipcDir, 'inbox-CX.jsonl'), source: 'inbox-CX' },
      { path: path.join(ipcDir, 'admin-chat.log'), source: 'admin-chat' },
    ];

    for (const file of files) {
      if (!fs.existsSync(file.path)) continue;

      // Track file size to only read new content
      const stat = fs.statSync(file.path);
      this.fileOffsets.set(file.path, stat.size);
    }

    const watcher = chokidar.watch(
      files.map(f => f.path).filter(f => fs.existsSync(f)),
      { persistent: true, ignoreInitial: true }
    );

    watcher.on('change', (filePath) => {
      const source = files.find(f => f.path === filePath)?.source || 'unknown';
      this._readNew(filePath, poolName, source);
    });

    this.watchers.set(poolName, watcher);
  }

  unwatchPool(poolName) {
    const watcher = this.watchers.get(poolName);
    if (watcher) {
      watcher.close();
      this.watchers.delete(poolName);
    }
  }

  _readNew(filePath, poolName, source) {
    const prevOffset = this.fileOffsets.get(filePath) || 0;
    const stat = fs.statSync(filePath);

    if (stat.size <= prevOffset) {
      // File was truncated (ipc-read clears inbox)
      this.fileOffsets.set(filePath, stat.size);
      return;
    }

    const stream = fs.createReadStream(filePath, { start: prevOffset, encoding: 'utf8' });
    let data = '';

    stream.on('data', chunk => { data += chunk; });
    stream.on('end', () => {
      this.fileOffsets.set(filePath, stat.size);
      const lines = data.trim().split('\n').filter(Boolean);

      for (const line of lines) {
        // Check for DONE/BLOCKED signals in inbox messages
        let entry = line;
        try { entry = JSON.parse(line); } catch { /* plain text log line */ }

        this.emit('log', { pool: poolName, source, entry });

        // Detect task completion signals
        const body = typeof entry === 'object' ? entry.body || '' : entry;
        if (/\bWORKING\b/i.test(body)) {
          this.emit('task_signal', { pool: poolName, agent: entry.from || 'unknown', signal: 'WORKING', summary: body });
        } else if (/\bDONE\b/i.test(body)) {
          this.emit('task_signal', { pool: poolName, agent: entry.from || 'unknown', signal: 'DONE', summary: body });
        } else if (/\bBLOCKED\b/i.test(body)) {
          this.emit('task_signal', { pool: poolName, agent: entry.from || 'unknown', signal: 'BLOCKED', summary: body });
        }
      }
    });
  }

  close() {
    for (const [name, watcher] of this.watchers) {
      watcher.close();
    }
    this.watchers.clear();
  }
}

module.exports = { LogWatcher };
```

- [ ] **Step 2: Wire log-watcher into pool-node.js**

In `pool-node.js`, add inside `startDaemon()` after `registry.scan()` but BEFORE the `connect()` call. The `ws` reference in event handlers works correctly because `ws` is `let`-declared in `startDaemon` scope — handlers always see the latest WebSocket instance:

```js
const { LogWatcher } = require('./lib/log-watcher');
const logWatcher = new LogWatcher();

// Watch all discovered pools
for (const pool of registry.list()) {
  logWatcher.watchPool(pool.name, pool.ipc_dir);
}

logWatcher.on('log', (event) => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(buildLog(config.name, event.pool, event.source, event.entry));
  }
});

logWatcher.on('task_signal', (event) => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(buildTaskSignal(config.name, event.pool, event.agent, event.signal, event.summary));
  }
});
```

- [ ] **Step 3: Commit**

```bash
git add node/lib/log-watcher.js node/pool-node.js
git commit -m "[node] Log watcher — streams inbox/log changes to gateway

- Watches inbox-CC.jsonl, inbox-CX.jsonl, admin-chat.log per pool
- Reads only new content (tracks file offsets)
- Detects DONE/BLOCKED signals for task completion
- Emits log and task_signal events upstream via WebSocket"
```

---

## Task 6: OpenClaw Pool Admin Tool & Router

**Files:**
- Create: `openclaw/pool-admin-tool.json`
- Create: `openclaw/pool-router.js`

- [ ] **Step 1: Create OpenClaw tool definition**

Create `openclaw/pool-admin-tool.json`:

```json
{
  "name": "pool-admin",
  "description": "Manage AI agent pools across multiple machines. Send tasks to CC/CX agents, check status, start/stop pools.",
  "tools": [
    {
      "name": "pool_status",
      "description": "Get status of a specific pool or all pools",
      "parameters": {
        "pool": { "type": "string", "description": "Pool name (e.g. 'ss'). Omit for all pools." },
        "node": { "type": "string", "description": "Node name (e.g. 'wsl2-niksa'). Omit for all nodes." }
      }
    },
    {
      "name": "pool_start",
      "description": "Start a pool on a node",
      "parameters": {
        "node": { "type": "string", "description": "Target node name" },
        "project": { "type": "string", "description": "Project directory path on the node" },
        "name": { "type": "string", "description": "Pool name" }
      },
      "required": ["node", "project", "name"]
    },
    {
      "name": "pool_stop",
      "description": "Stop a running pool",
      "parameters": {
        "pool": { "type": "string", "description": "Pool name" },
        "node": { "type": "string", "description": "Node name" }
      },
      "required": ["pool"]
    },
    {
      "name": "agent_send",
      "description": "Send a message to an agent (CC or CX) in a pool",
      "parameters": {
        "pool": { "type": "string", "description": "Pool name" },
        "target": { "type": "string", "enum": ["CC", "CX"], "description": "Target agent" },
        "message": { "type": "string", "description": "Message to send" }
      },
      "required": ["pool", "target", "message"]
    },
    {
      "name": "agent_task",
      "description": "Assign a task to an agent with autonomy level",
      "parameters": {
        "pool": { "type": "string", "description": "Pool name" },
        "target": { "type": "string", "enum": ["CC", "CX"], "description": "Target agent" },
        "task": { "type": "string", "description": "Task description" },
        "autonomy": { "type": "integer", "enum": [0, 1, 2, 3], "description": "0=manual, 1=confirm, 2=auto, 3=silent", "default": 2 },
        "chain": { "type": "string", "enum": ["CC", "CX"], "description": "Forward results to this agent after completion" }
      },
      "required": ["pool", "target", "task"]
    },
    {
      "name": "agent_inbox",
      "description": "Read an agent's inbox",
      "parameters": {
        "pool": { "type": "string", "description": "Pool name" },
        "who": { "type": "string", "enum": ["CC", "CX"], "description": "Which agent's inbox to read" }
      },
      "required": ["pool", "who"]
    }
  ]
}
```

- [ ] **Step 2: Create pool-router**

Create `openclaw/pool-router.js`:

```js
/**
 * Pool Router — parses message prefixes and resolves target pool/node.
 *
 * Prefix patterns:
 *   "ss: ..."        → pool "ss" on any node
 *   "@vps-1: ..."    → all pools on node "vps-1"
 *   "CC: ..."        → CC in last active pool
 *   "CX: ..."        → CX in last active pool
 *   "all: ..."       → broadcast to all pools
 *   "status"         → global status (no routing)
 *   (no prefix)      → last active pool
 */

class PoolRouter {
  constructor() {
    this.lastActivePool = null;
    this.lastActiveNode = null;
  }

  parse(message) {
    const trimmed = message.trim();

    // "status" command
    if (/^status$/i.test(trimmed)) {
      return { type: 'status', pool: null, node: null, message: trimmed };
    }

    // "all: ..." broadcast
    const allMatch = trimmed.match(/^all:\s*(.+)$/i);
    if (allMatch) {
      return { type: 'broadcast', pool: null, node: null, message: allMatch[1] };
    }

    // "@node: ..." node-targeted
    const nodeMatch = trimmed.match(/^@([\w-]+):\s*(.+)$/);
    if (nodeMatch) {
      this.lastActiveNode = nodeMatch[1];
      return { type: 'node', pool: null, node: nodeMatch[1], message: nodeMatch[2] };
    }

    // "CC: ..." or "CX: ..." agent-targeted (uses last active pool)
    const agentMatch = trimmed.match(/^(CC|CX):\s*(.+)$/i);
    if (agentMatch) {
      return {
        type: 'agent',
        pool: this.lastActivePool,
        node: this.lastActiveNode,
        target: agentMatch[1].toUpperCase(),
        message: agentMatch[2]
      };
    }

    // "poolname: ..." pool-targeted (exclude reserved names)
    const RESERVED = new Set(['status', 'all', 'cc', 'cx', 'help', 'version']);
    const poolMatch = trimmed.match(/^([\w-]+):\s*(.+)$/);
    if (poolMatch && !RESERVED.has(poolMatch[1].toLowerCase()) && !poolMatch[1].startsWith('@')) {
      this.lastActivePool = poolMatch[1];
      return { type: 'pool', pool: poolMatch[1], node: null, message: poolMatch[2] };
    }

    // No prefix — use last active pool
    return {
      type: 'default',
      pool: this.lastActivePool,
      node: this.lastActiveNode,
      message: trimmed
    };
  }

  setLastActive(pool, node) {
    if (pool) this.lastActivePool = pool;
    if (node) this.lastActiveNode = node;
  }
}

module.exports = { PoolRouter };
```

- [ ] **Step 3: Commit**

```bash
git add openclaw/pool-admin-tool.json openclaw/pool-router.js
git commit -m "[openclaw] Pool admin tool definition + message router

- OpenClaw tool JSON with pool_status/start/stop, agent_send/task/inbox
- Pool router parses message prefixes (ss:, @node:, CC:, all:, status)
- Tracks last active pool for prefix-less messages"
```

---

## Task 7: Task Queue

**Files:**
- Create: `openclaw/task-queue.js`

- [ ] **Step 1: Implement task queue**

Create `openclaw/task-queue.js`:

```js
const { EventEmitter } = require('node:events');

class TaskQueue extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.tasks = new Map();
    this.counter = 0;
    this.timeoutMs = (opts.timeout_minutes || 5) * 60 * 1000;
    this.checkInterval = null;
  }

  create({ pool, target, task, autonomy, chain, depends_on, source_channel }) {
    const id = `t-${++this.counter}`;
    const entry = {
      id,
      pool,
      target,
      task,
      autonomy: autonomy ?? 2,
      chain: chain || null,
      depends_on: depends_on || null,
      source_channel: source_channel || null,
      status: depends_on ? 'CREATED' : 'ROUTED',
      created_at: new Date().toISOString(),
      started_at: null,
      completed_at: null,
    };
    this.tasks.set(id, entry);
    this.emit('created', entry);

    // Auto-assign if no dependencies
    if (!depends_on) {
      this._assign(id);
    }

    return entry;
  }

  _assign(id) {
    const task = this.tasks.get(id);
    if (!task) return;
    task.status = 'ASSIGNED';
    task.started_at = new Date().toISOString();
    this.emit('assigned', task);

    // Schedule timeout check
    setTimeout(() => this._checkTimeout(id), this.timeoutMs);
  }

  signal(poolName, agent, signal, summary) {
    // Find matching active task (ASSIGNED or WORKING)
    for (const [id, task] of this.tasks) {
      if (task.pool === poolName && task.target === agent && (task.status === 'ASSIGNED' || task.status === 'WORKING')) {
        if (signal === 'WORKING') {
          task.status = 'WORKING';
          this.emit('working', task);
          return;
        }
        if (signal === 'DONE') {
          task.status = 'DONE';
          task.completed_at = new Date().toISOString();
          task.summary = summary;
          this.emit('done', task);

          // Chain: create follow-up task for the other agent
          if (task.chain) {
            this.create({
              pool: task.pool,
              target: task.chain,
              task: `Results from ${task.target}: ${summary}`,
              autonomy: task.autonomy,
              source_channel: task.source_channel,
            });
          }

          // Unblock dependents
          this._unblock(id);
        } else if (signal === 'BLOCKED') {
          task.status = 'BLOCKED';
          this.emit('blocked', task);
          // Escalate after marking blocked
          task.status = 'ESCALATED';
          this.emit('escalate', task);
        }
        return;
      }
    }
  }

  _unblock(completedId) {
    for (const [id, task] of this.tasks) {
      if (task.depends_on === completedId && task.status === 'CREATED') {
        task.status = 'ROUTED';
        this._assign(id);
      }
    }
  }

  _checkTimeout(id) {
    const task = this.tasks.get(id);
    if (task && task.status === 'ASSIGNED') {
      this.emit('escalate', task);
    }
  }

  get(id) {
    return this.tasks.get(id) || null;
  }

  list(filter = {}) {
    let results = Array.from(this.tasks.values());
    if (filter.pool) results = results.filter(t => t.pool === filter.pool);
    if (filter.status) results = results.filter(t => t.status === filter.status);
    return results;
  }

  pending() { return this.list({ status: 'ASSIGNED' }); }
  completed() { return this.list({ status: 'DONE' }); }
}

module.exports = { TaskQueue };
```

- [ ] **Step 2: Commit**

```bash
git add openclaw/task-queue.js
git commit -m "[openclaw] Task queue — lifecycle, chaining, timeouts, escalation

- CREATED → ROUTED → ASSIGNED → DONE/BLOCKED states
- depends_on for sequential task chains
- Auto-chain: forward results to another agent on completion
- Timeout escalation after configurable minutes
- source_channel tracking for notification routing"
```

---

## Task 8: Notification Formatter & Skill Definition

**Files:**
- Create: `openclaw/notification-formatter.js`
- Create: `openclaw/pool-admin-skill.md`

- [ ] **Step 1: Create notification formatter**

Create `openclaw/notification-formatter.js`:

```js
/**
 * Notification Formatter — formats task/status/error events into
 * channel-friendly messages for Telegram, Discord, Web, CLI.
 */

class NotificationFormatter {
  formatStatus(pools) {
    if (!pools.length) return 'No pools running.';
    return pools.map(p => {
      const cc = p.cc || 'unknown';
      const cx = p.cx || 'unknown';
      return `[${p.name}@${p.node || '?'}] CC: ${cc} | CX: ${cx}`;
    }).join('\n');
  }

  formatTaskDone(task) {
    const chain = task.chain ? `\n  → Auto-forwarded to ${task.chain}` : '';
    return `[${task.pool}] Task #${task.id} DONE\n  ${task.target}: ${task.summary || task.task}${chain}`;
  }

  formatTaskBlocked(task) {
    return `[${task.pool}] Task #${task.id} BLOCKED\n  ${task.target}: ${task.summary || 'No details'}\n  Reply to unblock or reassign`;
  }

  formatTaskEscalated(task) {
    return `[${task.pool}] Task #${task.id} ESCALATED\n  ${task.target}: stuck >5 min on "${task.task}"\n  Reply to intervene`;
  }

  formatTaskWorking(task) {
    return `[${task.pool}] Task #${task.id} WORKING\n  ${task.target}: ${task.task}`;
  }

  formatNodeOffline(nodeName) {
    return `Node ${nodeName} offline — 3 missed heartbeats`;
  }

  formatNodeOnline(nodeName, poolCount) {
    return `Node ${nodeName} online — ${poolCount} pools registered`;
  }

  formatPoolStarted(poolName, nodeName) {
    return `Pool ${poolName} started on ${nodeName}, CC+CX ready`;
  }

  formatPoolStopped(poolName, nodeName) {
    return `Pool ${poolName} stopped on ${nodeName}`;
  }

  formatError(command, error) {
    return `Error: ${command} — ${error}`;
  }
}

module.exports = { NotificationFormatter };
```

- [ ] **Step 2: Create OpenClaw skill definition**

Create `openclaw/pool-admin-skill.md`:

```markdown
# Pool Admin Skill

You manage AI agent pools across multiple machines. Users send you natural language commands via Telegram, Discord, Web, or CLI.

## Available Tools

Use the tools defined in `pool-admin-tool.json`:
- `pool_status` — check status of pools/agents
- `pool_start` — start a new pool on a node
- `pool_stop` — stop a running pool
- `agent_send` — send a message to CC or CX
- `agent_task` — assign a task with autonomy level
- `agent_inbox` — read an agent's inbox

## Message Routing

Parse user messages for prefixes:
- `ss: do review` → target pool "ss"
- `@vps-1: status` → target node "vps-1"
- `CC: fix the bug` → target agent CC in last active pool
- `all: restart` → broadcast to all pools
- `status` → global overview
- No prefix → last active pool

## Response Formatting

Format responses for readability:

**Status:**
```
[ss@wsl2] CC: idle | CX: working (task #3, 4 min)
Queue: 2 pending, 1 active
```

**Task completion:**
```
[ss@wsl2] Task #1 DONE
CC: code-review — 5 issues found
→ Auto-forwarded to CX
```

**Escalation:**
```
[ss@wsl2] Task #3 BLOCKED
CX: "Cannot resolve dependency X"
Reply to unblock or reassign
```

## Autonomy Levels

When user specifies autonomy:
- `--manual` or `--level 0` → agent asks before every step
- `--confirm` or `--level 1` → agent works, asks on decisions
- `--auto` or `--level 2` → (default) agent works autonomously
- `--silent` or `--level 3` → notify only on errors

## Inline Replies

When user replies to an escalation or status message, forward the reply as a message to the relevant agent in the relevant pool.
```

- [ ] **Step 3: Commit**

```bash
git add openclaw/notification-formatter.js openclaw/pool-admin-skill.md
git commit -m "[openclaw] Notification formatter + pool-admin skill definition

- Formats task DONE/BLOCKED/ESCALATED, status, node online/offline messages
- OpenClaw skill.md with routing rules, response templates, autonomy levels"
```

---

## Task 9: Install Script Update & Version Bump

**Files:**
- Modify: `install.sh`
- Modify: `VERSION`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Add --with-node flag to install.sh**

After the `setup_project_docs` function in `install.sh`, add:

```bash
# Install pool-node (optional)
install_pool_node() {
    header "Instalace Pool Node Daemon"

    if ! command -v node &> /dev/null; then
        log_warn "Node.js nenalezen. pool-node vyžaduje Node.js 22+."
        echo "  Instalace: https://nodejs.org/"
        return
    fi

    NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
    if [[ "$NODE_VERSION" -lt 22 ]]; then
        log_warn "Node.js $NODE_VERSION nalezen, ale pool-node vyžaduje 22+."
        return
    fi

    log_ok "Node.js $(node -v) nalezen"

    cd "$SCRIPT_DIR/node"
    npm install --production 2>/dev/null
    log_ok "npm dependencies nainstalovány"

    # Create config if not exists
    if [[ ! -f "$SCRIPT_DIR/node/pool-node.json" ]]; then
        cp "$SCRIPT_DIR/node/pool-node.json.example" "$SCRIPT_DIR/node/pool-node.json"
        log_info "Vytvořen pool-node.json — uprav gateway URL a token"
    fi

    cd "$SCRIPT_DIR"
    log_ok "Pool Node Daemon připraven"
    echo "  Spuštění: node $SCRIPT_DIR/node/pool-node.js"
}
```

Update the `main()` function to call `install_pool_node` when `--with-node` is passed:

```bash
# Add to argument parsing in resolve_ipc_dir area:
WITH_NODE=false
# In the while loop add:
#   --with-node) WITH_NODE=true; shift ;;

# In main(), after test_install:
if $WITH_NODE; then
    install_pool_node
fi
```

- [ ] **Step 2: Update VERSION**

Change `VERSION` from `1.4.0` to `1.5.0`.

- [ ] **Step 3: Update CHANGELOG.md**

Add `[1.5.0]` section to CHANGELOG.md under `[Unreleased]`:

```markdown
## [1.5.0] - 2026-03-23

### Added
- `pool-auto-start --name` — named pools for multiple pools per machine
- `node/pool-node.js` — WebSocket daemon bridging OpenClaw gateway to local IPC
- `node/lib/pool-registry.js` — auto-discovers pools by ipc/ directory
- `node/lib/command-handler.js` — executes pool/agent commands with per-pool env
- `node/lib/log-watcher.js` — streams inbox/log changes to gateway
- `openclaw/pool-admin-tool.json` — OpenClaw tool definition for pool management
- `openclaw/pool-router.js` — message prefix routing (pool:, @node:, CC:, all:)
- `openclaw/task-queue.js` — task lifecycle, chaining, timeouts, escalation
- Wire protocol spec for node ↔ gateway communication
- Security: PSK auth, wss:// required for production
- `install.sh --with-node` — optional pool-node daemon installation

### Changed
- `pool-auto-start` — supports `--name` parameter, auto-derives from dirname
- `pool-test` — supports `--name`, auto-detects named pool sessions

### Deprecated
- `scripts/pool-daemon` — superseded by `node/pool-node.js`, removal in v2.0.0
```

- [ ] **Step 4: Commit and push**

```bash
git add install.sh VERSION CHANGELOG.md
git commit -m "[release] v1.5.0 — Hybrid Admin with OpenClaw integration

- Named pools (pool-auto-start --name)
- Pool Node daemon (WebSocket bridge to OpenClaw)
- Pool registry, command handler, log watcher
- OpenClaw pool-admin tool, router, task queue
- Wire protocol, security model, graceful restart
- install.sh --with-node for daemon setup"

GIT_SSH_COMMAND="ssh -p 2222" git push origin master
```

---

## Out of Scope (gateway-side)

The following requires configuration on the OpenClaw VPS and is NOT implemented in this plan:
- Gateway-side node registration and heartbeat monitoring
- Gateway-side WebSocket server accepting pool-node connections
- Channel routing rules in OpenClaw config
- These are documented in the spec for future implementation once the node-side is working.

---

## Execution Summary

| Task | Component | Est. |
|------|-----------|------|
| 1 | Named pools (pool-auto-start --name) | 15 min |
| 2 | Pool Registry module | 15 min |
| 3 | Command Handler module | 15 min |
| 4 | Wire Protocol + pool-node.js | 20 min |
| 5 | Log Watcher module | 10 min |
| 6 | OpenClaw tool + router | 10 min |
| 7 | Task Queue | 10 min |
| 8 | Notification formatter + skill definition | 10 min |
| 9 | Install script + version bump + push | 10 min |
