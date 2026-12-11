/**
 * Scenario: five weekly efforts at a constant 150 bpm, run at 340, 330, 320,
 * 310 and 300 s/km. The engine's ratio (heart rate times pace) falls and its
 * trend is improving, but the athlete's heart rate never moved.
 *
 * Expected behaviour: neither the insight card nor the section page says heart
 * rate fell. The figure is named as modelled.
 */

import { resolvedLocale } from '../i18n/resolvedLocale';
import React from 'react';
import { render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import type { EfficiencyTrend } from 'veloqrs';

import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { SectionEfficiencyCard } from '@/features/routes/components/section/SectionEfficiencyCard';
import enGB from '@/i18n/locales/en-GB.json';
import type { Insight } from '@/features/insights/types';
import { SUPPORTED_LOCALES } from '@/i18n/types';

const enAU = resolvedLocale('en-AU');
const enUS = resolvedLocale('en-US');

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-native-iap', () => ({
  useIAP: () => ({}),
  ErrorCode: {},
}));

let mockT: (key: string, params?: Record<string, unknown>) => string = (key) => key;

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => mockT(key, params),
  }),
}));

const MOCK_PACES = [340, 330, 320, 310, 300];

function mockConstantHeartRateTrend(): EfficiencyTrend {
  return {
    sectionId: 'sec-1',
    sectionName: 'Church Hill',
    sportType: 'Run',
    points: MOCK_PACES.map((pace, i) => ({
      date: 1_700_000_000 + i * 7 * 86_400,
      paceSecsPerKm: pace,
      avgHr: 150,
      hrPaceRatio: 150 * pace,
    })),
    trendSlope: -214,
    direction: 0,
    hrChangeBpm: -18.75,
    effortCount: 5,
  } as EfficiencyTrend;
}

const CLAIMS_HEART_RATE_FELL =
  /(hr|heart rate)[^.]*(trending down|dropped|lower|fell|falling|down)|(lower|dropped)[^.]*(hr|heart rate)/i;

describe.each([
  ['en-AU', enAU],
  ['en-GB', enGB],
  ['en-US', enUS],
])('%s copy', (lng, resource) => {
  beforeAll(async () => {
    const instance = createInstance();
    await instance.init({
      lng,
      resources: { [lng]: { translation: resource } },
      interpolation: { escapeValue: false },
    });
    const translate = instance.t as unknown as (key: string, params?: object) => string;
    mockT = (key, params) => translate(key, params);
  });

  it('does not say on the insight card that heart rate fell', () => {
    const [insight] = generateEfficiencyTrendInsights(
      [mockConstantHeartRateTrend()],
      1_700_000_000_000,
      (key, params) => mockT(key, params)
    );

    expect(insight.title).not.toMatch(CLAIMS_HEART_RATE_FELL);
    expect(insight.subtitle).not.toMatch(CLAIMS_HEART_RATE_FELL);
    expect(insight.body).not.toMatch(CLAIMS_HEART_RATE_FELL);
    expect(insight.body).toMatch(/modelled|modeled/i);
    const row = insight.supportingData?.dataPoints?.find((p) => p.key === 'hrChange');
    expect(row?.label).toMatch(/modelled|modeled/i);
  });

  it('does not say on the section page that heart rate fell', async () => {
    const { getByTestId } = await render(
      <SectionEfficiencyCard trend={mockConstantHeartRateTrend()} isDark={false} />
    );
    const detail = String(getByTestId('section-efficiency-detail').props.children);

    expect(detail).not.toMatch(/heart rate -?\d+ bpm at the same pace/i);
    expect(detail).toMatch(/modelled|modeled/i);
  });
});

const PACES = [300, 295, 290, 285, 282, 280];

function improvingTrend(): EfficiencyTrend {
  return {
    sectionId: 'sec-1',
    sectionName: 'River Loop',
    sportType: 'Run',
    points: PACES.map((pace, i) => ({
      date: 1_700_000_000 + i * 7 * 86_400,
      paceSecsPerKm: pace,
      avgHr: 150,
      hrPaceRatio: 150 * pace,
    })),
    trendSlope: -107,
    direction: 0,
    hrChangeBpm: -9.4,
    effortCount: 5,
  } as EfficiencyTrend;
}

function seriesHistory(insight: Insight | undefined) {
  const history = insight?.supportingData?.history;
  if (history?.kind !== 'sparkline') throw new Error('expected a sparkline');
  return history;
}

describe('efficiencyLabelsNameOneQuantity', () => {
  // Scenario: the engine's efficiency series is average heart rate multiplied by
  // pace in seconds per km. The chart label and the section caption called it
  // heart rate per unit of pace, the inverse, while the formula said times.
  //
  // Expected behaviour: in every locale the series label, the section caption and
  // the formula name the one quantity, and the chart prints its scale in a unit.

  describe.each(SUPPORTED_LOCALES)('%s', (lng) => {
    beforeAll(async () => {
      const instance = createInstance();
      await instance.init({
        lng,
        resources: { [lng]: { translation: resolvedLocale(lng) } },
        interpolation: { escapeValue: false },
      });
      const translate = instance.t as unknown as (key: string, params?: object) => string;
      mockT = (key, params) => translate(key, params);
    });

    function quantity() {
      const name = mockT('insights.efficiencyTrend.quantity');
      expect(name).not.toBe('insights.efficiencyTrend.quantity');
      return name;
    }

    it('names the same quantity in the series label and the formula', () => {
      const [insight] = generateEfficiencyTrendInsights([improvingTrend()], 0, (key, params) =>
        mockT(key, params)
      );
      const label = seriesHistory(insight).series[0]?.label;

      expect(label).toContain(quantity());
      expect(insight?.methodology?.formula).toContain(quantity());
    });

    it('prints the series values in the quantity unit', () => {
      const [insight] = generateEfficiencyTrendInsights([improvingTrend()], 0, (key, params) =>
        mockT(key, params)
      );
      const unit = mockT('units.bpmSecondsPerKm');
      const format = seriesHistory(insight).series[0]?.format;

      expect([150 * 300, 150 * 280].map((value) => format?.(value))).toEqual([
        `${150 * 300} ${unit}`,
        `${150 * 280} ${unit}`,
      ]);
    });

    it('names the same quantity in the section caption', async () => {
      const { getByTestId } = await render(
        <SectionEfficiencyCard trend={improvingTrend()} isDark={false} />
      );

      expect(String(getByTestId('section-efficiency-caption').props.children)).toContain(
        quantity()
      );
    });
  });

  it('does not call heart rate times pace a rate per unit of pace', async () => {
    const instance = createInstance();
    await instance.init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
      interpolation: { escapeValue: false },
    });
    const t = instance.t as unknown as (key: string, params?: Record<string, unknown>) => string;
    const [insight] = generateEfficiencyTrendInsights([improvingTrend()], 0, t);

    expect(seriesHistory(insight).series[0]?.label).not.toMatch(/per unit of pace/i);
    expect(insight?.methodology?.formula).not.toMatch(/per unit of pace/i);
  });
});
