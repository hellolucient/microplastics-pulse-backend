import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { postDailyTrigger, manualTriggerAuthorized, timingSafeEqual } from './index.js';

function jsonResponse(status, body) {
  return {
    status,
    async text() {
      return JSON.stringify(body);
    },
  };
}

test('timingSafeEqual matches equal strings and rejects others', () => {
  assert.equal(timingSafeEqual('secret', 'secret'), true);
  assert.equal(timingSafeEqual('secret', 'secreT'), false);
  assert.equal(timingSafeEqual('secret', 'secret-longer'), false);
  assert.equal(timingSafeEqual('', ''), true);
});

test('200 and 207 are ok, including SKIPPED', async () => {
  const ok = await postDailyTrigger({}, async () => jsonResponse(200, { status: 'SUCCESS' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.bodyStatus, 'SUCCESS');

  const partial = await postDailyTrigger({}, async () => jsonResponse(207, { status: 'PARTIAL' }));
  assert.equal(partial.ok, true);

  const skipped = await postDailyTrigger({}, async () => jsonResponse(207, { status: 'SKIPPED' }));
  assert.equal(skipped.ok, true);
  assert.equal(skipped.bodyStatus, 'SKIPPED');
});

test('SKIPPED on a non-207 status is still ok, and other errors are not retried', async () => {
  const skipped = await postDailyTrigger({}, async () => jsonResponse(500, { status: 'SKIPPED' }));
  assert.equal(skipped.ok, true);
  assert.equal(skipped.bodyStatus, 'SKIPPED');

  let calls = 0;
  const denied = await postDailyTrigger({}, async () => {
    calls += 1;
    return jsonResponse(401, { error: 'Unauthorized' });
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.httpStatus, 401);
  assert.equal(calls, 1);
});

test('a dropped connection is not a failure', async () => {
  const dropped = await postDailyTrigger({}, async () => {
    throw new Error('network connection lost');
  });
  assert.equal(dropped.ok, true);
  assert.equal(dropped.reason, 'connection_dropped');
});

test('X-Trigger-Secret is sent only when TRIGGER_SECRET is set', async () => {
  let seen = null;
  await postDailyTrigger({ TRIGGER_SECRET: 'abc' }, async (_url, init) => {
    seen = init.headers;
    return jsonResponse(200, { status: 'SUCCESS' });
  });
  assert.equal(seen['X-Trigger-Secret'], 'abc');

  let seenWithout = null;
  await postDailyTrigger({}, async (_url, init) => {
    seenWithout = init.headers;
    return jsonResponse(200, { status: 'SUCCESS' });
  });
  assert.equal(Object.prototype.hasOwnProperty.call(seenWithout, 'X-Trigger-Secret'), false);
});

test('manual fetch requires the same secret and POST', async () => {
  const request = (value) => ({ headers: { get: () => value } });
  assert.equal(manualTriggerAuthorized(request('abc'), { TRIGGER_SECRET: 'abc' }), true);
  assert.equal(manualTriggerAuthorized(request('nope'), { TRIGGER_SECRET: 'abc' }), false);
  assert.equal(manualTriggerAuthorized(request('abc'), {}), false);
  assert.equal(manualTriggerAuthorized(request(''), { TRIGGER_SECRET: 'abc' }), false);

  const env = { TRIGGER_SECRET: 'abc' };
  const headers = { 'X-Trigger-Secret': 'abc' };
  const getRes = await worker.fetch(
    new Request('https://worker.test/', { method: 'GET', headers }),
    env,
    { waitUntil() {} }
  );
  assert.equal(getRes.status, 405);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse(200, { status: 'SKIPPED' });
  try {
    let pending = Promise.resolve();
    const postRes = await worker.fetch(
      new Request('https://worker.test/', { method: 'POST', headers }),
      env,
      { waitUntil(p) { pending = p; } }
    );
    assert.equal(postRes.status, 202);
    await pending;
  } finally {
    globalThis.fetch = originalFetch;
  }

  const open = await worker.fetch(
    new Request('https://worker.test/', { method: 'POST' }),
    env,
    { waitUntil() {} }
  );
  assert.equal(open.status, 401);
});
