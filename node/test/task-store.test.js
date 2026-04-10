const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { TaskStore } = require('../lib/task-store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-test-'));
}

// Test: append and load
{
  const dir = tmpDir();
  const store = new TaskStore(dir);
  store.append({ id: 't1', status: 'ASSIGNED', agent: 'CC', summary: 'Review code' });
  store.append({ id: 't2', status: 'WORKING', agent: 'CX', summary: 'Run tests' });
  const tasks = store.load();
  assert.strictEqual(tasks.size, 2);
  assert.strictEqual(tasks.get('t1').status, 'ASSIGNED');
  assert.strictEqual(tasks.get('t2').agent, 'CX');
  console.log('PASS: append and load');
  fs.rmSync(dir, { recursive: true });
}

// Test: last entry wins
{
  const dir = tmpDir();
  const store = new TaskStore(dir);
  store.append({ id: 't1', status: 'ASSIGNED', agent: 'CC', summary: 'Review' });
  store.append({ id: 't1', status: 'WORKING', agent: 'CC', summary: 'Review' });
  store.append({ id: 't1', status: 'DONE', agent: 'CC', summary: 'Review' });
  const tasks = store.load();
  assert.strictEqual(tasks.size, 1);
  assert.strictEqual(tasks.get('t1').status, 'DONE');
  console.log('PASS: last entry wins');
  fs.rmSync(dir, { recursive: true });
}

// Test: compact removes terminal tasks
{
  const dir = tmpDir();
  const store = new TaskStore(dir);
  store.append({ id: 't1', status: 'DONE', agent: 'CC', summary: 'Done task' });
  store.append({ id: 't2', status: 'CANCELLED', agent: 'CX', summary: 'Cancelled' });
  store.append({ id: 't3', status: 'WORKING', agent: 'CC', summary: 'Active' });
  store.compact();
  const tasks = store.load();
  assert.strictEqual(tasks.size, 1);
  assert.strictEqual(tasks.get('t3').status, 'WORKING');
  console.log('PASS: compact removes terminal tasks');
  fs.rmSync(dir, { recursive: true });
}

// Test: empty file
{
  const dir = tmpDir();
  const store = new TaskStore(dir);
  const tasks = store.load();
  assert.strictEqual(tasks.size, 0);
  console.log('PASS: empty file');
  fs.rmSync(dir, { recursive: true });
}

// Test: cancel
{
  const dir = tmpDir();
  const store = new TaskStore(dir);
  store.append({ id: 't1', status: 'WORKING', agent: 'CC', summary: 'Active task' });
  const result = store.cancel('t1');
  assert.strictEqual(result.status, 'CANCELLED');
  const tasks = store.load();
  assert.strictEqual(tasks.get('t1').status, 'CANCELLED');
  console.log('PASS: cancel');
  fs.rmSync(dir, { recursive: true });
}

// Test: list with filter
{
  const dir = tmpDir();
  const store = new TaskStore(dir);
  store.append({ id: 't1', status: 'WORKING', agent: 'CC', pool: 'familyeye' });
  store.append({ id: 't2', status: 'DONE', agent: 'CX', pool: 'familyeye' });
  store.append({ id: 't3', status: 'WORKING', agent: 'CC', pool: 'creator' });
  const working = store.list({ status: 'WORKING' });
  assert.strictEqual(working.length, 2);
  const feWorking = store.list({ status: 'WORKING', pool: 'familyeye' });
  assert.strictEqual(feWorking.length, 1);
  console.log('PASS: list with filter');
  fs.rmSync(dir, { recursive: true });
}

console.log('All TaskStore tests passed.');
