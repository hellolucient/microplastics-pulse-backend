const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const {
  adminAuth,
  verifySupabaseSessionJwt,
  resetFailOpenWarningForTests,
} = require('../lib/adminAuth');

const JWT_SECRET = 'test-jwt-secret';
const SUPABASE_URL = 'https://example.supabase.co';

function signJwt(payload, secret = JWT_SECRET, header = { alg: 'HS256', typ: 'JWT' }) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const h = encode(header);
  const p = encode(payload);
  const data = `${h}.${p}`;
  if (header.alg === 'none') return `${data}.`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function userToken(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    sub: 'user-1',
    email: 'admin@example.com',
    role: 'authenticated',
    aud: 'authenticated',
    iss: `${SUPABASE_URL}/auth/v1`,
    exp: now + 3600,
    iat: now,
    ...overrides,
  });
}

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

test.beforeEach(() => {
  delete process.env.TRIGGER_SECRET;
  delete process.env.SUPABASE_JWT_SECRET;
  delete process.env.SUPABASE_URL;
  resetFailOpenWarningForTests();
});

test('fail-open when neither secret is configured', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/admin/trigger-automation`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
});

test('public reads and collect-email stay open when auth is configured', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
  process.env.SUPABASE_URL = SUPABASE_URL;
  await withServer(async (base) => {
    for (const path of [
      '/api/latest-news',
      '/api/latest-news/search',
      '/api/story/abc',
      '/api/rag-documents/public',
      '/api/rag-documents/public/list',
      '/api/rag-documents/public/search?q=plastic',
      '/api/rag-documents/public/doc-1',
      '/api',
    ]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
    }
    const email = await fetch(`${base}/api/collect-email`, { method: 'POST' });
    assert.equal(email.status, 200);
  });
});

test('protected routes reject missing and wrong credentials', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
  process.env.SUPABASE_URL = SUPABASE_URL;
  await withServer(async (base) => {
    const paths = [
      ['POST', '/api/admin/trigger-automation'],
      ['GET', '/api/admin/automation-logs'],
      ['POST', '/api/trigger-fetch'],
      ['POST', '/api/regenerate-image'],
      ['POST', '/api/admin/chat'],
    ];
    for (const [method, path] of paths) {
      const res = await fetch(`${base}${path}`, { method });
      assert.equal(res.status, 401, path);
    }
    const wrong = await fetch(`${base}/api/admin/trigger-automation`, {
      method: 'POST',
      headers: { 'X-Trigger-Secret': 'nope' },
    });
    assert.equal(wrong.status, 401);

    const queryOnApi = await fetch(
      `${base}/api/admin/trigger-automation?access_token=${encodeURIComponent(userToken())}`,
      { method: 'POST' }
    );
    assert.equal(queryOnApi.status, 401);
  });
});

test('X-Trigger-Secret and a Supabase session JWT both allow admin routes', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
  process.env.SUPABASE_URL = SUPABASE_URL;
  const token = userToken();
  await withServer(async (base) => {
    const bySecret = await fetch(`${base}/api/admin/trigger-automation`, {
      method: 'POST',
      headers: { 'X-Trigger-Secret': 'trigger-secret' },
    });
    assert.equal(bySecret.status, 200);

    const byJwt = await fetch(`${base}/api/trigger-fetch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(byJwt.status, 200);

    const page = await fetch(
      `${base}/admin/missing-images?access_token=${encodeURIComponent(token)}`
    );
    assert.equal(page.status, 200);
    assert.match(await page.text(), /tool/);
  });
});

test('missing-images page returns HTML when locked', async () => {
  process.env.TRIGGER_SECRET = 'trigger-secret';
  await withServer(async (base) => {
    const res = await fetch(`${base}/admin/missing-images`);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('content-type') || '', /html/);
  });
});

test('JWT checks reject anon, service role, expired, bad signature, and wrong issuer', () => {
  process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
  process.env.SUPABASE_URL = SUPABASE_URL;
  const now = Math.floor(Date.now() / 1000);

  assert.ok(verifySupabaseSessionJwt(userToken()));
  assert.equal(verifySupabaseSessionJwt(userToken({ role: 'anon' })), null);
  assert.equal(verifySupabaseSessionJwt(userToken({ role: 'service_role' })), null);
  assert.equal(verifySupabaseSessionJwt(userToken({ exp: now - 120 })), null);
  assert.equal(verifySupabaseSessionJwt(userToken({ iss: 'https://other.supabase.co/auth/v1' })), null);
  assert.equal(verifySupabaseSessionJwt(signJwt(JSON.parse(Buffer.from(userToken().split('.')[1], 'base64url').toString()), 'other-secret')), null);
  assert.equal(verifySupabaseSessionJwt(signJwt({
    sub: 'user-1',
    role: 'authenticated',
    aud: 'authenticated',
    iss: `${SUPABASE_URL}/auth/v1`,
    exp: now + 3600,
  }, JWT_SECRET, { alg: 'none', typ: 'JWT' })), null);
});

test('JWT secret alone locks routes even when TRIGGER_SECRET is unset', async () => {
  process.env.SUPABASE_JWT_SECRET = JWT_SECRET;
  process.env.SUPABASE_URL = SUPABASE_URL;
  await withServer(async (base) => {
    const open = await fetch(`${base}/api/admin/automation-logs`);
    assert.equal(open.status, 401);
    const authed = await fetch(`${base}/api/admin/automation-logs`, {
      headers: { Authorization: `Bearer ${userToken()}` },
    });
    assert.equal(authed.status, 200);
  });
});
