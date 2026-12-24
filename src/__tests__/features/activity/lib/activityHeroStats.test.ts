/**
 * Scenario: a map-corrected activity shows the climb its device recorded, which differs from the
 * figure intervals.icu sent.
 *
 * Expected behaviour: the climb stat carries a mark, and both its drawn text and its spoken label
 * name the device and the figure intervals.icu sent. When the device recorded no climb, the figure
 * intervals.icu sent is still drawn, credited to it. An activity whose climb is as sent carries no
 * mark.
 */

import { i18n, initialiseI18n } from '@/i18n';
import { activityHeroStats } from '@/features/activity/lib/activityHeroStats';

const t = i18n.t.bind(i18n);

const ride = {
  distance: 30000,
  movingTime: 3600,
  elevationGain: 118,
  streamTypes: ['altitude'],
  avgPower: null,
  avgHr: null,
  trainingLoad: null,
} as unknown as Parameters<typeof activityHeroStats>[0];

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

describe('the climb stat of an activity', () => {
  it('carries no mark when the climb is as sent', () => {
    const climb = activityHeroStats(ride, true, t)[2];

    expect(climb).toEqual({ text: '↑ 118 m', label: 'Elevation gain: 118 m' });
  });

  it('marks a climb the device recorded and names the figure intervals.icu sent', () => {
    const climb = activityHeroStats(ride, true, t, { shown: 118, sent: 161 })[2];

    expect(climb?.text).toBe('↑ 118 m recorded, intervals.icu sent 161 m');
    expect(climb?.label).toBe(
      'Elevation gain recorded by the device: 118 m. intervals.icu sent 161 m'
    );
  });

  it('states the sent figure in feet for an imperial athlete', () => {
    const climb = activityHeroStats(ride, false, t, { shown: 118, sent: 161 })[2];

    expect(climb?.text).toContain('intervals.icu sent 528 ft');
    expect(climb?.label).toContain('intervals.icu sent 528 ft');
  });

  it('names no sent figure when intervals.icu sent none', () => {
    const climb = activityHeroStats(ride, true, t, { shown: 118 })[2];

    expect(climb?.text).toBe('↑ 118 m recorded');
    expect(climb?.label).toBe('Elevation gain recorded by the device: 118 m');
  });

  it('draws the figure intervals.icu sent, credited to it, when the device recorded none', () => {
    const flat = { ...ride, elevationGain: 0, streamTypes: [] } as typeof ride;
    const climb = activityHeroStats(flat, true, t, { sent: 161 })[2];

    expect(climb?.text).toBe('↑ 161 m from intervals.icu, none recorded');
    expect(climb?.label).toBe('Elevation gain: intervals.icu sent 161 m. The device recorded none');
  });

  it('draws no climb when neither the device nor intervals.icu gave one', () => {
    const flat = { ...ride, elevationGain: 0, streamTypes: [] } as typeof ride;

    expect(activityHeroStats(flat, true, t, {})[2]).toBeNull();
    expect(activityHeroStats(flat, true, t)[2]).toBeNull();
  });
});
