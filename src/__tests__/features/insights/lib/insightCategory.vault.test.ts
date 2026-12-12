/**
 * Scenario: an insight category has no colour of its own in its graphic. The
 * graphic takes the colour of what the insight measures, so two categories that
 * measure the same kind of thing draw the same hue and none of them wears a
 * judgement. The row's one icon names the category in its tone's colour, and a
 * record swaps the icon for the trophy.
 *
 * Expected behaviour: every category resolves to an icon and to one of the
 * four measure colours, in each theme from that theme's own tokens, and no
 * category's graphic is a polarity rung or the error tone. A row's icon is the
 * category's icon in the rung its tone takes, `info` and `opportunity` taking
 * neutral, except a record, which is the trophy in the record rung whatever the
 * category. A row speaks its tone word unless the tone is neutral, info or
 * opportunity, which the sentence already says.
 */

import { colourTokens, colors, darkColors, verdict } from '@/theme';
import type { InsightTone } from '@/theme';
import {
  insightCategories,
  insightCategoryIcon,
  insightGraphicColour,
  insightRowIcon,
  insightRowToneKey,
} from '@/features/insights/lib/insightCategory';
import type { InsightCategory } from '@/features/insights/types';

const MEASURES: Record<InsightCategory, string> = {
  section_pr: 'achievement',
  stale_pr: 'achievement',
  fitness_milestone: 'fitness-ctl',
  period_comparison: 'chart-series',
  hrv_trend: 'chart-series',
  section_trend: 'chart-series',
  route: 'chart-series',
  efficiency_trend: 'chart-series',
  section_changed: 'chart-series',
  strength_progression: 'sport-strength',
  strength_balance: 'sport-strength',
};

const CATEGORIES = Object.keys(MEASURES) as InsightCategory[];

const JUDGEMENT_TONES = new Set(
  [
    ...(['negative', 'caution', 'positive'] as const).flatMap((rung) => [
      verdict[rung].light,
      verdict[rung].dark,
    ]),
    colors.errorText,
    darkColors.errorText,
  ].map((hex) => hex.toUpperCase())
);

describe('insight category table', () => {
  it('holds every category and nothing else', () => {
    expect(Object.keys(insightCategories).sort()).toEqual([...CATEGORIES].sort());
  });

  it.each(CATEGORIES)('draws the %s graphic in the colour of what it measures', (category) => {
    const token = MEASURES[category] as keyof typeof colourTokens.light;
    expect(insightGraphicColour(category, false)).toBe(colourTokens.light[token]);
    expect(insightGraphicColour(category, true)).toBe(colourTokens.dark[token]);
  });

  it.each(CATEGORIES)('gives %s a graphic that wears no judgement', (category) => {
    for (const isDark of [false, true]) {
      expect(JUDGEMENT_TONES.has(insightGraphicColour(category, isDark).toUpperCase())).toBe(false);
    }
  });

  it('gives each category an icon of its own', () => {
    const icons = CATEGORIES.map(insightCategoryIcon);
    expect(new Set(icons).size).toBe(CATEGORIES.length);
  });
});

const TONES: InsightTone[] = [
  'positive',
  'negative',
  'neutral',
  'caution',
  'record',
  'info',
  'opportunity',
];

describe('insight row mark', () => {
  it.each(CATEGORIES)(
    'draws the %s icon in every tone except a record, which is the trophy',
    (category) => {
      for (const tone of TONES) {
        const { icon } = insightRowIcon(category, tone);
        expect(icon).toBe(tone === 'record' ? 'trophy-outline' : insightCategoryIcon(category));
      }
    }
  );

  it.each([
    ['positive', 'positive'],
    ['negative', 'negative'],
    ['caution', 'caution'],
    ['neutral', 'neutral'],
    ['record', 'record'],
    ['info', 'neutral'],
    ['opportunity', 'neutral'],
  ] as const)('draws a %s row in the %s rung', (tone, rung) => {
    expect(insightRowIcon('section_trend', tone).rung).toBe(rung);
  });

  it.each([
    ['positive', 'systemSurfaces.spoken.tonePositive'],
    ['negative', 'systemSurfaces.spoken.toneNegative'],
    ['caution', 'systemSurfaces.spoken.toneCaution'],
    ['record', 'systemSurfaces.spoken.toneRecord'],
  ] as const)('speaks the %s tone word', (tone, key) => {
    expect(insightRowToneKey(tone)).toBe(key);
  });

  it.each(['neutral', 'info', 'opportunity'] as const)(
    'speaks no tone word on a %s row, which the sentence already says',
    (tone) => {
      expect(insightRowToneKey(tone)).toBeNull();
    }
  );
});
