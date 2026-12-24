# Veloq OAuth Proxy

Cloudflare Worker that serves sign-in, push notifications and the linked browser for Veloq. It handles OAuth token exchange for intervals.icu, relays intervals.icu webhooks as push notifications, and answers the link routes under `/link/`.

## Why This Exists

intervals.icu OAuth requires a `client_secret` for token exchange. Embedding secrets in mobile apps is insecure (can be extracted). This worker keeps the secret server-side.

## Endpoints

Any other path answers `404`. Outside the `/link/` routes, `OPTIONS` answers `405`.

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Health check: `OK <build>`, the build the deploy named (a bare `OK` when no deploy bound one) |
| `/geocoder` | GET | Geocoder endpoint for builds that use named places: answers `{"endpoint": null}`, so none is used |
| `/oauth/state` | POST | Register OAuth state for CSRF protection (app calls before OAuth flow) |
| `/oauth/callback` | GET | Receives OAuth code, validates state, redirects to app: with a one-time code when the client registered a PKCE challenge, otherwise with the token |
| `/oauth/token` | POST | Redeems the one-time code for the access token |
| `/devices/register` | POST | Registers a device push token |
| `/devices/unregister` | DELETE | Removes a device push token |
| `/webhook/intervals` | POST | Receives intervals.icu webhook events and sends the pushes for them |
| `/link/<room>` | GET | WebSocket room joining a phone and a browser for one link (`src/link/`) |
| `/link/wake/<id>` | PUT, DELETE, POST, OPTIONS | A link's wake record: the phone registers and removes it, the connect page asks for a wake |

## Deploy

Deploy with Wrangler from this directory. `wrangler.toml` declares everything the worker binds: the KV namespaces `OAUTH_STATES` and `DEVICE_TOKENS`, the rate limiters `STATE_LIMIT`, `TOKEN_LIMIT`, `REGISTER_LIMIT`, `UNREGISTER_LIMIT` and `LINK_LIMIT`, the Durable Object classes `ROOMS` and `WAKES` (created by the `v1` migration) and `PUSH_LEDGER` (the webhook's seen events and receipts, created by `v4`), and the cron trigger that reads push receipts. Deploying to the account that owns those namespaces needs only the secrets below.

```bash
cd oauth-proxy
npm install
npx wrangler login
npx wrangler secret put INTERVALS_CLIENT_ID       # OAuth client ID
npx wrangler secret put INTERVALS_CLIENT_SECRET   # OAuth client secret
npx wrangler secret put WEBHOOK_SECRET            # shared secret from the intervals.icu webhook config
npx wrangler secret put EXPO_ACCESS_TOKEN         # Expo access token with push rights only
npm run deploy
```

`npm run deploy` runs `scripts/auth-worker-build.js deploy`, the only deploy path. It hashes the worker's sources, `package-lock.json` and `wrangler.toml`, and deploys with that hash as the plain variable `WORKER_BUILD`. `/health` answers `OK <build>` with it, so the build that is live can be read. Nothing else computes the hash.

**A worker item closes on the deployed build, not on its merge.** `node scripts/auth-worker-build.js check` reads `/health` and passes only when the live build is the tagged tree's build. The release run refuses to send the build to the stores when they differ, and the store drift check goes red. Every worker deploy must keep the app versions already installed working, because a release may ship before its worker is deployed.

A new account needs its own KV namespaces: create them with `npx wrangler kv namespace create OAUTH_STATES` and `npx wrangler kv namespace create DEVICE_TOKENS`, then put the ids they print into `wrangler.toml`.

`wrangler.toml` declares no route, so the custom domain `auth.veloq.fit` is attached to the worker outside the file.

## OAuth Flow

```
1. App generates state and registers it with proxy (CSRF protection):
   POST https://auth.veloq.fit/oauth/state
   Body: { "state": "random64chars..." }

2. App opens browser to:
   https://intervals.icu/oauth/authorize?
     client_id=YOUR_ID&
     redirect_uri=https://auth.veloq.fit/oauth/callback&
     scope=ACTIVITY:READ,WELLNESS:READ,CALENDAR:READ,SETTINGS:READ&
     state=random64chars...

3. User logs in and approves

4. intervals.icu redirects to worker with code and state:
   https://auth.veloq.fit/oauth/callback?code=xxx&state=random64chars...

5. Worker validates state against stored value (rejects if invalid/expired)

6. Worker exchanges code for token (with client_secret)

7. Worker redirects to app:
   veloq://oauth/callback?success=true&access_token=xxx&athlete_id=xxx&athlete_name=xxx

8. App stores token in Keychain
```

## Registration with intervals.icu

To register the OAuth application, provide:

- **App name**: Veloq
- **Redirect URI**: `https://auth.veloq.fit/oauth/callback`
- **Requested scopes**: ACTIVITY:READ, WELLNESS:READ, CALENDAR:READ, SETTINGS:READ

See the [intervals.icu API documentation](https://forum.intervals.icu/t/api-access-registering-your-own-app/781) for registration details.

## Mobile App Configuration

After deploying, update `src/lib/utils/constants.ts`:

```typescript
export const OAUTH = {
  CLIENT_ID: '<your client id>',
  PROXY_URL: 'https://veloq-oauth-proxy.<your-subdomain>.workers.dev',
  // ...
}
```

## Observability

### Reading what a webhook delivery carries

Name one athlete and the worker logs one line per delivery that holds one of
their events: the receive time, the delivery's event count, its top-level key
names, and for each of that athlete's events its type, timestamp, activity id
and the names of the activity's keys. It logs no secret, no other athlete and
no activity value but its id. Observability is off in `wrangler.toml`, so the
line reaches only a live tail and is not kept.

```bash
wrangler secret put WEBHOOK_SHAPE_ATHLETE   # the athlete id, e.g. i12345
wrangler tail --search webhook-shape
wrangler secret delete WEBHOOK_SHAPE_ATHLETE   # when the capture is done
```

Unset, the worker logs nothing about a delivery.

### Faults

The worker reports a fault through one module, `src/faults.ts`, as one JSON
object with a `kind` and a code. It carries no free text, id, token, OAuth
state or response body: an error contributes its `name` and never its message,
and an Expo error code passes only when it is plain letters. A guard
(`scripts/check-auth-worker-unlogged.mjs`) refuses any `console` call in
`src/` outside that module.

| `kind` | Fields |
|--------|--------|
| `push_refused` | `stage` (`ticket` or `receipt`), `path`, Expo's `code`, `platform`, `legacy` |
| `push_failed` | `path`, `status` or `name` |
| `receipt_check_failed` | `status` or `name` |
| `expo_token_missing` | none: a send or receipt read went to Expo with no `EXPO_ACCESS_TOKEN` set |
| `upstream_failed` | `upstream` (`intervals_token` or `kv`), `status` or `name` |
| `webhook_refused` | `code`: `bad_secret` or `misconfigured` |
| `oauth_refused` | `code`: `missing_state`, `unknown_state` or `verifier_mismatch` |
| `worker_error` | `name` |

Observability is off in `wrangler.toml`, so these lines reach only a live tail
and are kept nowhere. With observability on, Workers Logs keeps each line for its
retention period, so turning it on for a while keeps these faults for that period.
To read refusals, tail the worker, or turn logs on for a while and off again:

```bash
wrangler tail --search push_refused
```

A missing or revoked FCM or APNs credential on the Expo project shows up as
`push_refused` with `code` `InvalidCredentials` on every push to that platform.

An accepted push is kept in the `PUSH_LEDGER` object, as a row for its ticket id, for
three hours, and the cron trigger in `wrangler.toml` reads those receipts every
fifteen minutes. A receipt that names an unregistered device prunes the token;
a receipt request that fails leaves the pushes for the next run.

## Testing

Test the health endpoint:
```bash
curl https://auth.veloq.fit/health
# Should return: OK <build>, the build of the deployed sources
```

Test state registration:
```bash
curl -X POST https://auth.veloq.fit/oauth/state \
  -H "Content-Type: application/json" \
  -d '{"state":"test1234567890123456789012345678901234"}'
# Should return: {"success":true}
```

Test OAuth callback (will fail without valid state):
```bash
curl -I "https://auth.veloq.fit/oauth/callback?code=test&state=invalid"
# Should return 200 with a meta refresh to veloq://oauth/callback?success=false&error=invalid_state
```
