const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {
  adminAuth,
  normalizePath,
  isPublicPath,
  resetFailOpenWarningForTests,
  setAuthClientForTests,
} = require('../lib/adminAuth');

function app() {
  const server = express();
  server.use(adminAuth);
  server.get('/api/latest-news', (_req, res) => res.json({ ok: true, route: 'latest-news' }));
  server.get('/api/latest-news/search', (_req, res) => res.json({ ok: true }));
  server.get('/api/story/:id', (_req, res) => res.json({ ok: true }));
  server.get('/api/rag-documents/public', (_req, res) => res.json({ ok: true }));
  server.get('/api/rag-documents/public/list', (_req, res) => res.json({ ok: true }));
  server.get('/api/rag-documents/public/search', (_req, res) => res.json({ ok: true }));
  server.get('/api/rag-documents/public/:id', (_req, res) => res.json({ ok: true }));
  server.post('/api/collect-email', (_req, res) => res.json({ ok: true }));
  server.get('/api', (_req, res) => res.send('up'));
  server.post('/api/admin/trigger-automation', (_req, res) => res.json({ ok: true }));
  server.get('/api/admin/automation-logs', (_req, res) => res.json({ ok: true }));
  server.get('/api/admin/cron-status', (_req, res) => res.json({ ok: true }));
  server.all('/api/trigger-fetch', (_req, res) => res.json({ ok: true }));
  server.post('/api/regenerate-image', (_req, res) => res.json({ ok: true }));
  server.get('/admin/missing-images', (_req, res) => res.type('html').send('<p>tool</p>'));
  server.post('/api/admin/chat', (_req, res) => res.json({ ok: true }));
  return server;
}

async function withServer(fn) {
  const expressApp = app();
  const httpServer = expressApp.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      if (httpServer.listening) resolve();
      else httpServer.once('listening', resolve);
    });
    const addr = httpServer.address();
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    if (typeof httpServer.closeAllConnections === 'function') httpServer.closeAllConnections();
    if (httpServer.listening) {
      await new Promise((resolve, reject) => httpServer.close((err) => (err ? reject(err) : resolve())));
    }
  }
}

function fakeAuth(handler) {
  return {
    auth: {
      getUser: handler,
    },
  };
}

test.beforeEach(() => {
  delete process.env.TRIGGER_SECRET;
  delete process.env.SUPABASE_JWT_SECRET;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_KEY;
  delete process.env.SUPABASE_ANON_KEY;
  resetFailOpenWarningForTests();
});

test('normalizePath folds case, slashes, dots, and encoding', () => {
  assert.equal(normalizePath('/API/admin/trigger-automation'), '/api/admin/trigger-automation');
  assert.equal(normalizePath('/api/trigger-fetch/'), '/api/trigger-fetch');
  assert.equal(normalizePath('/admin/missing-images/'), '/admin/missing-images');
  assert.equal(normalizePath('/api/Admin/cron-status'), '/api/admin/cron-status');
  assert.equal(normalizePath('/api/admin/cron-status/'), '/api/admin/cron-status');
  assert.equal(normalizePath('/api//admin///cron-status'), '/api/admin/cron-status');
  assert.equal(normalizePath('/api/admin/%63ron-status'), '/api/admin/cron-status');
  assert.equal(normalizePath('/api%2Fadmin%2Fcron-status'), '/api/admin/cron-status');
  assert.equal(normalizePath('/api/./admin/cron-status'), '/api/admin/cron-status');
  assert.equal(normalizePath('/API/latest-news/'), '/api/latest-news');
  assert.equal(isPublicPath('/API/latest-news/'), true);
  assert.equal(isPublicPath('/api/admin/../latest-news'), false);
  assert.equal(isPublicPath('/api/admin/cron-status'), false);
});

test('fail-open when TRIGGER_SECRET is unset, even if Supabase env is present', async () => {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'service-key';
  process.env.SUPABASE_JWT_SECRET = 'ignored';
  await withServer(async (base) => {
    const res = await fetch(`${base}/API/admin/trigger-automation`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
});

test('public reads and collect-email stay open when the lock is on', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  await withServer(async (base) => {
    for (const path of [
      '/api/latest-news',
      '/API/latest-news/',
      '/api/latest-news/search?q=plastic',
      '/api/story/abc',
      '/api/story/abc/',
      '/api/rag-documents/public',
      '/api/rag-documents/public/list',
      '/api/rag-documents/public/search?q=plastic',
      '/api/rag-documents/public/doc-1',
      '/api',
      '/API/',
    ]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
    }
    // Express does not mount this URL on the news handler. It must stay off the lock.
    const doubled = await fetch(`${base}/api//latest-news`);
    assert.notEqual(doubled.status, 401);
    const email = await fetch(`${base}/api/collect-email`, { method: 'POST' });
    assert.equal(email.status, 200);
  });
});

test('case, slash, and encoded admin paths are rejected with no credentials', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  await withServer(async (base) => {
    const paths = [
      ['POST', '/API/admin/trigger-automation'],
      ['GET', '/API/trigger-fetch'],
      ['GET', '/api/trigger-fetch/'],
      ['GET', '/admin/missing-images/'],
      ['GET', '/api/Admin/cron-status'],
      ['GET', '/api/admin/cron-status/'],
      ['GET', '/api//admin///cron-status'],
      ['GET', '/api/admin/%63ron-status'],
      ['GET', '/api%2Fadmin%2Fcron-status'],
      ['POST', '/api/regenerate-image'],
      ['POST', '/api/admin/chat'],
      ['GET', '/api/admin/automation-logs'],
    ];
    for (const [method, path] of paths) {
      const res = await fetch(`${base}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path} -> ${res.status}`);
    }
    const page = await fetch(`${base}/admin/missing-images/`);
    assert.match(page.headers.get('content-type') || '', /html/);

    const wrong = await fetch(`${base}/API/admin/trigger-automation`, {
      method: 'POST',
      headers: { 'X-Trigger-Secret': 'nope' },
    });
    assert.equal(wrong.status, 401);
  });
});

test('X-Trigger-Secret still opens protected routes', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  await withServer(async (base) => {
    const res = await fetch(`${base}/API/admin/trigger-automation/`, {
      method: 'POST',
      headers: { 'X-Trigger-Secret': 'trigger-secret' },
    });
    assert.equal(res.status, 200);
  });
});

test('supabase.auth.getUser accepts a session and caches it', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  let calls = 0;
  setAuthClientForTests(fakeAuth(async (token) => {
    calls += 1;
    if (token === 'good-token') {
      return { data: { user: { id: 'user-1', email: 'admin@example.com', role: 'authenticated' } }, error: null };
    }
    if (token === 'service-token') {
      return { data: { user: { id: 'svc', role: 'service_role' } }, error: null };
    }
    return { data: { user: null }, error: { message: 'invalid' } };
  }));

  await withServer(async (base) => {
    const denied = await fetch(`${base}/api/trigger-fetch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer nope' },
    });
    assert.equal(denied.status, 401);

    const service = await fetch(`${base}/api/admin/cron-status`, {
      headers: { Authorization: 'Bearer service-token' },
    });
    assert.equal(service.status, 401);

    const first = await fetch(`${base}/api/trigger-fetch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer good-token' },
    });
    assert.equal(first.status, 200);
    const second = await fetch(`${base}/API/admin/cron-status/`, {
      headers: { Authorization: 'Bearer good-token' },
    });
    assert.equal(second.status, 200);
    assert.equal(calls, 3);

    const page = await fetch(`${base}/Admin/Missing-Images/?access_token=${encodeURIComponent('good-token')}`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /tool/);
    assert.equal(calls, 3);

    const queryOnApi = await fetch(`${base}/api/admin/trigger-automation?access_token=good-token`, {
      method: 'POST',
    });
    assert.equal(queryOnApi.status, 401);
  });
});

test('a thrown getUser call denies the request', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  setAuthClientForTests(fakeAuth(async () => {
    throw new Error('auth down');
  }));
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/admin/cron-status`, {
      headers: { Authorization: 'Bearer good-token' },
    });
    assert.equal(res.status, 401);
  });
});
