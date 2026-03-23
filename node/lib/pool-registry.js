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
