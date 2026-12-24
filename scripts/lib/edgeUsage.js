// The daily read of what Cloudflare already counts for the sign-in and webhook server, and the
// decision over that read. Nothing is stored: every figure is a count Cloudflare keeps for the
// account, read over the last 24 hours. No address, path id or body is read or kept.
//
// The account is on the free plan, so the daily allowances are that plan's. A limit that
// passes half its allowance fails the day, so a run of junk requests shows before the allowance
// is spent and sign-in stops for everyone.

/** The daily allowances of the free plan, and what each count is called in a message. */
const DAILY_LIMITS = Object.freeze({
  requests: { label: 'Workers requests', limit: 100000 },
  kvWrites: { label: 'KV writes', limit: 1000 },
  kvDeletes: { label: 'KV deletes', limit: 1000 },
  doRequests: { label: 'Durable Object requests', limit: 100000 },
  doRowsRead: { label: 'Durable Object rows read', limit: 5000000 },
  doRowsWritten: { label: 'Durable Object rows written', limit: 100000 },
});

/** A limit fails the day once its count passes this share of the allowance. */
const LIMIT_SHARE_PERCENT = 50;

/** The sign-in error share is judged only from this many requests, so one mistyped sign-in does not fail the day. */
const SIGN_IN_MINIMUM = 20;

/** The share of 4xx and 5xx answers on a sign-in route that fails the day, in percent. */
const SIGN_IN_ERROR_PERCENT = 25;

/** The request path the zone's sign-in routes are matched by. */
const SIGN_IN_PATH_LIKE = '/oauth/%';

/** The path the intervals.icu webhook is posted to. */
const WEBHOOK_PATH = '/webhook/intervals';

/** Formats a count with thousands separators, as the messages print it. */
function count(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The status counts of a zone route, as the messages print them: `403 × 300, 500 × 2`. */
function statusLine(byStatus) {
  return Object.entries(byStatus)
    .map(([status, n]) => `${status} × ${count(n)}`)
    .join(', ');
}

/** The sum of a status map's counts. */
function total(byStatus) {
  return Object.values(byStatus).reduce((sum, n) => sum + n, 0);
}

/**
 * Judges one day's read. `numbers` is:
 *
 *   counts    each key of DAILY_LIMITS mapped to its 24 hour count, or null when not read
 *   webhook   `{ byStatus }` for the webhook path on the zone, or null when the zone does not see it
 *   signIn    `{ byStatus }` for the sign-in routes on the zone, or null when not read
 *
 * `byStatus` maps an HTTP status code to the number of requests that answered with it.
 *
 * Returns `{ failures, notChecked }`, each a list of plain lines. A day passes when `failures` is
 * empty; a rule with nothing to judge is named in `notChecked` and never fails the day.
 */
function judgeDay(numbers, limits = DAILY_LIMITS) {
  const failures = [];
  const notChecked = [];

  for (const [key, { label, limit }] of Object.entries(limits)) {
    const value = numbers.counts?.[key];
    if (value == null) {
      notChecked.push(`${label}: not read`);
    } else if (value * 100 > limit * LIMIT_SHARE_PERCENT) {
      const percent = Math.round((value / limit) * 100);
      failures.push(
        `${label} ${count(value)} of ${count(limit)} (${percent}%), past ${LIMIT_SHARE_PERCENT}% of the daily limit`
      );
    }
  }

  if (numbers.webhook == null) {
    notChecked.push(`webhook (${WEBHOOK_PATH}): not read on the zone, so it is not judged`);
  } else {
    const ok = numbers.webhook.byStatus[200] ?? 0;
    if (ok === 0) {
      const seen = total(numbers.webhook.byStatus);
      const answered =
        seen === 0 ? 'none answered' : `answered ${statusLine(numbers.webhook.byStatus)}`;
      failures.push(
        `the intervals.icu webhook (${WEBHOOK_PATH}) had no 200 in 24 hours, ${count(seen)} posts: ${answered}`
      );
    }
  }

  if (numbers.signIn == null) {
    notChecked.push(`sign-in routes (/oauth/*): not read`);
  } else {
    const seen = total(numbers.signIn.byStatus);
    const errors = Object.entries(numbers.signIn.byStatus)
      .filter(([status]) => Number(status) >= 400)
      .reduce((sum, [, n]) => sum + n, 0);
    if (seen < SIGN_IN_MINIMUM) {
      notChecked.push(
        `sign-in routes (/oauth/*): ${count(seen)} requests, below the ${SIGN_IN_MINIMUM} needed to judge the error share`
      );
    } else if (errors * 100 > seen * SIGN_IN_ERROR_PERCENT) {
      const percent = Math.round((errors / seen) * 100);
      failures.push(
        `sign-in routes (/oauth/*): ${count(errors)} of ${count(seen)} (${percent}%) answered 4xx or 5xx, past ${SIGN_IN_ERROR_PERCENT}%: ${statusLine(numbers.signIn.byStatus)}`
      );
    }
  }

  return { failures, notChecked };
}

/** The GraphQL query the runner posts. Each alias is one dataset, read over `$since` to `$until`. */
const EDGE_USAGE_QUERY = `
query EdgeUsage($account: String!, $zone: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      workers: workersInvocationsAdaptive(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until }
      ) {
        sum { requests }
      }
      kv: kvOperationsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until }
      ) {
        dimensions { actionType }
        sum { requests }
      }
      durable: durableObjectsInvocationsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until }
      ) {
        sum { requests }
      }
      durableRows: durableObjectsPeriodicGroups(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until }
      ) {
        sum { rowsRead rowsWritten }
      }
    }
    zones(filter: { zoneTag: $zone }) {
      webhook: httpRequestsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until, clientRequestPath: "${WEBHOOK_PATH}" }
      ) {
        count
        dimensions { edgeResponseStatus }
      }
      signIn: httpRequestsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until, clientRequestPath_like: "${SIGN_IN_PATH_LIKE}" }
      ) {
        count
        dimensions { edgeResponseStatus }
      }
    }
  }
}
`;

/** The window the read covers: the 24 hours before `now`. */
function usageWindow(now = new Date()) {
  const until = new Date(now.getTime());
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return { since: since.toISOString(), until: until.toISOString() };
}

/** The sum of `pick` over the rows of a dataset, or null when the response left the dataset out. */
function sumOf(rows, pick) {
  if (!Array.isArray(rows)) return null;
  return rows.reduce((sum, row) => sum + pick(row), 0);
}

/** The status map of a zone dataset's rows, or null when the response left the dataset out. */
function statusMap(rows) {
  if (!Array.isArray(rows)) return null;
  const byStatus = {};
  for (const row of rows) {
    const status = row.dimensions.edgeResponseStatus;
    byStatus[status] = (byStatus[status] ?? 0) + row.count;
  }
  return byStatus;
}

/**
 * Turns the `data` of an EDGE_USAGE_QUERY response into the `numbers` judgeDay takes. A dataset the
 * response left out is null, so it is reported as not read rather than counted as zero.
 */
function numbersFromGraphQL(data, { webhookOnZone }) {
  const account = data?.viewer?.accounts?.[0] ?? {};
  const zone = data?.viewer?.zones?.[0] ?? {};
  const kv = Array.isArray(account.kv) ? account.kv : null;
  const kvCount = (action) =>
    kv === null
      ? null
      : sumOf(
          kv.filter((row) => row.dimensions.actionType === action),
          (row) => row.sum.requests
        );

  const webhook = webhookOnZone ? statusMap(zone.webhook) : null;
  const signIn = statusMap(zone.signIn);
  return {
    counts: {
      requests: sumOf(account.workers, (row) => row.sum.requests),
      kvWrites: kvCount('write'),
      kvDeletes: kvCount('delete'),
      doRequests: sumOf(account.durable, (row) => row.sum.requests),
      doRowsRead: sumOf(account.durableRows, (row) => row.sum.rowsRead),
      doRowsWritten: sumOf(account.durableRows, (row) => row.sum.rowsWritten),
    },
    webhook: webhook === null ? null : { byStatus: webhook },
    signIn: signIn === null ? null : { byStatus: signIn },
  };
}

module.exports = {
  DAILY_LIMITS,
  LIMIT_SHARE_PERCENT,
  SIGN_IN_MINIMUM,
  SIGN_IN_ERROR_PERCENT,
  SIGN_IN_PATH_LIKE,
  WEBHOOK_PATH,
  EDGE_USAGE_QUERY,
  judgeDay,
  usageWindow,
  numbersFromGraphQL,
};
