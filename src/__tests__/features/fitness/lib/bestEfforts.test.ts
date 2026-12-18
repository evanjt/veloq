import {
  formatClimbValue,
  formatEffortValue,
  bestEffortDisplay,
  bestEffortRows,
} from '@/features/fitness/lib/bestEfforts';
import { ABSENT } from '@/shared/format/absent';
import {
  BEST_EFFORTS_DEFAULT_PERIOD,
  BEST_EFFORTS_PERIODS,
  bestEffortsDays,
  bestEffortsHref,
  bestEffortsPeriodFromParam,
} from '@/features/stats/lib/bestEffortsPeriod';
import { DEFAULT_PERIOD, PERIOD_LABEL_KEYS } from '@/shared/app/period';

const effort = (
  value: number | null,
  paceMetricText: string | null = null,
  paceImperialText: string | null = null
) => ({ value, paceMetricText, paceImperialText });

describe('bestEfforts', () => {
  describe('formatEffortValue', () => {
    it('writes cycling power with the supplied watts unit, spaced from the number', () => {
      expect(formatEffortValue(effort(305.4), 'Cycling', 'W', true)).toBe('305 W');
      expect(formatEffortValue(effort(305.4), 'Cycling', 'Вт', true)).toBe('305 Вт');
    });

    vaultIt('answers the absent mark for a missing value', () => {
      expect(formatEffortValue(effort(null), 'Cycling', 'W', true)).toBe(ABSENT);
      expect(formatEffortValue(effort(Number.NaN), 'Cycling', 'W', true)).toBe(ABSENT);
    });
  });

  describe('formatEffortValue under the unit preference', () => {
    it('reads a running best per kilometre or per mile', () => {
      const run = effort(3.5, '9:99', '8:88');
      expect(formatEffortValue(run, 'Running', 'W', true)).toBe('9:99/km');
      expect(formatEffortValue(run, 'Running', 'W', false)).toBe('8:88/mi');
    });

    vaultIt('answers the absent mark for a running best the engine gave no text for', () => {
      expect(formatEffortValue(effort(3.5), 'Running', 'W', true)).toBe(ABSENT);
    });

    it('reads a swimming best per 100 m or per 100 yd from the engine text', () => {
      const swim = effort(1.2, '7:77', '6:66');
      expect(formatEffortValue(swim, 'Swimming', 'W', true)).toBe('7:77/100m');
      expect(formatEffortValue(swim, 'Swimming', 'W', false)).toBe('6:66/100yd');
    });

    vaultIt('answers the absent mark for a swimming best the engine gave no text for', () => {
      expect(formatEffortValue(effort(1.2), 'Swimming', 'W', true)).toBe(ABSENT);
    });
  });

  describe('bestEffortDisplay', () => {
    const full = (over: Record<string, unknown>) => ({
      value: 1,
      time: 1500,
      wattsPerKg: null,
      paceMetricText: '5:00',
      paceImperialText: '8:03',
      ...over,
    });

    it('leads a running distance with its finish time and puts the pace second', () => {
      expect(bestEffortDisplay(full({}), 'Running', 'W', 'W/kg', true)).toEqual({
        lead: '25:00',
        secondary: '5:00/km',
      });
    });

    it('leads a swimming distance with its finish time', () => {
      const out = bestEffortDisplay(
        full({ time: 95, paceMetricText: '1:35' }),
        'Swimming',
        'W',
        'W/kg',
        true
      );
      expect(out).toEqual({ lead: '1:35', secondary: '1:35/100m' });
    });

    it('keeps cycling power first with watts per kilogram second', () => {
      const out = bestEffortDisplay(
        full({ value: 300, wattsPerKg: 4 }),
        'Cycling',
        'W',
        'W/kg',
        true
      );
      expect(out).toEqual({ lead: '300 W', secondary: '4.00 W/kg' });
    });
  });

  describe('formatClimbValue', () => {
    const units = { wattsPerKg: 'W/kg', metresPerHour: 'm/h', feetPerHour: 'ft/h' };
    const best = (windowS: number, vam: number | null, wattsPerKg: number | null) => ({
      label: `${windowS}s`,
      windowS,
      vam,
      wattsPerKg,
      activityId: undefined,
      activity: undefined,
      isNew: false,
    });

    it('writes a short window as W/kg and a long one as m/h', () => {
      expect(formatClimbValue(best(15, 1800, 4.905), true, units)).toBe('4.91 W/kg');
      expect(formatClimbValue(best(60, 900, 2.4525), true, units)).toBe('2.45 W/kg');
      expect(formatClimbValue(best(300, 1234.4, 3.363), true, units)).toBe('1,234 m/h');
      expect(formatClimbValue(best(1200, 800, 2.18), true, units)).toBe('800 m/h');
    });

    it('writes a long window in feet per hour when imperial', () => {
      expect(formatClimbValue(best(600, 1000, 2.7), false, units)).toBe('3,281 ft/h');
    });

    vaultIt('draws the absent mark, never NaN, for a window nobody measured', () => {
      expect(formatClimbValue(best(15, null, null), true, units)).toBe(ABSENT);
      expect(formatClimbValue(best(300, null, null), true, units)).toBe(ABSENT);
      expect(formatClimbValue(best(15, Number.NaN, Number.NaN), true, units)).toBe(ABSENT);
      expect(formatClimbValue(best(300, Number.POSITIVE_INFINITY, null), true, units)).toBe(ABSENT);
    });
  });
});

describe('bestEffortRows', () => {
  const withActivity = (label: string, value: number) => ({
    label,
    value,
    activityId: `activity-${label}`,
    activity: { name: `Session ${label}`, date: '2026-03-03' },
  });
  const withoutActivity = (label: string, value: number) => ({
    label,
    value,
    activityId: undefined,
    activity: undefined,
  });
  const noValue = (label: string) => ({
    label,
    value: null,
    activityId: undefined,
    activity: undefined,
  });

  /**
   * Scenario: a Best Efforts card holds six distances. Four have a value, and three
   * of those four have an activity the device does not hold. Two distances have
   * no value.
   *
   * Expected behaviour: the four valued distances are the rows, in the order read.
   * The two empty ones are named once, for a single line under the card, and the
   * three valued rows without an activity are counted for a single caption.
   */
  vaultIt('keeps the valued distances as rows and names the empty ones', () => {
    const read = bestEffortRows([
      withoutActivity('5 min', 310),
      noValue('Mile'),
      withActivity('5K', 3.5),
      withoutActivity('1 min', 500),
      noValue('Marathon'),
      withoutActivity('400 m', 1.2),
    ]);

    expect(read.rows.map((row) => row.label)).toEqual(['5 min', '5K', '1 min', '400 m']);
    expect(read.missingLabels).toEqual(['Mile', 'Marathon']);
    expect(read.notDownloaded).toBe(3);
  });

  vaultIt('draws no rows when no distance has a value, and names every one', () => {
    const read = bestEffortRows([noValue('Mile'), noValue('Marathon')]);

    expect(read.rows).toEqual([]);
    expect(read.missingLabels).toEqual(['Mile', 'Marathon']);
    expect(read.notDownloaded).toBe(0);
  });

  vaultIt('reads an empty card as no rows, no names and no captions', () => {
    expect(bestEffortRows([])).toEqual({ rows: [], missingLabels: [], notDownloaded: 0 });
  });

  vaultIt('counts a valued distance as not downloaded when it has no activity id', () => {
    const read = bestEffortRows([{ ...withActivity('5K', 3.5), activityId: undefined }]);

    expect(read.rows).toHaveLength(1);
    expect(read.notDownloaded).toBe(1);
  });

  vaultIt('counts nothing as not downloaded when every valued distance has its activity', () => {
    const read = bestEffortRows([withActivity('5 min', 310), withActivity('5K', 3.5)]);

    expect(read.notDownloaded).toBe(0);
    expect(read.missingLabels).toEqual([]);
  });
});

describe('best efforts period', () => {
  vaultIt('opens on the shared default period', () => {
    expect(BEST_EFFORTS_DEFAULT_PERIOD).toBe(DEFAULT_PERIOD);
  });

  vaultIt('offers every span then all, labelled from the shared vocabulary', () => {
    expect(BEST_EFFORTS_PERIODS.map((o) => o.id)).toEqual(['7d', '1m', '3m', '6m', '1y', 'all']);
    for (const option of BEST_EFFORTS_PERIODS) {
      expect(option.labelKey).toBe(PERIOD_LABEL_KEYS.short[option.id]);
    }
  });

  it('maps each option to its window, with all as the whole-history key', () => {
    expect(BEST_EFFORTS_PERIODS.map((o) => bestEffortsDays(o.id))).toEqual([
      7, 30, 90, 180, 365, 0,
    ]);
  });

  it('opens on the period a link names', () => {
    expect(bestEffortsPeriodFromParam('1y')).toBe('1y');
    expect(bestEffortsPeriodFromParam('all')).toBe('all');
    expect(bestEffortsPeriodFromParam(['3m', '1y'])).toBe('3m');
  });

  it('falls back to the default for a link with no period or an unknown one', () => {
    expect(bestEffortsPeriodFromParam(undefined)).toBe(BEST_EFFORTS_DEFAULT_PERIOD);
    expect(bestEffortsPeriodFromParam('')).toBe(BEST_EFFORTS_DEFAULT_PERIOD);
    expect(bestEffortsPeriodFromParam('2y')).toBe(BEST_EFFORTS_DEFAULT_PERIOD);
    expect(bestEffortsPeriodFromParam('toString')).toBe(BEST_EFFORTS_DEFAULT_PERIOD);
    expect(bestEffortsPeriodFromParam([])).toBe(BEST_EFFORTS_DEFAULT_PERIOD);
  });

  it('writes a link the screen reads back to the same period', () => {
    for (const option of BEST_EFFORTS_PERIODS) {
      const href = bestEffortsHref(option.id);
      expect(href.startsWith('/best-efforts?')).toBe(true);
      const param = new URLSearchParams(href.split('?')[1]).get('period') ?? undefined;
      expect(bestEffortsPeriodFromParam(param)).toBe(option.id);
    }
  });
});
