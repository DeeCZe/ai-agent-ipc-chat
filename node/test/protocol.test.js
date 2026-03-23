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
