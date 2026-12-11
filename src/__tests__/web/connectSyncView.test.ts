/**
 * Scenario: the connect page shows one sync state, derived from the link, the wake it sent and
 * what the sync reports.
 *
 * Expected behaviour: a held copy with no phone reads as of its time; a wake sent and then
 * unanswered changes the word; a connected phone reads as updating while a pass or the fill runs
 * and as current once it ends; nothing held reads as empty.
 */

import { asOfText, syncView } from '../../../web/connect/SyncLabel';
import type { State } from '../../../web/connect/link';

const connected = {
  name: 'connected',
  phone: 'demo',
  attempt: 0,
  methods: null,
  version: null,
} as unknown as State;
const waiting = { name: 'waiting', attempt: 1 } as unknown as State;
const unpaired = { name: 'unpaired' } as unknown as State;
const idle = { running: false, fill: null, asOf: null };

describe('syncView', () => {
  const rows: [string, Parameters<typeof syncView>[0], string][] = [
    [
      'a copy held and no phone',
      { state: waiting, woken: null, sync: { ...idle, asOf: 5 } },
      'asOf',
    ],
    [
      'a wake sent and not yet answered',
      { state: waiting, woken: { answer: 'sent' }, sync: { ...idle, asOf: 5 } },
      'waking',
    ],
    [
      'the wake ran out',
      { state: waiting, woken: { answer: 'unanswered' }, sync: { ...idle, asOf: 5 } },
      'unreached',
    ],
    ['nothing held and no phone', { state: waiting, woken: null, sync: idle }, 'empty'],
    [
      'a wake sent with nothing held',
      { state: waiting, woken: { answer: 'sent' }, sync: idle },
      'empty',
    ],
    [
      'pairing with a copy kept',
      { state: unpaired, woken: null, sync: { ...idle, asOf: 5 } },
      'empty',
    ],
    [
      'a pass running',
      { state: connected, woken: null, sync: { running: true, fill: null, asOf: 5 } },
      'syncing',
    ],
    [
      'the fill still owed',
      { state: connected, woken: null, sync: { running: false, fill: 12, asOf: 5 } },
      'syncing',
    ],
    [
      'a pass ended with nothing owed',
      { state: connected, woken: { answer: 'sent' }, sync: { running: false, fill: 0, asOf: 5 } },
      'current',
    ],
  ];

  it.each(rows)('%s', (_name, facts, kind) => {
    expect(syncView(facts).kind).toBe(kind);
  });

  it('carries the count the fill owes and the time of the copy', () => {
    expect(
      syncView({ state: connected, woken: null, sync: { running: true, fill: 7, asOf: 9 } })
    ).toEqual({ kind: 'syncing', asOf: 9, owed: 7 });
  });
});

describe('asOfText', () => {
  const now = Date.UTC(2026, 11, 8, 12, 0, 0);
  vaultIt('is relative under a day', () => {
    expect(asOfText(now - 5 * 60_000, now, 'en-GB', () => '25 Aug 2026 10:00')).toBe(
      '5 minutes ago'
    );
    expect(asOfText(now - 3 * 3_600_000, now, 'en-GB', () => '25 Aug 2026 10:00')).toBe(
      '3 hours ago'
    );
  });
  vaultIt('is a day and time from a day on', () => {
    expect(asOfText(now - 25 * 3_600_000, now, 'en-GB', () => '25 Aug 2026 10:00')).toBe(
      '25 Aug 2026 10:00'
    );
  });
});
