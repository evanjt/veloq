// Mock split: @/i18n is the real instance, where the main file mocks it to return keys
import React from 'react';
import { act, render, renderHook, screen } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { SummaryCard, type SummaryCardProps } from '@/features/home/components/SummaryCard';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import {
  useDashboardPreferences,
  type MetricId,
} from '@/features/settings/stores/summaryCardPreferences';
import { summaryCardBundle } from '../__shared__/summaryCardBundle';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
jest.mock('@/features/stats', () => ({ usePaceCurve: () => ({ data: undefined }) }));
jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});
const DEFAULTS = useDashboardPreferences.getState().summaryCard;
afterEach(() => useDashboardPreferences.setState({ summaryCard: DEFAULTS }));

const ARROWS = /[↑↓→▲▼]/;

async function cardData(card: Parameters<typeof useSummaryCardData>[0]) {
  const { result } = await renderHook(() => useSummaryCardData(card, { awaitPrecomputed: true }));
  return result.current;
}

/** The card defers its sparklines until the first frame's interactions finish. */
async function renderCard(props: SummaryCardProps) {
  const tree = await render(<SummaryCard {...props} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return tree;
}

/** Screen reader names: the judgement in words, no arrow. */
describe('SummaryCard spoken trend', () => {
  /** Midnight UTC on 8 October 2026, the way the engine dates a wellness day. */
  const OCT_8 = 1_791_417_600;
  /** The bundle the engine hands the card, with the trend glyphs it judged and their baselines. */
  function bundle(overrides: Record<string, unknown> = {}) {
    return {
      wellness: {
        fitness: 42,
        fitnessTrend: '↑',
        fitnessPrevious: 40,
        fitnessPreviousDate: OCT_8,
        form: -3,
        hrv: 61,
        hrvTrend: '↓',
        hrvPrevious: 66,
        hrvPreviousDate: OCT_8,
        rhr: 52,
        rhrTrend: '↓',
        rhrPrevious: 49,
        rhrPreviousDate: OCT_8,
      },
      currentWeek: { count: 4, totalDuration: 4 * 3600 + 6 * 60 },
      prevWeek: { count: 4, totalDuration: 4 * 3600 },
      weekHoursTrend: '→',
      weekCountTrend: '→',
      ftpTrend: { latestFtp: null, previousFtp: null },
      // 3.57 m/s is 4:40 per kilometre, faster than the 3.45 m/s before, so the
      // engine drew '↑'.
      runPaceTrend: {
        latestPace: 3.57,
        previousPace: 3.45,
        previousDate: OCT_8,
        glyph: '↑',
        latestPaceMetricText: '4:40',
        latestPaceImperialText: '7:30',
        latestPaceMetricParts: { minutes: 4, seconds: 40 },
        latestPaceImperialParts: { minutes: 7, seconds: 30 },
        previousPaceMetricParts: { minutes: 4, seconds: 55 },
        previousPaceImperialParts: { minutes: 7, seconds: 55 },
      },
      swimPaceTrend: {},
      ...overrides,
    };
  }

  async function renderFromHook(
    heroMetric: 'fitness' | 'hrv',
    supportingMetrics: MetricId[],
    extra: Partial<SummaryCardProps> = {}
  ) {
    useDashboardPreferences.setState({
      summaryCard: { ...DEFAULTS, heroMetric, supportingMetrics, showSparkline: false },
    });
    const { result } = await renderHook(() =>
      useSummaryCardData(bundle() as never, { awaitPrecomputed: true })
    );
    const tree = await render(<SummaryCard {...result.current} showSparkline={false} {...extra} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return tree;
  }

  function metricLabel(index: number): string {
    return screen.getByTestId(`summary-card-metric-${index}`).props.accessibilityLabel;
  }

  describe('the summary card trend for a screen reader', () => {
    it('names a faster threshold pace as improved, in words, with no arrow', async () => {
      await renderFromHook('fitness', ['thresholdPace']);

      const label = metricLabel(0);
      expect(label).toContain('improved');
      expect(label).toContain('4 minutes 40 seconds per kilometre');
      expect(label).toContain('4 minutes 55 seconds per kilometre');
      expect(label).not.toMatch(ARROWS);
      expect(label).not.toMatch(/\d:\d\d/);
    });

    vaultIt('names a resting heart rate that rose as declined, by its spoken name', async () => {
      await renderFromHook('fitness', ['rhr']);

      const label = metricLabel(0);
      expect(label).toBe('Resting heart rate 52, declined. Compared with 49 on 8 Oct');
    });

    vaultIt(
      'says the week hours and the week before in words, and a flat week as steady',
      async () => {
        await renderFromHook('fitness', ['weekHours', 'weekCount']);

        expect(metricLabel(0)).toBe(
          'Week 4 hours 6 minutes, steady. Compared with 4 hours at this point last week'
        );
        expect(metricLabel(1)).not.toContain('#');
      }
    );

    vaultIt('names the hero trend with its judgement', async () => {
      await renderFromHook('fitness', [], { onHeroPress: () => {} });

      const hero = screen.getByLabelText(/^Fitness/);
      expect(hero.props.accessibilityLabel).toBe('Fitness 42, improved. Compared with 40 on 8 Oct');
    });

    vaultIt('names the HRV hero by its spoken name', async () => {
      await renderFromHook('hrv', []);

      const hero = screen.getByLabelText(/^Heart rate variability/);
      expect(hero.props.accessibilityLabel).toBe(
        'Heart rate variability 61, declined. Compared with 66 on 8 Oct'
      );
    });
  });
});

vaultDescribe('SummaryCard supporting row keys', () => {
  const DAY = 86_400;
  const OCT_8 = 1_791_417_600;
  const CARD = summaryCardBundle({
    wellness: {
      fitness: 62,
      fitnessTrend: '↑',
      fitnessPrevious: 60,
      fitnessPreviousDate: OCT_8,
      form: 10,
      formTrend: '↓',
      formPrevious: 14,
      formPreviousDate: OCT_8,
      hrv: 52,
      hrvTrend: '↑',
      hrvPrevious: 48,
      hrvPreviousDate: OCT_8,
      rhr: 47,
      rhrTrend: '↑',
      rhrPrevious: 50,
      rhrPreviousDate: OCT_8,
      weight: 71.2,
      weightTrend: '↓',
      weightPrevious: 72,
      weightPreviousDate: OCT_8 - 6 * DAY,
    },
    currentWeek: { count: 4, totalDuration: 7200 },
    prevWeek: { count: 2, totalDuration: 3600 },
    weekHoursTrend: '↑',
    weekCountTrend: '↑',
    ftpTrend: { latestFtp: 250, previousFtp: 240, previousDate: OCT_8 - 30 * DAY, glyph: '↑' },
    runPaceTrend: {},
    swimPaceTrend: {},
  });
  describe('the supporting row', () => {
    it('renders two tiles with one label and no duplicate-key warning', async () => {
      useDashboardPreferences.setState({
        summaryCard: {
          ...DEFAULTS,
          heroMetric: 'fitness',
          showSparkline: false,
          supportingMetrics: ['form', 'ftp'],
        },
      });
      const data = await cardData(CARD);
      const sameLabel = data.supportingMetrics.map((metric) => ({
        ...metric,
        label: 'Shared label',
      }));

      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      let tree: Awaited<ReturnType<typeof renderCard>>;
      let keyWarnings: unknown[][];
      try {
        tree = await renderCard({ ...data, supportingMetrics: sameLabel });
        keyWarnings = error.mock.calls.filter((args) => String(args[0]).includes('same key'));
      } finally {
        error.mockRestore();
      }

      expect(keyWarnings).toEqual([]);
      expect(tree.getByTestId('summary-card-metric-1')).toBeTruthy();
    });
  });
});

describe('SummaryCard trend baseline', () => {
  const DAY = 86_400;
  /** Midnight UTC on 8 October 2026, the way the engine dates a wellness day. */
  const OCT_8 = 1_791_417_600;
  const CARD = summaryCardBundle({
    wellness: {
      fitness: 62,
      fitnessTrend: '↑',
      fitnessPrevious: 60,
      fitnessPreviousDate: OCT_8,
      form: 10,
      formText: '+10',
      formPreviousText: '+14',
      formTrend: '↓',
      formPrevious: 14,
      formPreviousDate: OCT_8,
      hrv: 52,
      hrvTrend: '↑',
      hrvPrevious: 48,
      hrvPreviousDate: OCT_8,
      rhr: 47,
      // Resting heart rate fell, which the engine judged an improvement.
      rhrTrend: '↑',
      rhrPrevious: 50,
      rhrPreviousDate: OCT_8,
      weight: 71.2,
      weightTrend: '↓',
      weightPrevious: 72,
      weightPreviousDate: OCT_8 - 6 * DAY,
    },
    currentWeek: { count: 4, totalDuration: 7200 },
    prevWeek: { count: 2, totalDuration: 3600 },
    weekHoursTrend: '↑',
    weekCountTrend: '↑',
    ftpTrend: { latestFtp: 250, previousFtp: 240, previousDate: OCT_8 - 30 * DAY, glyph: '↑' },
    runPaceTrend: {},
    swimPaceTrend: {},
  });
  type Card = typeof CARD;

  function showing(heroMetric: 'fitness' | 'form' | 'hrv', supportingMetrics: MetricId[]) {
    useDashboardPreferences.setState({
      summaryCard: { ...DEFAULTS, heroMetric, showSparkline: false, supportingMetrics },
    });
  }
  describe('a supporting metric label', () => {
    vaultIt('names the earlier HRV reading and the day it was read', async () => {
      showing('fitness', ['hrv']);

      const tree = await renderCard(await cardData(CARD));

      expect(tree.getByTestId('summary-card-metric-0').props.accessibilityLabel).toBe(
        'Heart rate variability 52, improved. Compared with 48 on 8 Oct'
      );
    });

    vaultIt('says improved for a resting heart rate that fell', async () => {
      showing('fitness', ['rhr']);

      expect((await cardData(CARD)).supportingMetrics[0].accessibilityLabel).toBe(
        'Resting heart rate 47, improved. Compared with 50 on 8 Oct'
      );
    });

    vaultIt(
      'says which way weight went, in the athlete units, against the week before',
      async () => {
        showing('fitness', ['weight']);

        expect((await cardData(CARD)).supportingMetrics[0].accessibilityLabel).toBe(
          'Weight 71.2kg, falling. Compared with 72kg on 2 Oct'
        );
      }
    );

    vaultIt('compares the week with the same part of the week before', async () => {
      showing('fitness', ['weekHours', 'weekCount']);

      const [hours, count] = (await cardData(CARD)).supportingMetrics;

      expect(hours.accessibilityLabel).toBe(
        'Week 2 hours, improved. Compared with 1 hour at this point last week'
      );
      expect(count.accessibilityLabel).toBe(
        'Activities 4, improved. Compared with 2 at this point last week'
      );
    });

    vaultIt('names the eFTP estimate the step was measured from', async () => {
      showing('fitness', ['ftp']);

      expect((await cardData(CARD)).supportingMetrics[0].accessibilityLabel).toBe(
        'eFTP 250, improved. Compared with 240 on 8 Sept'
      );
    });

    vaultIt('states only the value when the engine named no baseline', async () => {
      showing('fitness', ['hrv']);
      const card = {
        ...CARD,
        wellness: { ...CARD.wellness, hrvPrevious: undefined, hrvPreviousDate: undefined },
      } as unknown as Card;

      expect((await cardData(card)).supportingMetrics[0].accessibilityLabel).toBe(
        'Heart rate variability 52'
      );
    });

    vaultIt('states only the value when there is no arrow to explain', async () => {
      showing('fitness', ['hrv']);
      const card = {
        ...CARD,
        wellness: { ...CARD.wellness, hrvTrend: undefined },
      } as unknown as Card;

      expect((await cardData(card)).supportingMetrics[0].accessibilityLabel).toBe(
        'Heart rate variability 52'
      );
    });

    vaultIt('speaks the name alone, never the dash, for a metric with no reading', async () => {
      showing('fitness', ['ftp']);
      const card = { ...CARD, ftpTrend: {} } as unknown as Card;

      const tree = await renderCard(await cardData(card));

      expect(tree.getByTestId('summary-card-metric-0').props.accessibilityLabel).toBe('eFTP');
    });
  });

  describe('the hero label', () => {
    vaultIt('names the earlier reading when the hero is a number and its arrow', async () => {
      showing('form', []);

      const tree = await renderCard(await cardData(CARD));

      expect(tree.getByLabelText('Form +10, falling. Compared with +14 on 8 Oct')).toBeTruthy();
    });
  });

  describe('the arrows the card draws', () => {
    it('are the week and FTP arrows the engine judged, not a second judgement', async () => {
      showing('fitness', ['weekHours', 'weekCount', 'ftp']);
      // Each of these moves is past its deadband on the raw numbers, so an arrow
      // re-judged here would differ from the one the engine sent.
      const card = { ...CARD, weekHoursTrend: '→', weekCountTrend: '↓' } as Card;
      card.ftpTrend = { ...CARD.ftpTrend, glyph: '→' };

      const trends = (await cardData(card)).supportingMetrics.map((m) => m.trend);

      expect(trends).toEqual(['→', '↓', '→']);
    });

    it('draws no week or FTP arrow the engine did not send', async () => {
      showing('fitness', ['weekHours', 'weekCount', 'ftp']);
      const card = {
        ...CARD,
        weekHoursTrend: undefined,
        weekCountTrend: undefined,
        ftpTrend: { latestFtp: 250 },
      } as unknown as Card;

      const trends = (await cardData(card)).supportingMetrics.map((m) => m.trend);

      expect(trends).toEqual([undefined, undefined, undefined]);
    });
  });
});
