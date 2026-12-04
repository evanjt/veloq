/**
 * Scenario: a fitness milestone sheet printed its figures five times over: the
 * change in the title, the earlier and current values in the subtitle, the
 * current value in the hero, the change in a chip, both values on the timeline
 * and both again in the summary sentence.
 *
 * Expected behaviour: the sheet prints the current value once, in the hero, and
 * the change once, in the chip. The title, the subtitle and the summary carry
 * words. The earlier value, which nothing else on the sheet carries, is printed
 * once on the timeline beside its date.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import type { Insight, TFunc } from '@/features/insights/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

const NOW = 1_700_400_000_000;
const DAY = 86_400;
const PREVIOUS_DAY = 1_700_006_400;
const t: TFunc = (key, params) =>
  (params ? i18n.t(key as never, params) : i18n.t(key as never)) as string;

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return (children ?? []).flatMap(textOf);
}

async function sheetText(insight: Insight): Promise<string> {
  const view = await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);
  return textOf(view.toJSON()).join(' ');
}

function count(text: string, figure: RegExp): number {
  return text.match(new RegExp(figure.source, 'g'))?.length ?? 0;
}

function eftpMilestone(withHistory: boolean): Insight {
  const [insight] = generateFitnessMilestoneInsights(
    {
      previousFtp: 233,
      latestFtp: 261,
      deltaWatts: 28,
      previousDate: PREVIOUS_DAY,
      latestDate: PREVIOUS_DAY + DAY * 2,
      sampleCount: 3,
      history: withHistory
        ? [0, 1, 2].map((day) => ({ value: 233 + day * 14, date: PREVIOUS_DAY + day * DAY }))
        : [],
    },
    null,
    null,
    NOW,
    t
  );
  if (!insight) throw new Error('no milestone');
  return insight;
}

function runMilestone(): Insight {
  const [insight] = generateFitnessMilestoneInsights(
    null,
    {
      latestPace: 3.9,
      previousPace: 3.7,
      gainPercent: 5.4,
      deltaSeconds: 13.9,
      latestPaceMetricText: '4:16',
      latestPaceImperialText: '6:53',
      previousPaceMetricText: '4:30',
      previousPaceImperialText: '7:15',
      latestDate: PREVIOUS_DAY + DAY * 2,
      previousDate: PREVIOUS_DAY,
      sampleCount: 3,
      glyph: '↑',
      history: [],
    },
    null,
    NOW,
    t
  );
  if (!insight) throw new Error('no milestone');
  return insight;
}

beforeAll(() => initialiseI18n('en-GB'));

describe('a fitness milestone sheet', () => {
  it.each([
    ['with its history', true],
    ['with only the two values', false],
  ])('prints the current eFTP once and its change once, %s', async (_, withHistory) => {
    const insight = eftpMilestone(withHistory);
    const text = await sheetText(insight);

    expect(count(text, /\b261\b/)).toBe(1);
    expect(count(text, /\+28\b/)).toBe(1);
    expect(count(text, /\b28\b/)).toBe(1);
    expect(count(text, /\b233\b/)).toBeLessThanOrEqual(1);
  });

  it('carries words and no figure in its title and subtitle', () => {
    for (const insight of [eftpMilestone(true), runMilestone()]) {
      expect(insight.title).not.toMatch(/\d/);
      expect(insight.subtitle ?? '').not.toMatch(/\d/);
      expect(insight.title.trim()).not.toBe('');
    }
  });

  it('prints the current pace once and its change once, as the chip percentage', async () => {
    const insight = runMilestone();
    const text = await sheetText(insight);

    expect(count(text, /4:16/)).toBe(1);
    expect(count(text, /\+5\s?%/)).toBe(1);
    expect(count(text, /\b14\s?s\b/)).toBe(0);
    expect(count(text, /4:30/)).toBe(1);
  });

  it('keeps the figures on the row sentence the list draws', () => {
    expect(eftpMilestone(true).line).toMatch(/261/);
    expect(eftpMilestone(true).line).toMatch(/28/);
    expect(runMilestone().line).toMatch(/4:16/);
  });
});
