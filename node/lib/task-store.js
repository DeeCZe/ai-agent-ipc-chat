const fs = require('node:fs');
const path = require('node:path');

const TERMINAL_STATUSES = new Set(['DONE', 'CANCELLED', 'ESCALATED']);

class TaskStore {
  constructor(ipcDir) {
    this.path = path.join(ipcDir, 'tasks.jsonl');
    this.archiveDir = path.join(ipcDir, 'archive');
  }

  append(task) {
    const entry = { ...task, updated: new Date().toISOString() };
    fs.appendFileSync(this.path, JSON.stringify(entry) + '\n');
  }

  load() {
    if (!fs.existsSync(this.path)) return new Map();
    const content = fs.readFileSync(this.path, 'utf-8').trim();
    if (!content) return new Map();

    const tasks = new Map();
    for (const line of content.split('\n')) {
      if (!line.trim()) continue;
      try {
        const task = JSON.parse(line);
        tasks.set(task.id, task);
      } catch {
        // Skip malformed lines
      }
    }
    return tasks;
  }

  compact() {
    const tasks = this.load();

    // Archive terminal tasks
    const toArchive = [...tasks.values()].filter(t => TERMINAL_STATUSES.has(t.status));
    if (toArchive.length > 0) {
      fs.mkdirSync(this.archiveDir, { recursive: true });
      const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const archivePath = path.join(this.archiveDir, `tasks-${date}.jsonl`);
      fs.appendFileSync(archivePath, toArchive.map(t => JSON.stringify(t)).join('\n') + '\n');
    }

    // Keep only active tasks
    const active = [...tasks.values()].filter(t => !TERMINAL_STATUSES.has(t.status));
    fs.writeFileSync(this.path, active.map(t => JSON.stringify(t)).join('\n') + (active.length ? '\n' : ''));
  }

  list(filter = {}) {
    const tasks = this.load();
    let result = [...tasks.values()];
    if (filter.status) {
      const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
      result = result.filter(t => statuses.includes(t.status));
    }
    if (filter.pool) {
      result = result.filter(t => t.pool === filter.pool);
    }
    return result;
  }

  cancel(taskId) {
    const tasks = this.load();
    const task = tasks.get(taskId);
    if (!task) return null;
    this.append({ ...task, status: 'CANCELLED' });
    return { ...task, status: 'CANCELLED' };
  }
}

module.exports = { TaskStore };
