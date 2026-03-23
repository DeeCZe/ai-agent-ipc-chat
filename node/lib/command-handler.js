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
    const levels = { 0: '[MANUAL]', 1: '[CONFIRM]', 2: '[AUTO]', 3: '[SILENT]' };
    const prefix = levels[args.autonomy || 2] || '[AUTO]';
    const msg = `${prefix} ${args.task}`;
    return this._agentSend({ pool: args.pool, target: args.target, msg });
  }
}

module.exports = { CommandHandler };
