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

describe('the effort slot of a pace sport', () => {
  const run = {
    ...ride,
    sportType: 'Run',
    avgPower: 240,
    avgHr: 150,
    trainingLoad: 60,
  } as unknown as Parameters<typeof activityHeroStats>[0];
  const ridden = { ...run, sportType: 'Ride' } as typeof run;
  const swim = { ...run, sportType: 'Swim', avgPower: null } as unknown as typeof run;
  const pace = { shownAveragePaceMetricText: '5:22', shownAveragePaceImperialText: '8:38' };

  it('leads a run with its average pace, in either unit, over power', () => {
    expect(activityHeroStats(run, true, t, undefined, pace)[3]).toEqual({
      text: '5:22 /km',
      label: 'Average pace: 5:22 /km',
    });
    expect(activityHeroStats(run, false, t, undefined, pace)[3]?.text).toBe('8:38 /mi');
  });

  it('writes a swim per 100 m', () => {
    const swimPace = { shownAveragePaceMetricText: '1:56', shownAveragePaceImperialText: '1:46' };

    expect(activityHeroStats(swim, true, t, undefined, swimPace)[3]?.text).toBe('1:56 /100m');
  });

  it('leaves a ride on its power whatever pace is passed', () => {
    expect(activityHeroStats(ridden, true, t, undefined, pace)[3]?.label).toBe(
      'Average power: 240 W'
    );
  });

  it('falls back to heart rate, then load, never power, when the run has no pace', () => {
    expect(activityHeroStats(run, true, t, undefined, null)[3]?.label).toBe(
      'Average heart rate: 150 bpm'
    );
    const noHr = { ...run, avgHr: null } as unknown as typeof run;
    expect(activityHeroStats(noHr, true, t, undefined, null)[3]?.label).toContain('Training load');
  });

  it('holds the slot empty while the summary is still loading', () => {
    expect(activityHeroStats(run, true, t, undefined, undefined)[3]).toBeNull();
    expect(activityHeroStats(ridden, true, t, undefined, undefined)[3]?.label).toContain('power');
  });
});
