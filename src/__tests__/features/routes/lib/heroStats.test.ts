/**
 * Scenario: a section card states its vertical on the Peek line and its grades in the summary,
 * and a stat that named a level road's grade or a flat section's climbing read as noise.
 *
 * Expected behaviour: the gain, or the loss signed for a descent; the average grade when it is
 * not level, then the steepest grade of a climb or descent. Each stat carries the words a screen
 * reader says for it, naming what the value is. The scope labels name what narrows a count.
 */

import { i18n, initialiseI18n } from '@/i18n';
import { elevationStat, engineElevation, sectionGradeStats } from '@/features/routes/lib/heroStats';
import type { HeroStat } from '@/shared/ui/DetailHero';

const t = i18n.t.bind(i18n);
const texts = (stats: HeroStat[]) => stats.map((stat) => stat.text);

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

describe("a section's climbing", () => {
  const climb = {
    elevationM: 120,
    elevationIsLoss: false,
    avgGradePercent: 6.7,
    maxGradePercent: 11.2,
    klass: 'climb',
  } as const;

  it('gives a descent its loss, signed', () => {
    const descent = engineElevation({ elevationM: 80, elevationIsLoss: true });

    expect(elevationStat(descent!, t)).toEqual({ text: '-80 m', label: 'Elevation: -80 m' });
  });

  it('states the climbing in feet for an imperial athlete', () => {
    expect(elevationStat(engineElevation(climb)!, t, false).text).toBe('394 ft');
  });

  it('states the average grade beside the steepest when the engine shows a vertical', () => {
    expect(texts(sectionGradeStats(climb, t))).toEqual(['6.7%', 'Steepest 11.2%']);
  });

  it('leaves a level average grade off', () => {
    expect(texts(sectionGradeStats({ ...climb, avgGradePercent: 0.4 }, t))).toEqual([
      'Steepest 11.2%',
    ]);
  });

  it('states no grade when the engine shows no vertical', () => {
    expect(texts(sectionGradeStats({ avgGradePercent: 3, klass: 'flat' }, t))).toEqual([]);
  });
});
