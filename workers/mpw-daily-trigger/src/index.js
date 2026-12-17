// Daily backup trigger for the Railway automation run.
// Fires at 02:05 UTC, five minutes after the backend's own node-cron at 02:00 UTC.
// The backend keeps a 45-minute lock on automation_logs rows with status RUNNING,
// so a second start comes back SKIPPED. That is a fine outcome.

const TRIGGER_URL =
  'https://microplastics-pulse-backend-production.up.railway.app/api/admin/trigger-automation';

export function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const left = enc.encode(String(a));
  const right = enc.encode(String(b));
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i++) {
    diff |= (left[i] || 0) ^ (right[i] || 0);
  }
  return diff === 0;
}

export function manualTriggerAuthorized(request, env) {
  const secret = env && env.TRIGGER_SECRET;
  if (!secret) return false;
  const provided = request.headers.get('X-Trigger-Secret') || '';
  return timingSafeEqual(provided, secret);
}

/**
 * POST the automation trigger.
 * 200, 207, and a SKIPPED body status are success.
 * A dropped connection is also success: the run takes 4-6 minutes and the
 * socket often closes before Railway finishes. Nothing is retried.
 */
export async function postDailyTrigger(env, fetchImpl = fetch) {
  const headers = { 'Content-Type': 'application/json' };
  if (env && env.TRIGGER_SECRET) {
    headers['X-Trigger-Secret'] = env.TRIGGER_SECRET;
  }

  let response;
  try {
    response = await fetchImpl(TRIGGER_URL, {
      method: 'POST',
      headers,
      body: '{}',
    });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    console.log(
      `[mpw-daily-trigger] connection ended before a response; not a failure and no retry. ${message}`
    );
    return { ok: true, reason: 'connection_dropped' };
  }

  let text = '';
  try {
    text = await response.text();
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    if (response.status === 200 || response.status === 207) {
      console.log(
        `[mpw-daily-trigger] outcome ok http=${response.status} (body read failed: ${message})`
      );
      return { ok: true, reason: 'body_dropped', httpStatus: response.status };
    }
    // Headers arrived, then the socket died. The run may still be going.
    // Do not retry. A definitive 4xx/5xx is logged as unexpected; anything else
    // (or a missing status) is the long-run disconnect case.
    if (response.status >= 400) {
      console.log(
        `[mpw-daily-trigger] unexpected outcome http=${response.status} (body read failed: ${message}). No retry.`
      );
      return { ok: false, reason: 'body_dropped', httpStatus: response.status };
    }
    console.log(
      `[mpw-daily-trigger] connection ended while reading the response http=${response.status}; not a failure and no retry. ${message}`
    );
    return { ok: true, reason: 'connection_dropped', httpStatus: response.status };
  }

  let bodyStatus = null;
  try {
    const parsed = text ? JSON.parse(text) : null;
    if (parsed && typeof parsed.status === 'string') bodyStatus = parsed.status;
  } catch {
    bodyStatus = null;
  }

  const httpOk = response.status === 200 || response.status === 207;
  const skipped = bodyStatus === 'SKIPPED';
  if (httpOk || skipped) {
    console.log(
      `[mpw-daily-trigger] outcome ok http=${response.status} status=${bodyStatus || 'n/a'}`
    );
    return { ok: true, httpStatus: response.status, bodyStatus };
  }

  console.log(
    `[mpw-daily-trigger] unexpected outcome http=${response.status} status=${bodyStatus || 'n/a'} body=${text.slice(0, 500)}. No retry.`
  );
  return { ok: false, httpStatus: response.status, bodyStatus };
}

async function runTrigger(env) {
  try {
    return await postDailyTrigger(env);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    console.log(`[mpw-daily-trigger] trigger ended with an error; no retry. ${message}`);
    return { ok: true, reason: 'connection_dropped' };
  }
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runTrigger(env));
  },

  async fetch(request, env, ctx) {
    if (!manualTriggerAuthorized(request, env)) {
      return new Response('Unauthorized', { status: 401 });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }
    ctx.waitUntil(runTrigger(env));
    return new Response(
      JSON.stringify({
        accepted: true,
        note: 'Trigger started. A dropped connection during the 4-6 minute run is not a failure. No retry.',
      }),
      { status: 202, headers: { 'Content-Type': 'application/json' } }
    );
  },
};
