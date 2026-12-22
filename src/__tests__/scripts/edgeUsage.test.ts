/**
 * Scenario: the sign-in server's webhook answered every post with 403 for a
 * week, and nothing on the health route said so, because that route answers a
 * constant. The account's daily allowances could also run out part way through
 * a day with no alert.
 * Expected behaviour: the daily judgement names the webhook when it had no 200
 * in 24 hours, names a daily limit once it passes half its allowance, judges the
 * sign-in error share only above a minimum count, and reports a webhook the zone
 * does not see, or a dataset that did not answer, as not checked rather than
 * failed.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { judgeDay, numbersFromGraphQL } from '../../../scripts/lib/edgeUsage';

const CHECK = path.join(__dirname, '../../../scripts/check-edge-usage.mjs');

const quietCounts = {
  requests: 2000,
  kvWrites: 40,
  kvDeletes: 10,
  doRequests: 900,
  doRowsRead: 50000,
  doRowsWritten: 3000,
};

describe('judgeDay', () => {
  it('fails the webhook by name when every post in the day answered 403', () => {
    const { failures } = judgeDay({
      counts: quietCounts,
      webhook: { byStatus: { 403: 300 } },
      signIn: { byStatus: { 200: 30 } },
    });

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/webhook/);
    expect(failures[0]).toMatch(/no 200/);
  });

  it('passes a normal day of webhook posts answered 200', () => {
    const { failures } = judgeDay({
      counts: quietCounts,
      webhook: { byStatus: { 200: 60 } },
      signIn: { byStatus: { 200: 30 } },
    });

    expect(failures).toEqual([]);
  });

  it('fails a KV write count past half the daily allowance and names the limit', () => {
    const { failures } = judgeDay({
      counts: { ...quietCounts, kvWrites: 520 },
      webhook: { byStatus: { 200: 60 } },
      signIn: { byStatus: { 200: 30 } },
    });

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/KV writes/);
    expect(failures[0]).toMatch(/520 of 1,000/);
  });

  it('passes a KV write count at exactly half the allowance and fails one above it', () => {
    const at = (kvWrites: number) =>
      judgeDay({
        counts: { ...quietCounts, kvWrites },
        webhook: { byStatus: { 200: 60 } },
        signIn: { byStatus: { 200: 30 } },
      }).failures;

    expect(at(500)).toEqual([]);
    expect(at(501)).toHaveLength(1);
  });

  it('does not judge the webhook when the zone does not see it', () => {
    const { failures, notChecked } = judgeDay({
      counts: quietCounts,
      webhook: null,
      signIn: { byStatus: { 200: 30 } },
    });

    expect(failures).toEqual([]);
    expect(notChecked.some((line) => /webhook/.test(line))).toBe(true);
  });

  it('judges the sign-in error share only once the route has the minimum count', () => {
    const judge = (signIn: Record<number, number>) =>
      judgeDay({
        counts: quietCounts,
        webhook: { byStatus: { 200: 60 } },
        signIn: { byStatus: signIn },
      }).failures;

    expect(judge({ 500: 10 })).toEqual([]);
    expect(judge({ 200: 15, 500: 5 })).toEqual([]);
    const failed = judge({ 200: 14, 500: 6 });
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/sign-in/);
  });

  it('reports a dataset that did not answer as not checked', () => {
    const { failures, notChecked } = judgeDay({
      counts: { ...quietCounts, kvWrites: null },
      webhook: { byStatus: { 200: 60 } },
      signIn: { byStatus: { 200: 30 } },
    });

    expect(failures).toEqual([]);
    expect(notChecked.some((line) => /KV writes/.test(line))).toBe(true);
  });
});

describe('numbersFromGraphQL', () => {
  const sample = {
    viewer: {
      accounts: [
        {
          workers: [{ sum: { requests: 1200 } }, { sum: { requests: 300 } }],
          kv: [
            { dimensions: { actionType: 'write' }, sum: { requests: 520 } },
            { dimensions: { actionType: 'delete' }, sum: { requests: 4 } },
          ],
          durable: [{ sum: { requests: 77 } }],
          durableRows: [{ sum: { rowsRead: 10, rowsWritten: 2 } }],
        },
      ],
      zones: [
        {
          webhook: [{ count: 300, dimensions: { edgeResponseStatus: 403 } }],
          signIn: [
            { count: 12, dimensions: { edgeResponseStatus: 200 } },
            { count: 3, dimensions: { edgeResponseStatus: 500 } },
          ],
        },
      ],
    },
  };

  it('sums each dataset into the day counts', () => {
    const { counts } = numbersFromGraphQL(sample, { webhookOnZone: true });

    expect(counts).toEqual({
      requests: 1500,
      kvWrites: 520,
      kvDeletes: 4,
      doRequests: 77,
      doRowsRead: 10,
      doRowsWritten: 2,
    });
  });

  it('keeps the status counts of the zone routes and drops the webhook when it is off the zone', () => {
    const on = numbersFromGraphQL(sample, { webhookOnZone: true });
    const off = numbersFromGraphQL(sample, { webhookOnZone: false });

    expect(on.webhook).toEqual({ byStatus: { 403: 300 } });
    expect(on.signIn).toEqual({ byStatus: { 200: 12, 500: 3 } });
    expect(off.webhook).toBeNull();
  });

  it('gives null for a dataset the response left out', () => {
    const partial = {
      viewer: {
        accounts: [{ workers: null, kv: [], durable: [], durableRows: [] }],
        zones: [{ webhook: [], signIn: null }],
      },
    };
    const { counts, signIn } = numbersFromGraphQL(partial, { webhookOnZone: true });

    expect(counts.requests).toBeNull();
    expect(counts.kvWrites).toBe(0);
    expect(signIn).toBeNull();
  });
});

describe('check-edge-usage', () => {
  it('reports not checked, and exits 0, when no analytics token is set', () => {
    const env = { ...process.env };
    delete env.CLOUDFLARE_ANALYTICS_TOKEN;

    const run = spawnSync(process.execPath, [CHECK], { encoding: 'utf8', env });

    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/not checked/);
    expect(run.stdout).toMatch(/CLOUDFLARE_ANALYTICS_TOKEN/);
  });
});
