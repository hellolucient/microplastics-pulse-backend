# mpw-daily-trigger

Cloudflare Worker that POSTs the Railway automation endpoint at **02:05 UTC**, five minutes after the backend's own node-cron run at 02:00 UTC (`0 2 * * *`).

The backend run takes 4–6 minutes and the HTTP connection often drops before it finishes. That drop is not a failure. HTTP 200, HTTP 207, and a JSON `status` of `SKIPPED` are all fine. `SKIPPED` means the 45-minute run lock already saw an `automation_logs` row with status `RUNNING`, so the backend (or an earlier trigger) already started the job. The worker does not retry.

There is no public route. `workers_dev` is false, so `wrangler deploy` does not publish a workers.dev URL. The fetch handler still exists for `wrangler dev`: a manual POST must send the same `X-Trigger-Secret` header. If `TRIGGER_SECRET` is unset, that manual call is rejected. The cron still POSTs, and it sends the header only when the secret is set.

## Deploy

From this directory:

```bash
npx wrangler deploy
npx wrangler secret put TRIGGER_SECRET
```

Use the same `TRIGGER_SECRET` value as on Railway. The account id is already in `wrangler.toml` (`4d9924ff72b543740cfc6f212d7d3fde`).

Confirm the cron after deploy:

```bash
npx wrangler triggers list
```

You should see `5 2 * * *` (02:05 UTC).

## Manual trigger

```bash
npx wrangler dev
```

Then:

```bash
curl -X POST http://127.0.0.1:8787/ \
  -H "X-Trigger-Secret: $TRIGGER_SECRET"
```

The response is `202` as soon as the POST is handed off (`ctx.waitUntil`). A later socket drop in the worker logs is not a failure, and the worker does not retry it.

To expose that handler on a workers.dev hostname, set `workers_dev = true` in `wrangler.toml` and deploy again. The handler still requires `X-Trigger-Secret`.
