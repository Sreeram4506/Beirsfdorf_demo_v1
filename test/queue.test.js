import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBudget, createQueue } from '../server/queue.js';

const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('runs what fits side by side, in order, and oversized work alone', async () => {
  const run = createBudget(10);
  const running = new Set();
  const finish = {};
  const start = (name, cost) => run(cost, () => new Promise((resolve) => {
    running.add(name);
    finish[name] = () => { running.delete(name); resolve(name); };
  }));
  const results = [start('a', 4), start('b', 6), start('big', 99), start('c', 1)];
  await tick();
  assert.deepEqual([...running], ['a', 'b']);
  finish.a();
  await tick();
  assert.deepEqual([...running], ['b']);
  finish.b();
  await tick();
  assert.deepEqual([...running], ['big']);
  finish.big();
  await tick();
  finish.c();
  assert.deepEqual(await Promise.all(results), ['a', 'b', 'big', 'c']);
});

test('goes on after work that fails', async () => {
  const inOrder = createQueue();
  await assert.rejects(inOrder(() => { throw new Error('broken'); }), /broken/);
  assert.equal(await inOrder(() => 'next'), 'next');
});
