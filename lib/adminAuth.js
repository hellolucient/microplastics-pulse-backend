const crypto = require('crypto');

/**
 * Admin / write-route lock.
 *
 * A request is allowed when either:
 *   - header X-Trigger-Secret matches env TRIGGER_SECRET (constant-time), or
 *   - Authorization: Bearer is a valid Supabase session JWT for an
 *     authenticated user (the same check the frontend admin login uses:
 *     any signed-in Supabase user). GET /admin/missing-images may also
 *     carry that JWT in ?access_token= because a browser navigation and
 *     the admin iframe cannot set an Authorization header.
 *
 * TODO: fail-open until at least one of TRIGGER_SECRET or SUPABASE_JWT_SECRET
 * is set, so a deploy does not lock production before those env vars exist.
 */

const PROTECTED_EXACT = new Set([
  '/api/add-news',
  '/api/search-queries',
  '/api/trigger-fetch',
  '/api/batch-update-stories',
  '/api/find-missing-summaries',
  '/api/batch-generate-summaries',
  '/api/find-missing-images',
  '/api/generate-next-missing-image',
  '/api/regenerate-image',
  '/api/batch-generate-images',
  '/admin/missing-images',
]);

let failOpenWarned = false;

function resetFailOpenWarningForTests() {
  failOpenWarned = false;
}

function configuredValue(name) {
  const value = process.env[name];
  if (typeof value !== 'string') return null;
  if (value.length === 0) return null;
  return value;
}

function authIsConfigured() {
  return Boolean(configuredValue('TRIGGER_SECRET') || configuredValue('SUPABASE_JWT_SECRET'));
}

function isProtectedPath(pathname) {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) return true;
  return PROTECTED_EXACT.has(pathname);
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

function audienceIncludesAuthenticated(aud) {
  if (aud === 'authenticated') return true;
  return Array.isArray(aud) && aud.includes('authenticated');
}

function verifySupabaseSessionJwt(token) {
  const secret = configuredValue('SUPABASE_JWT_SECRET');
  if (!secret || typeof token !== 'string' || token.length === 0) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;

  let header;
  try {
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!header || header.alg !== 'HS256') return null;

  const expected = crypto.createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest();
  let actual;
  try {
    actual = Buffer.from(signaturePart, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp + 60 < now) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) return null;
  if (payload.role !== 'authenticated') return null;
  if (!audienceIncludesAuthenticated(payload.aud)) return null;
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;
  if (typeof payload.iss !== 'string' || payload.iss.length === 0) return null;

  const supabaseUrl = configuredValue('SUPABASE_URL');
  if (supabaseUrl) {
    const expectedIss = `${supabaseUrl.replace(/\/$/, '')}/auth/v1`;
    if (payload.iss !== expectedIss) return null;
  }

  return payload;
}

function bearerToken(req) {
  const header = headerValue(req, 'Authorization');
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

/**
 * Browser navigations (and the admin iframe) cannot send Authorization.
 * Accept the session JWT on this one GET only.
 */
function pageAccessToken(req) {
  if (!req || req.method !== 'GET' || req.path !== '/admin/missing-images') return null;
  const raw = req.query && req.query.access_token;
  if (typeof raw !== 'string' || raw.length === 0) return null;
  return raw;
}

function sessionFromRequest(req) {
  const token = bearerToken(req) || pageAccessToken(req);
  if (!token) return null;
  return verifySupabaseSessionJwt(token);
}

function warnFailOpen() {
  if (failOpenWarned) return;
  failOpenWarned = true;
  console.error(
    '[AUTH][TODO] FAIL-OPEN: TRIGGER_SECRET is unset AND SUPABASE_JWT_SECRET is unset. ' +
      'Admin and write endpoints are accepting unauthenticated requests. ' +
      'Set at least one of those env vars on Railway to lock them down.'
  );
}

function deny(req, res) {
  console.warn(`[AUTH] Denied ${req.method} ${req.path}`);
  if (req.method === 'GET' && req.path === '/admin/missing-images') {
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

function adminAuth(req, res, next) {
  if (req.method === 'OPTIONS') return next();
  if (!isProtectedPath(req.path)) return next();

  if (!authIsConfigured()) {
    warnFailOpen();
    return next();
  }

  if (triggerSecretMatches(req)) return next();

  const session = sessionFromRequest(req);
  if (session) {
    req.adminUser = { sub: session.sub, email: session.email || null };
    return next();
  }

  return deny(req, res);
}

module.exports = {
  adminAuth,
  isProtectedPath,
  authIsConfigured,
  verifySupabaseSessionJwt,
  timingSafeEqualString,
  resetFailOpenWarningForTests,
  PROTECTED_EXACT,
};
