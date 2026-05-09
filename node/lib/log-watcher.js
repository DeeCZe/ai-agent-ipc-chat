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
        let entry = line;
        try { entry = JSON.parse(line); } catch { /* plain text log line */ }

        this.emit('log', { pool: poolName, source, entry });

        const body = typeof entry === 'object' ? entry.body || '' : entry;
        // Emit one signal per line; precedence DONE > BLOCKED > WORKING (terminal states win).
        // Restrict matches to keywords at start of body or after status separators to reduce
        // false positives in prose (e.g. "the WORKING tree" or "almost done").
        let signal = null;
        if (/(?:^|[\s:|>])DONE\b/.test(body)) signal = 'DONE';
        else if (/(?:^|[\s:|>])BLOCKED\b/.test(body)) signal = 'BLOCKED';
        else if (/(?:^|[\s:|>])WORKING\b/.test(body)) signal = 'WORKING';
        if (signal) {
          this.emit('task_signal', { pool: poolName, agent: entry.from || 'unknown', signal, summary: body });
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
