/**
 * Scenario: the pace sheet's summary sentence ended in a fixed metric unit
 * ("per km", "per 100m") in every locale, so values carrying an imperial unit
 * read "from 8:56 /mi to 8:30 /mi" followed by "per km".
 *
 * Expected behaviour: the summary quotes no pace and so names no pace unit of
 * its own; the values appear with the unit of the data points they belong to,
 * and a yard swim pace still opens the swim sheet.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import { FitnessMilestoneContent } from '@/features/insights/components/content/FitnessMilestoneContent';
import type { Insight } from '@/types';

let mockOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockOrigin,
}));

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return (children ?? []).flatMap(textOf);
}

function paceInsight(unit: string, previous: string, current: string): Insight {
  return {
    id: 'milestone',
    supportingData: {
      dataPoints: [
        { label: 'Now', value: current, unit },
        { label: 'Before', value: previous, unit },
        { label: 'Change', value: '-26', unit: `s${unit}`, context: 'good' },
      ],
    },
  } as unknown as Insight;
}

async function sheet(insight: Insight): Promise<string> {
  return textOf((await render(<FitnessMilestoneContent insight={insight} />)).toJSON()).join(' ');
}

async function summary(insight: Insight): Promise<string> {
  const view = await render(<FitnessMilestoneContent insight={insight} />);
  return textOf(view.getByTestId('sheet-context').props.children).join(' ');
}

const LOCALES: Parameters<typeof initialiseI18n>[0][] = [
  'da',
  'de-CH',
  'de-DE',
  'en-AU',
  'en-GB',
  'en-US',
  'es-419',
  'es-ES',
  'es',
  'fr',
  'it',
  'ja',
  'nl',
  'pl',
  'pt-BR',
  'pt',
  'zh-Hans',
];

describe('the pace milestone summary', () => {
  afterEach(async () => {
    await changeLanguage('en-AU');
  });

  it.each(LOCALES)('quotes no pace and no kilometre unit in %s', async (locale) => {
    await initialiseI18n(locale);
    const insight = paceInsight('/mi', '8:56', '8:30');
    const text = await summary(insight);

    expect(text).not.toMatch(/8:56|8:30|\/mi/);
    expect(text).not.toMatch(/\bkm\b|公里|キロ|1km/);
    expect(await sheet(insight)).toMatch(/8:56\s+\/mi/);
  });

  it.each(LOCALES)('quotes no pace and no metre unit in %s for a yard swim', async (locale) => {
    await initialiseI18n(locale);
    const insight = paceInsight('/100yd', '1:52', '1:48');
    const text = await summary(insight);

    expect(text).not.toMatch(/1:52|1:48|\/100yd/);
    expect(text).not.toMatch(/100m|100米/);
    expect(await sheet(insight)).toMatch(/1:52\s+\/100yd/);
  });

  it('opens the swim sheet for a yard pace and the run sheet for a mile pace', async () => {
    await initialiseI18n('en-AU');

    expect(await sheet(paceInsight('/100yd', '1:52', '1:48'))).toMatch(/critical swim speed/i);
    expect(await sheet(paceInsight('/mi', '8:56', '8:30'))).not.toMatch(/swim/i);
  });
});

vaultDescribe('the eFTP milestone summary', () => {
  /**
   * Scenario: the eFTP sheet says where the estimate comes from. In a library with no intervals.icu
   * rows the estimate is Veloq's, so the sheet names Veloq.
   *
   * Expected behaviour: the sentence credits Veloq without an intervals.icu library, and intervals.icu
   * with one.
   */
  const powerInsight = {
    id: 'milestone',
    supportingData: {
      dataPoints: [
        { label: 'Now', value: 250, unit: 'W' },
        { label: 'Before', value: 240, unit: 'W' },
        { label: 'Change', value: '+10', unit: 'W' },
      ],
    },
  } as unknown as Insight;

  afterEach(() => {
    mockOrigin = { intervals: true, garmin: false };
  });

  it('names Veloq as the estimate in a library with no intervals.icu rows', async () => {
    await initialiseI18n('en-GB');
    mockOrigin = { intervals: false, garmin: true };
    const view = await render(<FitnessMilestoneContent insight={powerInsight} />);

    expect(view.queryByText(i18n.t('insights.milestoneSheet.powerSummaryVeloq'))).toBeTruthy();
    expect(view.queryByText(i18n.t('insights.milestoneSheet.powerSummary'))).toBeNull();
  });

  it('keeps the intervals.icu estimate in a library with an intervals.icu account', async () => {
    await initialiseI18n('en-GB');
    mockOrigin = { intervals: true, garmin: false };
    const view = await render(<FitnessMilestoneContent insight={powerInsight} />);

    expect(view.queryByText(i18n.t('insights.milestoneSheet.powerSummary'))).toBeTruthy();
    expect(view.queryByText(i18n.t('insights.milestoneSheet.powerSummaryVeloq'))).toBeNull();
  });
});
