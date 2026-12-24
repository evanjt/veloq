#!/usr/bin/env node
// The daily read of the sign-in and webhook server's counts at Cloudflare, judged by
// scripts/lib/edgeUsage.mjs. It runs beside the daily sweep, not inside it: the sweep tests a tree
// and has to pass on a machine with no secrets, and this reads an account.
//
// Environment:
//   CLOUDFLARE_ANALYTICS_TOKEN  an API token that can read analytics only. Unset, the run prints
//                               `not checked` and exits 0, so a machine without it never fails.
//   CLOUDFLARE_ACCOUNT_ID       the account the Workers, KV and Durable Object datasets belong to.
//   CLOUDFLARE_ZONE_ID          the zone the sign-in routes are served on.
//   VELOQ_WEBHOOK_ON_ZONE       1 once the webhook is posted to the zone's address again. Until
//                               then the zone does not see it, and the webhook rule is not judged.
//
// Exit status: 0 when the day passes or a rule was not checked, 1 when a rule fails or the read
// itself failed (a rejected token is a failure of the check, not a skip).
//
// Usage: node scripts/check-edge-usage.mjs

import edgeUsage from './lib/edgeUsage.js';

const { DAILY_LIMITS, EDGE_USAGE_QUERY, judgeDay, numbersFromGraphQL, usageWindow } = edgeUsage;

const ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';

const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN;
if (!token) {
  console.log('check-edge-usage: not checked, CLOUDFLARE_ANALYTICS_TOKEN is not set');
  process.exit(0);
}
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const zone = process.env.CLOUDFLARE_ZONE_ID;
if (!account || !zone) {
  console.log(
    'check-edge-usage: not checked, CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ZONE_ID must be set'
  );
  process.exit(0);
}

let body;
try {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query: EDGE_USAGE_QUERY,
      variables: { account, zone, ...usageWindow() },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  body = await response.json().catch(() => ({}));
  if (!response.ok || (body.errors ?? []).length > 0) {
    const messages = (body.errors ?? []).map((error) => error.message).join('; ');
    console.error(
      `check-edge-usage: the analytics could not be read (HTTP ${response.status}${messages ? `: ${messages}` : ''})`
    );
    process.exit(1);
  }
} catch (error) {
  console.error(
    `check-edge-usage: the analytics could not be read: ${error instanceof Error ? error.message : error}`
  );
  process.exit(1);
}

const numbers = numbersFromGraphQL(body.data, {
  webhookOnZone: process.env.VELOQ_WEBHOOK_ON_ZONE === '1',
});
const { failures, notChecked } = judgeDay(numbers);

console.log('check-edge-usage: the last 24 hours');
for (const [key, { label, limit }] of Object.entries(DAILY_LIMITS)) {
  const value = numbers.counts[key];
  console.log(`  ${label}: ${value ?? 'not read'} of ${limit}`);
}
for (const line of notChecked) console.log(`  not checked: ${line}`);

if (failures.length > 0) {
  console.error(`check-edge-usage: ${failures.length} rule(s) failed:`);
  for (const line of failures) console.error(`  ${line}`);
  process.exit(1);
}
console.log('check-edge-usage: every judged rule passed');
