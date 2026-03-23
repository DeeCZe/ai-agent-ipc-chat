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
