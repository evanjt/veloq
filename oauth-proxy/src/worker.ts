/**
 * Veloq API Worker - Cloudflare Worker
 *
 * Handles:
 *   1. OAuth token exchange for intervals.icu (existing)
 *   2. Webhook relay: receives intervals.icu webhooks, sends a data push to
 *      every device and, on iOS and a legacy Android token, a visible push
 *      beside it
 *   3. Device token management: register/unregister push tokens
 *   4. A scheduled check of the receipts for the pushes Expo accepted
 *   5. The link routes under `/link/`: a WebSocket room per pair and a wake
 *      record per link, in `link/`
 *
 * See README.md for deployment instructions.
 *
 * Environment:
 * - INTERVALS_CLIENT_ID: OAuth client ID
 * - INTERVALS_CLIENT_SECRET: OAuth client secret
 * - OAUTH_RECORDS: Durable Object holding CSRF state and exchange codes
 * - PUSH_LEDGER: Durable Object holding the webhook's seen events and the pushes
 *   awaiting a receipt
 * - OAUTH_STATES: KV namespace holding the sign-in records a build before the object left in it
 * - DEVICE_TOKENS: KV namespace for push token storage
 * - WEBHOOK_SECRET: Shared secret from intervals.icu webhook config
 * - STATE_LIMIT, CALLBACK_LIMIT, TOKEN_LIMIT, REGISTER_LIMIT, UNREGISTER_LIMIT: the per-address
 *   limit of each route that is rate limited
 * - ROOMS, WAKES, LINK_LIMIT: the link routes' rooms, wake records and
 *   per-address limit
 */

import { handleDeviceRegister, handleDeviceUnregister } from './devices';
import type { Env } from './env';
import { errorName, reportFault } from './faults';
import { handleLink, LINK_PREFIX } from './link/worker';
import { handleOAuthCallback, handleRegisterState, handleTokenExchange } from './oauth';
import { checkPushReceipts } from './receipts';
import { handleIntervalsWebhook } from './webhook';

export { LinkRoom, LinkWake } from './link/worker';
export { LegacyBudget } from './legacyBudget';
export { OAuthRecords } from './oauthRecords';
export { PushLedger } from './pushLedger';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // The link routes answer their own preflight, for the connect page's
    // origin only, and keep no records, so they go first and outside the
    // logging catch below.
    if (path.startsWith(LINK_PREFIX)) {
      return handleLink(request, env);
    }

    // CORS is not needed - mobile app uses deep links, not browser requests
    // Return 405 for OPTIONS requests since we don't support CORS
    if (request.method === 'OPTIONS') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    try {
      // Health check: names the build the deploy bound, so a check can tell
      // which source is live
      if (path === '/health') {
        return new Response(env.WORKER_BUILD ? `OK ${env.WORKER_BUILD}` : 'OK', { status: 200 });
      }

      // Builds that named routes and sections from their places ask here for
      // the geocoder to use. The answer is a stop, so they send nothing.
      if (path === '/geocoder' && request.method === 'GET') {
        return new Response(JSON.stringify({ endpoint: null }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }

      // Register OAuth state (app calls this before starting OAuth flow)
      if (path === '/oauth/state' && request.method === 'POST') {
        return await handleRegisterState(request, env);
      }

      // OAuth callback
      if (path === '/oauth/callback' && request.method === 'GET') {
        return await handleOAuthCallback(request, url, env);
      }

      // Redeem the one-time code the callback redirected with
      if (path === '/oauth/token' && request.method === 'POST') {
        return await handleTokenExchange(request, env);
      }

      // --- Push notification endpoints (additive, backwards-compatible) ---

      // Register device push token
      if (path === '/devices/register' && request.method === 'POST') {
        return await handleDeviceRegister(request, env);
      }

      // Unregister device push token
      if (path === '/devices/unregister' && request.method === 'DELETE') {
        return await handleDeviceUnregister(request, env);
      }

      // Webhook receiver for intervals.icu events
      if (path === '/webhook/intervals' && request.method === 'POST') {
        return await handleIntervalsWebhook(request, env);
      }

      return new Response('Not Found', { status: 404 });
    } catch (error) {
      reportFault({ kind: 'worker_error', name: errorName(error) });
      return new Response('Internal Server Error', { status: 500 });
    }
  },

  /** The cron trigger in `wrangler.toml`: read the receipts of recent pushes. */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    await checkPushReceipts(env);
  },
};
