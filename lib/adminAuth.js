const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

/**
 * Admin / write-route lock.
 *
 * Everything is protected except an explicit public allowlist (news feed,
 * story, whitepaper email signup, public research library, and GET /api).
 * Paths are normalised before that check: percent-decode, lowercase,
 * collapse duplicate slashes, drop "." segments, and strip trailing slashes.
 * Express 5 matches routes case-insensitively and treats a trailing slash
 * as optional, so the raw req.path is not a safe allow/deny key.
 *
 * A protected request is allowed when either:
 *   - header X-Trigger-Secret matches env TRIGGER_SECRET (constant-time), or
 *   - Authorization: Bearer is a Supabase session that supabase.auth.getUser
 *     accepts, using the SUPABASE_URL and SUPABASE_SERVICE_KEY already on
 *     the server. GET /admin/missing-images may also carry that token in
 *     ?access_token= because a browser navigation cannot set a header.
 *
 * TODO: fail-open while TRIGGER_SECRET is unset, so a deploy does not lock
 * production before that one new env var exists. SUPABASE_JWT_SECRET is not
 * used.
 */

const SESSION_CACHE_MS = 60 * 1000;
const SESSION_CACHE_MAX = 200;

const sessionCache = new Map();
let authClientOverride;
let cachedClient = null;
let cachedClientKey = '';
let failOpenWarned = false;

function resetFailOpenWarningForTests() {
  failOpenWarned = false;
  sessionCache.clear();
  authClientOverride = undefined;
  cachedClient = null;
  cachedClientKey = '';
}

function configuredValue(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || value.length === 0) return null;
  return value;
}

function authIsConfigured() {
  return Boolean(configuredValue('TRIGGER_SECRET'));
}

function decodePath(value) {
  let path = value;
  for (let i = 0; i < 2; i++) {
    if (!path.includes('%')) break;
    try {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    } catch {
      break;
    }
  }
  return path;
}

/**
 * Canonical path used for the public allowlist.
 * ".." is left in place so it cannot be collapsed into a public route.
 */
function normalizePath(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return '/';
  let path = raw.split('?')[0].split('#')[0];
  path = decodePath(path).replace(/\\/g, '/').toLowerCase();
  const segments = path.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.some((segment) => segment === '..')) return '/.';
  return `/${segments.join('/')}`;
}

function requestPath(req) {
  const raw = (req && (req.originalUrl || req.url || req.path)) || '/';
  return normalizePath(raw);
}

function isPublicPath(pathname) {
  const path = normalizePath(pathname);
  if (path === '/api') return true;
  if (path === '/api/latest-news' || path === '/api/latest-news/search') return true;
  if (path === '/api/collect-email') return true;
  if (path === '/api/rag-documents/public' || path.startsWith('/api/rag-documents/public/')) return true;
  if (path.startsWith('/api/story/')) return true;
  return false;
}

function isProtectedPath(pathname) {
  return !isPublicPath(pathname);
}

function timingSafeEqualString(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) {
    crypto.timingSafeEqual(left, left);
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function headerValue(req, name) {
  if (req && typeof req.get === 'function') {
    const fromGetter = req.get(name);
    if (typeof fromGetter === 'string') return fromGetter;
  }
  const headers = req && req.headers;
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === target) {
      const value = headers[key];
      return Array.isArray(value) ? String(value[0] || '') : String(value || '');
    }
  }
  return '';
}

function triggerSecretMatches(req) {
  const expected = configuredValue('TRIGGER_SECRET');
  if (!expected) return false;
  const provided = headerValue(req, 'X-Trigger-Secret');
  if (!provided) return false;
  return timingSafeEqualString(provided, expected);
}

function getAuthClient() {
  if (authClientOverride !== undefined) return authClientOverride;
  const url = configuredValue('SUPABASE_URL');
  const key = configuredValue('SUPABASE_SERVICE_KEY') || configuredValue('SUPABASE_ANON_KEY');
  if (!url || !key) return null;
  const fingerprint = `${url}\n${key}`;
  if (!cachedClient || cachedClientKey !== fingerprint) {
    cachedClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    cachedClientKey = fingerprint;
  }
  return cachedClient;
}

function setAuthClientForTests(client) {
  authClientOverride = client;
  sessionCache.clear();
}

function cacheGet(token) {
  const hit = sessionCache.get(token);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    sessionCache.delete(token);
    return undefined;
  }
  sessionCache.delete(token);
  sessionCache.set(token, hit);
  return hit.user;
}

function cacheSet(token, user) {
  if (sessionCache.has(token)) sessionCache.delete(token);
  sessionCache.set(token, { user, expiresAt: Date.now() + SESSION_CACHE_MS });
  while (sessionCache.size > SESSION_CACHE_MAX) {
    const oldest = sessionCache.keys().next().value;
    sessionCache.delete(oldest);
  }
}

function acceptedSessionUser(user) {
  if (!user || typeof user !== 'object') return null;
  if (typeof user.id !== 'string' || user.id.length === 0) return null;
  if (user.role === 'anon' || user.role === 'service_role') return null;
  return { sub: user.id, email: user.email || null };
}

async function verifySupabaseSession(token) {
  if (typeof token !== 'string' || token.length === 0) return null;
  const cached = cacheGet(token);
  if (cached !== undefined) return cached;

  const client = getAuthClient();
  if (!client || !client.auth || typeof client.auth.getUser !== 'function') return null;

  let result;
  try {
    result = await client.auth.getUser(token);
  } catch (error) {
    console.warn(`[AUTH] Supabase session check failed: ${error && error.message ? error.message : error}`);
    return null;
  }
  const user = acceptedSessionUser(result && result.data && result.data.user);
  if (!user) return null;
  cacheSet(token, user);
  return user;
}

function bearerToken(req) {
  const header = headerValue(req, 'Authorization');
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

/**
 * Browser navigations (and the admin iframe) cannot send Authorization.
 * Accept the session token on this one GET only, after path normalisation.
 */
function pageAccessToken(req) {
  if (!req || req.method !== 'GET' || requestPath(req) !== '/admin/missing-images') return null;
  const raw = req.query && req.query.access_token;
  if (typeof raw !== 'string' || raw.length === 0) return null;
  return raw;
}

async function sessionFromRequest(req) {
  const token = bearerToken(req) || pageAccessToken(req);
  if (!token) return null;
  return verifySupabaseSession(token);
}

function warnFailOpen() {
  if (failOpenWarned) return;
  failOpenWarned = true;
  console.error(
    '[AUTH][TODO] FAIL-OPEN: TRIGGER_SECRET is unset. ' +
      'Admin and write endpoints are accepting unauthenticated requests. ' +
      'Set TRIGGER_SECRET on Railway to lock them down. ' +
      'Admin session tokens are checked with the existing SUPABASE_URL and SUPABASE_SERVICE_KEY.'
  );
}

function deny(req, res) {
  const path = requestPath(req);
  console.warn(`[AUTH] Denied ${req.method} ${path}`);
  if (req.method === 'GET' && path === '/admin/missing-images') {
    res
      .status(401)
      .type('html')
      .send(
        '<!DOCTYPE html><html><body><p>Sign in through the admin page to use this tool.</p></body></html>'
      );
    return;
  }
  res.status(401).json({ error: 'Unauthorized' });
}

async function adminAuth(req, res, next) {
  try {
    if (req.method === 'OPTIONS') return next();
    if (isPublicPath(requestPath(req))) return next();

    if (!authIsConfigured()) {
      warnFailOpen();
      return next();
    }

    if (triggerSecretMatches(req)) return next();

    const session = await sessionFromRequest(req);
    if (session) {
      req.adminUser = session;
      return next();
    }

    return deny(req, res);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  adminAuth,
  normalizePath,
  isPublicPath,
  isProtectedPath,
  authIsConfigured,
  verifySupabaseSession,
  timingSafeEqualString,
  resetFailOpenWarningForTests,
  setAuthClientForTests,
};
