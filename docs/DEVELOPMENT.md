# Development Guide

**Dual AI Admin IPC System v1.5.0**

This guide covers everything a new contributor needs to set up a development
environment, run tests, add features, and ship releases.

---

## 1. Development Setup

### Prerequisites

- Linux or WSL2 (the IPC system relies on tmux and bash)
- Node.js 22+ (for `pool-node` daemon and tests)
- tmux, inotify-tools
- Git with SSH access to the remote

### Clone and Install

```bash
git clone <repo-url> agent
cd agent

# Install bash scripts to ~/bin/
./install.sh /path/to/your/project

# (Optional) Install pool-node daemon dependencies
./install.sh /path/to/your/project --with-node

# Or install Node.js dependencies manually
cd node && npm install
```

### Verify Installation

```bash
# Confirm scripts are on PATH
command -v pool-msg ipc-send ipc-read ping-a ping-b pool-auto-start

# Run the test suite
cd node && npm test
```

### Environment Variables

The IPC system uses these variables (written to `~/.bashrc` by `install.sh`):

| Variable | Example | Purpose |
|----------|---------|---------|
| `POOL_ADMIN_ID` | `CC` | Agent identity (CC/CX/CCM) |
| `POOL_IPC_DIR` | `/opt/project/ipc` | IPC directory (inboxes, logs, locks) |
| `POOL_IPC_LOG` | `$POOL_IPC_DIR/admin-chat.log` | Admin chat log path |
| `POOL_IPC_LOCK` | `$POOL_IPC_DIR/.lock` | Lockfile path |
| `AGENT_A_PANE` | `pool:1.1` | tmux pane target for Agent A (CC) |
| `AGENT_B_PANE` | `pool:1.2` | tmux pane target for Agent B (CX) |

---

## 2. Project Conventions

### Commit Messages

Format: `[type] description`

Prefix tags:

| Tag | Use for |
|-----|---------|
| `[ipc]` | Changes to IPC scripts or protocol |
| `[node]` | Changes in `node/` (pool-node daemon) |
| `[openclaw]` | Changes in `openclaw/` (gateway components) |
| `[docs]` | Documentation only |
| `[release]` | Version bumps and release commits |

Example:
```
[node] Add reconnect backoff to pool-node WebSocket client
[ipc] Fix race condition in ipc-read archive rotation
[release] v1.5.0 -- hybrid admin with OpenClaw gateway
```

### Bash Scripts

- All scripts must pass `shellcheck` with zero warnings.
- Every script starts with `set -euo pipefail`.
- Use `"${VAR}"` quoting consistently.
- Scripts live in `scripts/` and are symlinked to `~/bin/` by `install.sh`.

### Node.js

- **CommonJS only** (`require`/`module.exports`). No ESM, no transpilers.
- Use the **Node.js built-in test runner** (`node:test`). No Mocha, Jest, or other frameworks.
- No external test dependencies. The only production dependencies are `ws` and `chokidar`.

### File Naming

- All filenames use **kebab-case**: `pool-registry.js`, `command-handler.js`, `pool-auto-start`.
- Test files mirror source files: `lib/pool-registry.js` -> `test/pool-registry.test.js`.

---

## 3. Testing

### Running Tests

```bash
cd node && npm test
```

This runs `node --test test/*.test.js`, which discovers all `*.test.js` files
in `node/test/`.

### Test Structure

One test file per module:

| Source | Test |
|--------|------|
| `node/lib/pool-registry.js` | `node/test/pool-registry.test.js` |
| `node/lib/command-handler.js` | `node/test/command-handler.test.js` |
| `node/pool-node.js` (protocol functions) | `node/test/protocol.test.js` |

### Writing Tests

Use `node:test` and `node:assert` exclusively:

```js
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');

describe('ModuleName', () => {
  it('does the expected thing', () => {
    assert.strictEqual(actual, expected);
  });
});
```

When tests need filesystem state, create a temp directory in `beforeEach`
and clean it up in `afterEach`:

```js
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

let tmpDir;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-test-'));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
```

### What to Test

- Every exported function.
- Error cases: unknown commands, missing arguments, malformed input.
- Edge cases: empty registries, duplicate registrations, concurrent operations.
- Protocol messages: correct JSON shape, required fields present.

---

## 4. Adding Features

### Adding a New IPC Command

1. **Define the command** in `openclaw/pool-admin-tool.json` (JSON schema for
   the function-calling interface).
2. **Implement execution** in `node/lib/command-handler.js` -- add a case to
   the command dispatch that shells out to the appropriate IPC script with
   the correct environment variables.
3. **Write tests** in `node/test/command-handler.test.js`.
4. **Update the skill instructions** in `openclaw/pool-admin-skill.md` so the
   LLM knows when and how to use the new command.

### Adding a New Notification Type

1. Edit `openclaw/notification-formatter.js`.
2. Add a formatter function for the new event type.
3. Add a case to the main `format()` dispatch.
4. The formatter must return a plain-text string suitable for Telegram/Discord.

### Adding a New Routing Prefix

1. Edit `openclaw/pool-router.js`.
2. Add the new prefix pattern to the router's regex table.
3. Return the resolved target (pool name, node name, or agent ID).
4. Update `openclaw/pool-admin-skill.md` to document the new prefix.

### Adding a New Task State

1. Edit `openclaw/task-queue.js`.
2. Add the state constant and define valid transitions from/to it.
3. Update timeout and escalation rules if the state is blocking.
4. Update `docs/WIRE_PROTOCOL.md` if the state appears in wire messages.

### Adding a New Bash Script

1. Create the script in `scripts/` (kebab-case, `#!/usr/bin/env bash`,
   `set -euo pipefail`).
2. Run `shellcheck scripts/your-script` and fix all warnings.
3. Add an `install` line in `install.sh` so it gets symlinked to `~/bin/`.
4. Update the scripts table in `CLAUDE.md`.
5. Add a CHANGELOG entry.

---

## 5. Architecture Decisions

Full architectural documentation is in `docs/ARCHITECTURE.md`.

Key decisions summarized:

- **File-based IPC** (admin-chat.log, inbox-*.jsonl) was chosen for
  simplicity, debuggability, and zero-dependency operation. Any tool that
  can read files can inspect the message history. No message broker needed.

- **Hybrid three-layer architecture** (v1.5.0) was chosen to scale from
  single-machine to multi-machine without changing the local IPC layer.
  The OpenClaw gateway handles routing and orchestration; pool-node daemons
  bridge WebSocket commands to the same local bash scripts. Local IPC
  scripts remain unchanged.

- **CommonJS and Node.js built-in test runner** were chosen to keep the
  dependency footprint minimal. The pool-node daemon has exactly two
  production dependencies (`ws`, `chokidar`).

- **Bash scripts for local IPC** were chosen because they run everywhere,
  have no startup cost, and are trivially inspectable by both humans and
  AI agents.

---

## 6. Specs and Plans

Design documents live in `docs/superpowers/`:

```
docs/superpowers/
  specs/    -- Design documents (created BEFORE implementation)
  plans/    -- Step-by-step implementation plans (task checklists)
```

### Specs (`specs/`)

Specs describe the architecture, component responsibilities, wire protocols,
and security model for a feature. They are written and approved before any
code is written.

Reference: `docs/superpowers/specs/2026-03-23-hybrid-admin-openclaw-design.md`
-- the design spec for the hybrid admin system introduced in v1.5.0.

### Plans (`plans/`)

Plans break an approved spec into ordered implementation tasks with checkbox
syntax (`- [ ]`) for progress tracking. Each task is small enough for one
commit.

Reference: `docs/superpowers/plans/2026-03-23-hybrid-admin-v1.5.0.md`
-- the implementation plan for v1.5.0.

### Naming Convention

Files are named `YYYY-MM-DD-short-description.md` so they sort chronologically.

---

## 7. Releasing

1. **Update `VERSION`** to the new version number (e.g., `1.6.0`).
2. **Update `CHANGELOG.md`**:
   - Move items from `[Unreleased]` into a new `[X.Y.Z] - YYYY-MM-DD` section.
   - Categorize entries under `Added`, `Changed`, `Fixed`, `Deprecated`, `Security`.
3. **Commit**:
   ```bash
   git add VERSION CHANGELOG.md
   git commit -m "[release] vX.Y.Z -- short description of the release"
   ```
4. **Push**:
   ```bash
   GIT_SSH_COMMAND="ssh -p 2222" git push origin master
   ```

---

## 8. Deprecation Policy

| Component | Status | Deprecated in | Removal planned |
|-----------|--------|---------------|-----------------|
| `scripts/pool-daemon` | Deprecated | v1.5.0 | v2.0.0 |

`pool-daemon` is superseded by `node/pool-node.js`, which provides the same
functionality (background monitoring, heartbeat, auto-restart) plus WebSocket
connectivity to the OpenClaw gateway. Do not add features to `pool-daemon`.
New daemon work goes into `node/pool-node.js`.

If you encounter code that depends on `pool-daemon`, update it to use
`pool-node` instead.
