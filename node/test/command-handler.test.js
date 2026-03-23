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
