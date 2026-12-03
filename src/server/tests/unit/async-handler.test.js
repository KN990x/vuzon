import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asyncHandler } from '../../bootstrap/async-handler.js';

test('asyncHandler passes a rejected handler to next(err)', async () => {
  const failure = new Error('boom');
  const calls = [];
  await new Promise((resolve) => {
    asyncHandler(async () => {
      throw failure;
    })({}, {}, (err) => {
      calls.push(err);
      resolve();
    });
  });
  assert.deepEqual(calls, [failure]);
});

test('asyncHandler passes a synchronous throw to next(err) too', async () => {
  const failure = new Error('sync');
  const calls = [];
  await new Promise((resolve) => {
    asyncHandler(() => {
      throw failure;
    })({}, {}, (err) => {
      calls.push(err);
      resolve();
    });
  });
  assert.deepEqual(calls, [failure]);
});

test('asyncHandler does not call next when the handler succeeds', async () => {
  let nextCalled = false;
  await asyncHandler(async (_req, res) => {
    res.done = true;
  })({}, {}, () => {
    nextCalled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nextCalled, false);
});
