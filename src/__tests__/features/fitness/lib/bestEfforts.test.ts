import {
  formatClimbValue,
  formatEffortValue,
  bestEffortDisplay,
} from '@/features/fitness/lib/bestEfforts';
import {
  BEST_EFFORTS_DEFAULT_PERIOD,
  BEST_EFFORTS_PERIODS,
  bestEffortsDays,
  bestEffortsHref,
  bestEffortsPeriodFromDays,
  bestEffortsPeriodFromParam,
} from '@/features/stats/lib/bestEffortsPeriod';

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
  });

  describe('formatEffortValue under the unit preference', () => {
    it('reads a running best per kilometre or per mile', () => {
      const run = effort(3.5, '9:99', '8:88');
      expect(formatEffortValue(run, 'Running', 'W', true)).toBe('9:99/km');
      expect(formatEffortValue(run, 'Running', 'W', false)).toBe('8:88/mi');
    });

    it('reads a swimming best per 100 m or per 100 yd from the engine text', () => {
      const swim = effort(1.2, '7:77', '6:66');
      expect(formatEffortValue(swim, 'Swimming', 'W', true)).toBe('7:77/100m');
      expect(formatEffortValue(swim, 'Swimming', 'W', false)).toBe('6:66/100yd');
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
  });
});

describe('best efforts period', () => {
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

  it('names the period an engine day count opens, zero being all time', () => {
    expect(bestEffortsPeriodFromDays(7)).toBe('7d');
    expect(bestEffortsPeriodFromDays(365)).toBe('1y');
    expect(bestEffortsPeriodFromDays(0)).toBe('all');
    expect(bestEffortsPeriodFromDays(12)).toBeUndefined();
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
