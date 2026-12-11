/**
 * Scenario: the aerobic efficiency sheet printed its trend slope as
 * '-12.3457' and its chart ticks as bare five-digit numbers, so neither said
 * it was heart rate times pace, nor that the slope is per day.
 *
 * Expected behaviour: the series and the slope carry the unit of the formula
 * the method states, and the slope is as precise as its size needs.
 */

import { EfficiencyDirection, type EfficiencyTrend } from 'veloqrs';

import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { formatSeriesValue } from '@/features/insights/components/InsightHistoryChart';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import type { FtpTrend, PaceTrend } from '@/features/insights/types';
import { verdictRung } from '@/shared/format/trend';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

const NOW = 1_700_000_000_000;
const t = (key: string) => (key === 'units.bpmSecondsPerKm' ? 'bpm·s/km' : key);

const trend = {
  sectionId: 'quarry-loop',
  sectionName: 'Quarry Loop',
  sportType: 'Run',
  points: [45200, 44900, 44400, 44100, 44000, 43800].map((hrPaceRatio, i) => ({
    date: 1_690_000_000 + i * 7 * 86_400,
    paceSecsPerKm: 300,
    avgHr: hrPaceRatio / 300,
    hrPaceRatio,
  })),
  trendSlope: -12.345678,
  direction: EfficiencyDirection.Improving,
  hrChangeBpm: -4.6,
  effortCount: 5,
} as EfficiencyTrend;

function insight() {
  const [card] = generateEfficiencyTrendInsights([trend], NOW, t);
  if (!card) throw new Error('no efficiency card');
  return card;
}

vaultDescribe('efficiencyTrendUnits', () => {
  describe('the aerobic efficiency sheet', () => {
    it('gives the slope the unit of heart rate times pace per day', () => {
      const slope = insight().supportingData?.dataPoints?.find(
        (point) => point.label === 'insights.data.trendSlope'
      );

      expect(slope).toMatchObject({ value: '-12.3', unit: 'bpm·s/km/d' });
    });

    it('names the unit of the series it draws', () => {
      const history = insight().supportingData?.history;
      const series = history && 'series' in history ? history.series[0] : undefined;

      expect(series?.unit).toBe('bpm·s/km');
    });
  });

  describe('a supporting series value', () => {
    it('carries the series unit when it has one', () => {
      expect(formatSeriesValue(44100, 0, 'bpm·s/km')).toBe('44,100 bpm·s/km');
    });

    it('prints bare when the series has none', () => {
      expect(formatSeriesValue(3.5, 1, undefined)).toBe('3.5');
    });
  });

  describe('the slope precision', () => {
    function slopeOf(trendSlope: number) {
      const [card] = generateEfficiencyTrendInsights([{ ...trend, trendSlope }], NOW, t);
      return card?.supportingData?.dataPoints?.find(
        (point) => point.label === 'insights.data.trendSlope'
      )?.value;
    }

    it('never prints exponent notation for a large or a vanishing slope', () => {
      expect(slopeOf(-1234.5)).toBe('-1230');
      expect(slopeOf(0.00000012)).toBe('0');
    });
  });
});

describe('milestoneIconToneFollowsVerdict', () => {
  // Scenario: a falling eFTP, a falling critical speed or a worsening efficiency
  // trend drew a neutral icon while its sheet drew the verdict's red arrow.
  //
  // Expected behaviour: the icon tone is the rung of the verdict the insight carries.

  const NOW = 1_700_000_000_000;

  const t = (key: string) => key;

  const ftp = (over: Partial<FtpTrend>): FtpTrend => ({
    latestFtp: 150,
    previousFtp: 170,
    deltaWatts: -20,
    latestDate: NOW,
    previousDate: NOW,
    sampleCount: 20,
    ...over,
  });

  const pace = (over: Partial<PaceTrend>): PaceTrend => ({
    latestPace: 3.0,
    previousPace: 3.5,
    latestPaceMetricText: '5:33',
    latestPaceImperialText: '8:56',
    previousPaceMetricText: '4:46',
    previousPaceImperialText: '7:40',
    gainPercent: -14,
    deltaSeconds: -30,
    latestDate: NOW,
    previousDate: NOW,
    sampleCount: 10,
    ...over,
  });

  const point = { date: 1, paceSecsPerKm: 240, avgHr: 150, hrPaceRatio: 0.6 };

  function efficiency(direction: number): EfficiencyTrend {
    return {
      sectionId: 'sec-1',
      sectionName: 'Church Hill',
      sportType: 'Run',
      points: [point, point, point, point],
      trendSlope: direction === 2 ? 0.0004 : -0.0004,
      direction,
      hrChangeBpm: direction === 2 ? 6 : -6,
      effortCount: 8,
    } as EfficiencyTrend;
  }

  describe('icon tone follows the verdict', () => {
    it.each([
      ['a falling eFTP', () => generateFitnessMilestoneInsights(ftp({}), null, null, NOW, t)],
      [
        'a rising eFTP',
        () =>
          generateFitnessMilestoneInsights(
            ftp({ latestFtp: 190, previousFtp: 170, deltaWatts: 20 }),
            null,
            null,
            NOW,
            t
          ),
      ],
      [
        'a falling critical speed',
        () => generateFitnessMilestoneInsights(null, pace({}), null, NOW, t),
      ],
      ['a worsening efficiency', () => generateEfficiencyTrendInsights([efficiency(2)], NOW, t)],
      ['an improving efficiency', () => generateEfficiencyTrendInsights([efficiency(0)], NOW, t)],
    ])('%s', (_name, build) => {
      const [insight] = build();
      const verdict = insight.supportingData?.trend?.verdict;

      expect(verdict).toBeDefined();
      if (verdict === 'declined') expect(insight.iconTone).toBe(verdictRung(verdict));
      else expect(insight.iconTone).not.toBe('neutral');
    });
  });
});
