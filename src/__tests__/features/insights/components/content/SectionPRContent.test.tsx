import React from 'react';
import { router } from 'expo-router';
import { fireEvent, render } from '@testing-library/react-native';
import { CurveChart } from '@/shared/charts';
import { SectionPRContent } from '@/features/insights/components/content/SectionPRContent';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import { SectionTrendContent } from '@/features/insights/components/content/SectionTrendContent';
import RouteOverlaySheet from '@/app/sheets/route-overlay';
import { openSheet } from '@/shared/app/sheetRequest';
import type { Insight } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import type { SectionPerformanceRecord } from '@/features/routes/hooks/useSectionPerformances';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => `t(${key})` }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, values?: Record<string, unknown>) => `${key}:${JSON.stringify(values)}`,
      }),
    }),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn() }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(),
      ImpactFeedbackStyle: { Medium: 'medium' },
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: jest.fn(), back: jest.fn() },
      useLocalSearchParams: () => mockSheetParams,
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('@/features/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity', [
    () => ({
      ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
      SkylineBar: () => null,
    }),
    () => jest.requireActual('@/features/activity'),
  ])
);

jest.mock('react-native-body-highlighter', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-body-highlighter', [
    () => ({
      ...jest.requireActual('react-native-body-highlighter'),
      __esModule: true,
      default: () => null,
    }),
    () => jest.requireActual('react-native-body-highlighter'),
  ])
);

jest.mock('@/shared/native/useSectionDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSectionDetail', [
    () => ({ useSectionDetail: jest.fn() }),
  ])
);

jest.mock('@/features/routes/hooks/useEngine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/hooks/useEngine', [
    () => ({
      useGroupSummaries: jest.fn(),
    }),
    () => jest.requireActual('@/features/routes/hooks/useEngine'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionSheetReads', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionSheetReads',
    [
      () => ({
        useSectionSheetReads: jest.fn(),
      }),
      () => jest.requireActual('@/features/routes/hooks/useSectionSheetReads'),
      () => ({
        useSectionSheetReads: () => ({
          records: [],
          bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
          isLoading: false,
        }),
      }),
      () => ({
        useSectionSheetReads: () => ({
          records: mockRecords,
          bests: { forward: mockRecords[0], reverse: null, forwardIsPr: true, reverseIsPr: false },
          isLoading: false,
        }),
      }),
    ]
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false, colors: jest.requireActual('@/theme').colors }),
      useMetricSystem: () => true,
      useAthlete: () => ({ data: null }),
    }),
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes',
    [
      () => jest.requireActual('@/features/routes'),
      () => ({
        useSectionSheetReads: () => ({
          records: [],
          bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
          isLoading: false,
        }),
      }),
    ],
    1
  )
);

const mockSheetParams: { request?: string } = {};

const lockFailed = { tag: 'Database', inner: { msg: 'poisoned' } };

const mockRetrySection = jest.fn();

const mockRefetchStreams = jest.fn();

const { useSectionSheetReads: mockReads } = jest.requireMock(
  '@/features/routes/hooks/useSectionSheetReads'
) as { useSectionSheetReads: jest.Mock };

function sheetReads(overrides: {
  isLoading?: boolean;
  sectionError?: unknown;
  streamsError?: string;
}) {
  return {
    records: [],
    bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
    isLoading: false,
    sectionError: undefined,
    retrySection: mockRetrySection,
    streamsError: undefined,
    refetchStreams: mockRefetchStreams,
    ...overrides,
  };
}

const engineHooks = {
  ...(jest.requireMock('@/shared/native/useSectionDetail') as { useSectionDetail: jest.Mock }),
  ...(jest.requireMock('@/features/routes/hooks/useEngine') as {
    useGroupSummaries: jest.Mock;
  }),
};

function insight(category: 'section_pr' | 'section_trend' | 'stale_pr'): Insight {
  return {
    id: 'i1',
    category,
    priority: 1,
    title: 'Section',
    icon: 'trophy-outline',
    iconTone: 'record',
    timestamp: 0,
    isNew: false,
    supportingData: {
      sections: [{ sectionId: 's1', sectionName: 'Hill', bestTime: 300, trend: 0 }],
      stalePrSections: [
        {
          sectionId: 's1',
          sectionName: 'Hill',
          name: 'Hill',
          visited: '',
          traversalCount: 2,
          summary: '',
          fitness: { label: 'eFTP', points: [] },
          efforts: { label: 'efforts', points: [] },
          prDate: 0,
          range: { from: 0, to: 0 },
          gapLabel: '',
          sectionTarget: '/section/s1',
        },
      ],
    },
  } as unknown as Insight;
}

function insightInsightSheetSport(
  category: 'section_pr' | 'section_trend',
  sportType?: string
): Insight {
  return {
    id: 'i1',
    category,
    priority: 1,
    title: 'Section 6',
    icon: 'trophy-outline',
    iconTone: 'record',
    timestamp: 0,
    isNew: false,
    supportingData: {
      sections: [
        {
          sectionId: 'auto1',
          sectionName: 'Shared Climb',
          bestTime: 300,
          sportType,
          trend: 0,
        },
      ],
    },
  } as Insight;
}

function record(id: string, bestTime: number, day: number): SectionPerformanceRecord {
  return {
    activityId: id,
    activityName: id,
    activityDate: new Date(Date.UTC(2026, 8, day)),
    laps: [],
    lapCount: 1,
    bestTime,
    bestPace: 5,
    bestPaceText: null,
    bestForwardTime: bestTime,
    bestReverseTime: null,
    bestEstimated: false,
    avgTime: bestTime,
    avgPaceText: null,
    avgPace: 5,
    direction: 'same',
    sectionDistance: 1500,
  };
}

const mockRecords = [
  record('a', 300, 1),
  record('b', 312, 3),
  record('c', 330, 5),
  record('d', 345, 7),
  record('e', 360, 9),
];

afterAll(settleVariants);

describe('SectionPRContent', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-haptics', 0);
    useVariant('expo-router', 0);
    useVariant('@/features/activity', 0);
    useVariant('react-native-body-highlighter', 0);
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/features/routes/hooks/useEngine', 0);
    useVariant('@/features/routes/hooks/useSectionSheetReads', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/routes', 0);
  });

  describe('engineReadFailureConsumers', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-haptics', 0);
      useVariant('expo-router', 0);
      useVariant('@/features/activity', 0);
      useVariant('react-native-body-highlighter', 0);
      useVariant('@/shared/native/useSectionDetail', 0);
      useVariant('@/features/routes/hooks/useEngine', 0);
      useVariant('@/features/routes/hooks/useSectionSheetReads', 0);
      useVariant('@/shared/app', 0);
    });

    /**
     * Scenario: the engine throws a tagged failure while a surface reads a section
     * or a route group list.
     *
     * Expected behaviour: the surface shows the failure's message rather than the
     * empty or not-found state it draws for a read that answered nothing.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      mockReads.mockReturnValue(sheetReads({ sectionError: lockFailed }));
      engineHooks.useSectionDetail.mockReturnValue({
        section: null,
        error: lockFailed,
        retry: mockRetrySection,
      });
      engineHooks.useGroupSummaries.mockReturnValue({
        totalCount: 0,
        summaries: [],
        error: lockFailed,
      });
    });

    describe('insight sheets', () => {
      it('SectionPRContent shows the failure rather than an empty sheet', async () => {
        const { getByTestId } = await render(<SectionPRContent insight={insight('section_pr')} />);
        expect(getByTestId('section-read-failure')).toHaveTextContent(/engine\.failure\.database/);
        await fireEvent.press(getByTestId('section-read-failure-retry'));
        expect(mockRetrySection).toHaveBeenCalledTimes(1);
      });

      it('StalePRContent shows the failure where the map would be', async () => {
        const { getByTestId } = await render(<StalePRContent insight={insight('stale_pr')} />);
        expect(getByTestId('section-read-failure')).toHaveTextContent(/engine\.failure\.database/);
        expect(getByTestId('section-read-failure-retry')).toBeTruthy();
      });

      it('an opened trend row shows the failure instead of the no-efforts line', async () => {
        const { getByTestId, queryByText } = await render(
          <SectionTrendContent insight={insight('section_trend')} />
        );
        await fireEvent.press(getByTestId('section-trend-toggle-s1'));
        expect(getByTestId('section-read-failure')).toBeTruthy();
        expect(queryByText('insights.sectionTrendSheet.noEfforts')).toBeNull();
      });
    });

    /// Scenario: the section reads, but reading or requesting its time streams
    /// throws. The sync settles failed and the cards drew a spinner for good.
    ///
    /// Expected behaviour: each card shows the failure with a Retry that asks again.

    describe('insight sheets whose time streams failed', () => {
      beforeEach(() => {
        mockReads.mockReturnValue(sheetReads({ streamsError: 'Failed to load activity streams' }));
      });

      it('SectionPRContent shows a retry in place of the timeline', async () => {
        const { getByTestId, getByText } = await render(
          <SectionPRContent insight={insight('section_pr')} />
        );
        expect(getByTestId('section-stream-failure')).toBeTruthy();
        await fireEvent.press(getByText('common.retry'));
        expect(mockRefetchStreams).toHaveBeenCalledTimes(1);
      });

      it('an opened trend row shows a retry instead of the no-efforts line', async () => {
        const { getByTestId, getByText, queryByText } = await render(
          <SectionTrendContent insight={insight('section_trend')} />
        );
        await fireEvent.press(getByTestId('section-trend-toggle-s1'));
        expect(getByTestId('section-stream-failure')).toBeTruthy();
        expect(queryByText('insights.sectionTrendSheet.noEfforts')).toBeNull();
        await fireEvent.press(getByText('common.retry'));
        expect(mockRefetchStreams).toHaveBeenCalledTimes(1);
      });
    });

    describe('RouteOverlaySheet', () => {
      it('shows the failure instead of "no saved routes"', async () => {
        openSheet('sheets/route-overlay', { activityType: 'Ride', selectedRouteId: null });
        mockSheetParams.request = (router.push as jest.Mock).mock.calls.at(-1)[0].params.request;
        const { getByTestId, queryByText } = await render(<RouteOverlaySheet />);
        expect(getByTestId('route-groups-failure').props.children).toBe('engine.failure.database');
        expect(queryByText('No saved routes for this sport yet.')).toBeNull();
      });
    });
  });

  describe('insightSheetSport', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-native-iap', 0);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/native/engine', 1);
      useVariant('expo-haptics', 1);
      useVariant('expo-router', 1);
      useVariant('@/features/activity', 1);
      useVariant('react-native-body-highlighter', 1);
      useVariant('@/features/routes/hooks/useEngine', 1);
      useVariant('@/shared/app', 1);
    });

    /**
     * Scenario: a section ridden thirty times at six minutes and run twice at
     * eighteen. A ride PR card opened on a timeline carrying the two run efforts,
     * "32 efforts" and "Faster than 100% of efforts", because the sheet re-read
     * the section's performances with no sport at all.
     *
     * Expected behaviour: both sheets read the performances of the sport the card
     * was raised for, which the row now carries.
     */

    /** The sport the sheet last asked the performance read for. */

    describe('an insight sheet', () => {
      const read = () =>
        (jest.requireMock('veloqrs') as { sections: { getSectionDetailPerformance: jest.Mock } })
          .sections.getSectionDetailPerformance;
      /** The arguments of the last performance read: section, range and sport. */
      const lastRead = () => read().mock.calls.at(-1)?.slice(0, 3);

      beforeAll(() => {
        useVariant('@/features/routes/hooks/useSectionSheetReads', 1);
      });

      beforeEach(() => read().mockClear());

      it('reads the PR sport the record was set in over all time', async () => {
        await render(<SectionPRContent insight={insightInsightSheetSport('section_pr', 'Run')} />);
        expect(lastRead()).toEqual(['auto1', 0, 'Run']);
      });

      it('reads the trend sport the accordion row carries', async () => {
        const { getByTestId, getByText } = await render(
          <SectionTrendContent insight={insightInsightSheetSport('section_trend', 'Run')} />
        );
        getByText('t(insights.sectionWithSport)');
        expect(read()).not.toHaveBeenCalled();
        await fireEvent.press(getByTestId('section-trend-toggle-auto1'));
        expect(lastRead()).toEqual(['auto1', 0, 'Run']);
      });

      it('asks for no sport when the row carries none', async () => {
        await render(<SectionPRContent insight={insightInsightSheetSport('section_pr')} />);
        expect(lastRead()).toEqual(['auto1', 0, undefined]);
      });
    });
  });

  describe('sectionPrStanding', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-native-iap', 0);
      useVariant('react-i18next', 2);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('expo-haptics', 1);
      useVariant('expo-router', 1);
      useVariant('@/features/activity', 1);
      useVariant('react-native-body-highlighter', 1);
      useVariant('@/features/routes/hooks/useEngine', 1);
      useVariant('@/features/routes/hooks/useSectionSheetReads', 2);
      useVariant('@/shared/app', 1);
    });

    it('shows the standing as one caption line and leaves the delta to the hero', async () => {
      const insight = {
        id: 'section',
        category: 'section_pr',
        supportingData: {
          sections: [
            {
              sectionId: 'rise',
              sectionName: 'Rise',
              bestTime: 300,
              sportType: 'Ride',
              standingCount: 4,
              percentileFaster: 75,
              previousBestTime: 310,
              previousBestDate: 1_700_000_000,
              deltaSeconds: 10,
            },
          ],
        },
      } as Insight;

      const { getByTestId, queryByText } = await render(<SectionPRContent insight={insight} />);
      expect(getByTestId('section-pr-standing')).toHaveTextContent(
        'insights.sectionPrSheet.efforts:{"count":4} · insights.sectionPrSheet.fasterThan:{"percent":"75%"}'
      );
      expect(queryByText(/fromPrevious/)).toBeNull();
      expect(queryByText(/sectionPrSheet\.previous/)).toBeNull();
    });

    /// Scenario: a section with efforts days apart opens on the new best sheet.
    ///
    /// Expected behaviour: the efforts chart draws one dot per effort and no line joining them.
    it('draws the efforts as separate dots, with no line between them', async () => {
      useVariant('@/features/routes/hooks/useSectionSheetReads', 3);
      const { UNSAFE_getByType } = await render(
        <SectionPRContent insight={insight('section_pr')} />
      );
      expect(UNSAFE_getByType(CurveChart).props.joined).toBe(false);
    });
  });
});
