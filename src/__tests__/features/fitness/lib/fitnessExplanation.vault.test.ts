import { initialiseI18n } from '@/i18n';
import { t } from 'i18next';
import { fitnessExplanation } from '@/features/fitness/lib/fitnessExplanation';

const colors = { fitness: 'blue', fatigue: 'red', formLine: 'grey' };
const base = {
  fitnessDays: 42,
  fatigueDays: 7,
  veloqScoredRides: 0,
  servedRides: 0,
  links: null,
  colors,
};

describe('fitnessExplanation', () => {
  /**
   * Scenario: an athlete who set their fitness and fatigue to 28 and 5 days opens the
   * explanation and reads the days in effect, not the defaults.
   *
   * Expected behaviour: the rows state the days given, leave fitness and fatigue out when the
   * read gave none, add the method row when Veloq scored a ride, and list the source's fitness page
   * first when it has one.
   */
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  const text = (days: { fitnessDays: number | null; fatigueDays: number | null }) =>
    fitnessExplanation(t, { ...base, ...days })
      .rows.map((row) => row.text)
      .join('\n');

  it('states the fitness and fatigue days the athlete set', () => {
    const rows = text({ fitnessDays: 28, fatigueDays: 5 });
    expect(rows).toMatch(/averaged over a 28-day window/);
    expect(rows).toMatch(/averaged over a 5-day window/);
    expect(rows).not.toMatch(/42-day|7-day/);
  });

  it('states the default days when those are the ones in effect', () => {
    const rows = text({ fitnessDays: 42, fatigueDays: 7 });
    expect(rows).toMatch(/averaged over a 42-day window/);
    expect(rows).toMatch(/averaged over a 7-day window/);
  });

  it('has no fitness or fatigue row when the read gave no days', () => {
    const explanation = fitnessExplanation(t, { ...base, fitnessDays: null, fatigueDays: null });
    expect(explanation.rows.map((row) => row.key)).toEqual(['form']);
    expect(JSON.stringify(explanation)).not.toMatch(/\{\{/);
  });

  it('keys each row with the colour the chart draws it in', () => {
    const rows = fitnessExplanation(t, base).rows;
    expect(rows.map((row) => [row.key, row.dotColor])).toEqual([
      ['fitness', 'blue'],
      ['fatigue', 'red'],
      ['form', 'grey'],
    ]);
  });

  const method = (veloqScoredRides: number, servedRides: number) =>
    fitnessExplanation(t, { ...base, veloqScoredRides, servedRides }).rows.find(
      (row) => row.key === 'method'
    )?.text;

  it('ends in the method row when the window holds a scored or served ride', () => {
    const scored = fitnessExplanation(t, { ...base, veloqScoredRides: 1 }).rows;
    expect(scored[scored.length - 1]?.key).toBe('method');
    expect(method(0, 0)).toBeUndefined();
  });

  it('names each origin of the loads the window holds', () => {
    expect(method(2, 0)).toBe(t('fitnessScreen.methodVeloq'));
    expect(method(0, 2)).toBe(t('fitnessScreen.methodIntervals'));
    expect(method(1, 1)).toBe(t('fitnessScreen.methodBoth'));
    expect(method(1, 0)).not.toMatch(/intervals\.icu|Garmin/);
    expect(method(1, 1)).toMatch(/intervals\.icu.*Veloq/);
  });

  it('lists the source fitness page first, and only when the source has one', () => {
    const withPage = fitnessExplanation(t, {
      ...base,
      links: { fitnessPage: 'https://example.test/fitness' },
    }).links?.items;
    expect(withPage?.[0]).toMatchObject({
      key: 'fitnessPage',
      url: 'https://example.test/fitness',
    });
    expect(withPage?.map((item) => item.key)).toEqual([
      'fitnessPage',
      'trainingLoad',
      'tsbManagement',
    ]);
    expect(fitnessExplanation(t, base).links?.items.map((item) => item.key)).toEqual([
      'trainingLoad',
      'tsbManagement',
    ]);
  });
});
