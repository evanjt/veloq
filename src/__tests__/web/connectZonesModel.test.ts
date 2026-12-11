/**
 * Scenario: the Zones over time page asks the phone for one series and reads its choices from the
 * address.
 *
 * Expected behaviour: the ask names the sport, the zone kind, the bucket and the window; power is
 * offered only where the sport has power zones; the address round-trips the choices and leaves
 * defaults out; a bucket's activities are asked for inside the bucket and the window.
 */

import { preset } from '../../../web/connect/period';
import { parse } from '../../../web/connect/router';
import {
  bucketActivitiesAsk,
  bucketActivitiesHref,
  bucketLabelDays,
  zonesAsk,
  zonesChoices,
  zonesQuery,
  type ZonesChoices,
} from '../../../web/connect/zones';

const NOW = new Date(2026, 11, 10, 12, 0, 0);
const utc = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) =>
  Date.UTC(y, m - 1, d, h, mi, s) / 1000;

describe('zones ask', () => {
  it('names the run sport, heart rate, the week bucket and the six-month window', () => {
    const choices = zonesChoices(parse('#/zones?range=last6Months&sport=Run'));
    expect(zonesAsk(choices, NOW)).toEqual({
      sportType: 'Run',
      zoneType: 'hr',
      startTs: utc(2026, 6, 11),
      endTs: utc(2026, 12, 10, 23, 59, 59),
      bucket: 'week',
    });
  });

  it('asks a ride for power by default, and for the month bucket when the address says so', () => {
    const choices = zonesChoices(parse('#/zones?bucket=month'));
    expect(zonesAsk(choices, NOW)).toMatchObject({
      sportType: 'Ride',
      zoneType: 'power',
      bucket: 'month',
    });
  });
});

describe('zones address', () => {
  it('offers power only to a sport with power zones', () => {
    expect(zonesChoices(parse('#/zones?sport=Run&zones=power')).kind).toBe('hr');
    expect(zonesChoices(parse('#/zones?sport=Swim')).kind).toBe('hr');
    expect(zonesChoices(parse('#/zones?zones=hr')).kind).toBe('hr');
    expect(zonesChoices(parse('#/zones')).kind).toBe('power');
  });

  it('round-trips the choices and leaves the defaults out', () => {
    const choices: ZonesChoices = {
      period: preset('last12Months'),
      sport: 'Ride',
      kind: 'hr',
      bucket: 'month',
      mode: 'share',
    };
    const route = zonesQuery(parse('#/zones'), choices);
    expect(zonesChoices(parse(`#/zones?${new URLSearchParams(route.query).toString()}`))).toEqual(
      choices
    );
    const defaults = zonesChoices(parse('#/zones'));
    expect(zonesQuery(parse('#/zones'), defaults).query).toEqual([]);
    expect(defaults).toMatchObject({ bucket: 'week', mode: 'time' });
  });

  it('keeps keys it does not own', () => {
    const route = zonesQuery(parse('#/zones?open=a'), zonesChoices(parse('#/zones?bucket=month')));
    expect(route.query).toEqual([
      ['open', 'a'],
      ['bucket', 'month'],
    ]);
  });
});

describe('a bucket’s activities', () => {
  const choices = zonesChoices(parse('#/zones?range=last6Months&sport=Swim'));
  const window = zonesAsk(choices, NOW);

  it('asks the feed for the week, in the sport’s family', () => {
    const ask = bucketActivitiesAsk(choices, window, utc(2026, 11, 2));
    expect(ask).toMatchObject({
      sportFamilies: ['water'],
      oldestTs: utc(2026, 11, 2),
      newestTs: utc(2026, 11, 8, 23, 59, 59),
      lean: true,
    });
  });

  it('asks for a month to its last day, and stops at the window’s end', () => {
    const month = zonesChoices(parse('#/zones?bucket=month&range=last6Months'));
    const ask = bucketActivitiesAsk(month, zonesAsk(month, NOW), utc(2026, 2, 1));
    expect(ask.newestTs).toBe(utc(2026, 2, 28, 23, 59, 59));
    const last = bucketActivitiesAsk(month, zonesAsk(month, NOW), utc(2026, 12, 1));
    expect(last.newestTs).toBe(utc(2026, 12, 10, 23, 59, 59));
  });

  it('starts no earlier than the window', () => {
    const ask = bucketActivitiesAsk(choices, window, utc(2026, 6, 8));
    expect(ask.oldestTs).toBe(window.startTs);
  });

  it('links to Activities over the same days and sport', () => {
    expect(bucketActivitiesHref(choices, window, utc(2026, 11, 2))).toBe(
      '#/activities?from=2026-11-02&to=2026-11-08&sport=water'
    );
    expect(bucketLabelDays(choices, window, utc(2026, 11, 2))).toEqual({
      from: '2026-11-02',
      to: '2026-11-08',
    });
  });
});
