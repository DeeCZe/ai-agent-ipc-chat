const { EventEmitter } = require('node:events');

class TaskQueue extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.tasks = new Map();
    this.counter = 0;
    this.timeoutMs = (opts.timeout_minutes || 5) * 60 * 1000;
  }

  create({ pool, target, task, autonomy, chain, depends_on, source_channel }) {
    const id = `t-${++this.counter}`;
    const entry = {
      id, pool, target, task,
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

    setTimeout(() => this._checkTimeout(id), this.timeoutMs);
  }

  signal(poolName, agent, signal, summary) {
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

          if (task.chain) {
            this.create({
              pool: task.pool,
              target: task.chain,
              task: `Results from ${task.target}: ${summary}`,
              autonomy: task.autonomy,
              source_channel: task.source_channel,
            });
          }

          this._unblock(id);
        } else if (signal === 'BLOCKED') {
          task.status = 'BLOCKED';
          this.emit('blocked', task);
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
