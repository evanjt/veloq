/**
 * The OAuth routes: state registration, the callback that parks intervals.icu's
 * code, and the exchange that redeems it for the token.
 */

import type { Env } from './env';
import { errorName, reportFault } from './faults';
import { readCappedText, RATE_LIMIT_WINDOW_SECONDS } from './http';
import { exchangeKey, stateKey } from './keys';
import { limited } from './link/room';
import { oauthRecords } from './oauthRecords';
import { isValidChallenge, isValidVerifier, newOpaqueToken, verifierMatches } from './pkce';

interface IntervalsTokenResponse {
  token_type: string;
  access_token: string;
  scope: string;
  athlete: {
    id: string;
    name: string;
  };
}

const INTERVALS_TOKEN_URL = 'https://intervals.icu/api/oauth/token';
const APP_SCHEME = 'veloq';
/** State parameter TTL in seconds (5 minutes - OAuth code expires in 2 min) */
const STATE_TTL_SECONDS = 300;
// A code is redeemed by the app the moment the deep link arrives, so the
// window it is worth anything in is the redirect itself.
const EXCHANGE_CODE_TTL_SECONDS = 120;

/**
 * The shape of an OAuth state the app mints: 32 to 128 characters of the
 * unreserved set. Every shipped build sends 64 hex characters, which is inside it.
 */
const STATE_PATTERN = /^[A-Za-z0-9._~-]{32,128}$/;

/** Whether `state` is a state a registration may carry. */
export function isValidState(state: unknown): state is string {
  return typeof state === 'string' && STATE_PATTERN.test(state);
}

/**
 * Register a state parameter for CSRF protection
 * App calls this before starting OAuth flow
 */
export async function handleRegisterState(request: Request, env: Env): Promise<Response> {
  try {
    const allowed = await limited(env.STATE_LIMIT, request);
    if (!allowed) {
      return new Response(JSON.stringify({ error: 'Too many requests. Please try again later.' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(RATE_LIMIT_WINDOW_SECONDS),
        },
      });
    }
    const text = await readCappedText(request);
    if (text === null) {
      return new Response(JSON.stringify({ error: 'Invalid request body' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const body = JSON.parse(text) as {
      state?: unknown;
      code_challenge?: unknown;
    };
    const state = body.state;

    if (!isValidState(state)) {
      return new Response(JSON.stringify({ error: 'Invalid state parameter' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // The challenge arrives here, over HTTPS, before the browser opens. That is
    // what makes it a proof: the app is the only party that has ever held the
    // verifier behind it, so the code the redirect carries is redeemable by the
    // app alone. An older build sends no challenge and gets the pre-PKCE
    // redirect, which is the only reason this field is optional.
    const challenge = body.code_challenge;
    const offered = typeof challenge === 'string' && challenge.length > 0;
    if (offered && !isValidChallenge(challenge)) {
      return new Response(JSON.stringify({ error: 'Invalid code challenge' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const stored = offered ? JSON.stringify({ challenge }) : 'valid';

    // A store the write is refused by is the worker's fault, not the request's,
    // so it is reported and answered 503 rather than blaming the body.
    try {
      await oauthRecords(env).put(stateKey(state), stored, STATE_TTL_SECONDS);
    } catch (error) {
      reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(error) });
      return new Response(JSON.stringify({ error: 'Sign-in is temporarily unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

/**
 * Handle OAuth callback from intervals.icu
 * Parks intervals.icu's code for the app to redeem, then redirects to it
 */
export async function handleOAuthCallback(request: Request, url: URL, env: Env): Promise<Response> {
  if (!(await limited(env.CALLBACK_LIMIT, request))) {
    return appRedirect(new URLSearchParams({ success: 'false', error: 'too_many_requests' }), 429, {
      'Retry-After': String(RATE_LIMIT_WINDOW_SECONDS),
    });
  }
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  // Handle error from intervals.icu
  if (error) {
    return redirectToAppWithError(error);
  }

  // Validate code exists
  if (!code) {
    return redirectToAppWithError('missing_code');
  }

  // Validate state parameter (CSRF protection)
  if (!state) {
    reportFault({ kind: 'oauth_refused', code: 'missing_state' });
    return redirectToAppWithError('missing_state');
  }

  // A KV error here is answered in the app like any other failure. Thrown
  // past this handler it reached the outer catch, whose plain 500 leaves the
  // auth browser with no way back to the app.
  let storedState: string | null;
  try {
    // Read and deleted in one call: a state is single use.
    storedState = await oauthRecords(env).take(stateKey(state));
    if (!storedState) storedState = await takeFromKv(env, stateKey(state));
  } catch (error) {
    reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(error) });
    return redirectToAppWithError('server_error');
  }
  if (!storedState) {
    reportFault({ kind: 'oauth_refused', code: 'unknown_state' });
    return redirectToAppWithError('invalid_state');
  }

  const challenge = challengeFromStoredState(storedState);

  // A client that registered a challenge gets the token at redemption, so only
  // intervals.icu's own code waits here, and the worker holds no bearer token.
  if (challenge) {
    try {
      const exchangeCode = newOpaqueToken();
      await oauthRecords(env).put(
        exchangeKey(exchangeCode),
        JSON.stringify({ challenge, code }),
        EXCHANGE_CODE_TTL_SECONDS
      );
      return redirectToAppWithCode(exchangeCode, state);
    } catch (error) {
      reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(error) });
      return redirectToAppWithError('server_error');
    }
  }

  // An older build registered no challenge and cannot redeem a code, so it
  // still gets the token in the URL.
  try {
    const tokenData = await exchangeCodeForToken(code, env);
    if (!tokenData) return redirectToAppWithError('token_exchange_failed');
    return redirectToAppWithLegacyToken(tokenData, state);
  } catch (error) {
    reportFault({ kind: 'upstream_failed', upstream: 'intervals_token', name: errorName(error) });
    return redirectToAppWithError('token_exchange_failed');
  }
}

/**
 * A record an earlier deploy wrote to the key-value namespace, read and
 * deleted. Records live five minutes at most, so this read can go one release
 * after the object is deployed.
 */
async function takeFromKv(env: Env, key: string): Promise<string | null> {
  const value = await env.OAUTH_STATES.get(key);
  if (value) await env.OAUTH_STATES.delete(key);
  return value;
}

/**
 * Post intervals.icu's code with the client credentials. Null when the answer
 * is not ok or lacks the token or athlete id. Only the shape of a bad answer
 * is logged, since it may still carry the access token.
 */
async function exchangeCodeForToken(
  code: string,
  env: Env
): Promise<IntervalsTokenResponse | null> {
  const formData = new URLSearchParams({
    client_id: env.INTERVALS_CLIENT_ID,
    client_secret: env.INTERVALS_CLIENT_SECRET,
    code,
  });

  const tokenResponse = await fetch(INTERVALS_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: formData.toString(),
  });

  if (!tokenResponse.ok) {
    reportFault({
      kind: 'upstream_failed',
      upstream: 'intervals_token',
      status: tokenResponse.status,
    });
    return null;
  }

  const tokenData: IntervalsTokenResponse = await tokenResponse.json();
  if (!tokenData.access_token || !tokenData.athlete?.id) {
    reportFault({
      kind: 'upstream_failed',
      upstream: 'intervals_token',
      status: tokenResponse.status,
    });
    return null;
  }
  return tokenData;
}

/**
 * The challenge the app registered with its state, or null when it registered
 * none. Pre-PKCE builds stored the literal "valid".
 */
function challengeFromStoredState(storedState: string): string | null {
  if (storedState === 'valid') return null;
  try {
    const parsed = JSON.parse(storedState) as { challenge?: unknown };
    return typeof parsed.challenge === 'string' && parsed.challenge.length > 0
      ? parsed.challenge
      : null;
  } catch {
    return null;
  }
}

/**
 * Redeem a one-time code for the token it stands for. The worker exchanges
 * intervals.icu's parked code only once the verifier has matched, so it never
 * holds the token between requests.
 *
 * The code alone is not enough and that is the whole point: whoever presents it
 * has to produce the verifier the challenge was made from, and only the app that
 * started the flow has ever held it. The entry is deleted before the token goes
 * out, so a code works once whatever happens next.
 */
export async function handleTokenExchange(request: Request, env: Env): Promise<Response> {
  if (!(await limited(env.TOKEN_LIMIT, request))) {
    return new Response(JSON.stringify({ error: 'Too many requests' }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(RATE_LIMIT_WINDOW_SECONDS),
      },
    });
  }

  let body: { code?: unknown; code_verifier?: unknown };
  try {
    const text = await readCappedText(request);
    if (text === null) return exchangeRefused('invalid_request');
    body = JSON.parse(text) as typeof body;
  } catch {
    return exchangeRefused('invalid_request');
  }

  const code = body.code;
  if (typeof code !== 'string' || code.length === 0) {
    return exchangeRefused('invalid_request');
  }
  if (!isValidVerifier(body.code_verifier)) {
    return exchangeRefused('invalid_request');
  }

  // Taken, so the code is spent before the answer is known: a wrong verifier
  // must not leave it standing for another attempt.
  const pending =
    (await oauthRecords(env).take(exchangeKey(code))) ?? (await takeFromKv(env, exchangeKey(code)));
  if (!pending) {
    return exchangeRefused('invalid_grant');
  }

  let parsed: { challenge?: unknown; code?: unknown };
  try {
    parsed = JSON.parse(pending) as typeof parsed;
  } catch {
    return exchangeRefused('invalid_grant');
  }

  if (!(await verifierMatches(body.code_verifier, parsed.challenge))) {
    reportFault({ kind: 'oauth_refused', code: 'verifier_mismatch' });
    return exchangeRefused('invalid_grant');
  }

  // An entry parked before the token moved to redemption has no code.
  if (typeof parsed.code !== 'string' || parsed.code.length === 0) {
    return exchangeRefused('invalid_grant');
  }

  let token: IntervalsTokenResponse | null;
  try {
    token = await exchangeCodeForToken(parsed.code, env);
  } catch (error) {
    reportFault({ kind: 'upstream_failed', upstream: 'intervals_token', name: errorName(error) });
    token = null;
  }
  if (!token) {
    return new Response(JSON.stringify({ error: 'token_exchange_failed' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    });
  }

  return new Response(
    JSON.stringify({
      success: true,
      access_token: token.access_token,
      token_type: token.token_type,
      scope: token.scope,
      athlete_id: token.athlete.id,
      athlete_name: token.athlete.name,
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        // A bearer token is never worth holding anywhere on the way back.
        'Cache-Control': 'no-store',
      },
    }
  );
}

/**
 * One wording for every refusal. Saying which part was wrong tells a caller
 * working through stolen codes whether the code or the verifier was the miss.
 */
function exchangeRefused(error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/**
 * Hand the browser back to the app.
 *
 * A 302 to a custom scheme does not open the app, so this is an HTML page that
 * navigates to it instead. All three redirects go through here, so there is one
 * copy of that page rather than three.
 */
function appRedirect(
  params: URLSearchParams,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  const redirectUrl = `${APP_SCHEME}://oauth/callback?${params.toString()}`;
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Redirecting to Veloq...</title>
  <meta http-equiv="refresh" content="0;url=${redirectUrl}">
</head>
<body>
  <p>Redirecting to Veloq...</p>
  <p>If you are not redirected automatically, <a href="${redirectUrl}">tap here</a>.</p>
  <script>window.location.href = "${redirectUrl}";</script>
</body>
</html>`;

  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers },
  });
}

/**
 * Redirect to the app with the one-time code.
 *
 * Nothing here is worth intercepting. Android's `singleTask` launch mode hands
 * this URL to any installed app that registers the `veloq` scheme, and before
 * the code existed that meant handing over the bearer token on every sign-in.
 */
function redirectToAppWithCode(code: string, state: string): Response {
  return appRedirect(new URLSearchParams({ success: 'true', code: code, state: state }));
}

/**
 * The pre-PKCE redirect, for a build that registered no challenge and so has
 * nothing to redeem a code with. It puts the token in the URL, which is the
 * defect itself, and it is reachable only for those builds. Delete it once no
 * supported version still asks for it.
 */
function redirectToAppWithLegacyToken(token: IntervalsTokenResponse, state: string): Response {
  const params = new URLSearchParams({
    success: 'true',
    access_token: token.access_token,
    token_type: token.token_type,
    scope: token.scope,
    athlete_id: token.athlete.id,
    athlete_name: token.athlete.name,
    state: state,
  });

  return appRedirect(params);
}

/** Redirect to the app with the reason the flow did not complete. */
function redirectToAppWithError(error: string): Response {
  const params = new URLSearchParams({
    success: 'false',
    error: error,
  });

  return appRedirect(params);
}
