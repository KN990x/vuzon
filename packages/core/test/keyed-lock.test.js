import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKeyedLock } from '../src/email-routing/keyed-lock.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('keyed lock: same key runs in order, even after a rejection', async () => {
  const lock = createKeyedLock();
  const order = [];
  const first = lock('a', async () => {
    await tick();
    order.push(1);
    throw new Error('boom');
  });
  const second = lock('a', async () => {
    order.push(2);
    return 'ok';
  });
  await assert.rejects(first, /boom/);
  assert.equal(await second, 'ok');
  assert.deepEqual(order, [1, 2]);
});

test('keyed lock: different keys do not wait for each other', async () => {
  const lock = createKeyedLock();
  const order = [];
  let release;
  const blocked = lock('a', () => new Promise((resolve) => {
    release = resolve;
  }));
  await lock('b', async () => {
    order.push('b');
  });
  order.push('after-b');
  release();
  await blocked;
  assert.deepEqual(order, ['b', 'after-b']);
});
