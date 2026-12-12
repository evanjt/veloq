import React from 'react';
import { router } from 'expo-router';
import { fireEvent, render, renderHook, act, screen } from '@testing-library/react-native';
import { SectionPRContent } from '@/features/insights/components/content/SectionPRContent';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import { SectionTrendContent } from '@/features/insights/components/content/SectionTrendContent';
import RouteOverlaySheet from '@/app/sheets/route-overlay';
import { openSheet } from '@/shared/app/sheetRequest';
import { navigateTo } from '@/shared/app/navigation';
import { useRouteGroups } from '@/features/routes/hooks/useRouteGroups';
import { engineErrorTag } from '@/shared/native/engineError';
import type { Insight } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { View } from 'react-native';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { TrackPreview } from '@/shared/ui/TrackPreview';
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
    () => ({
      useSectionDetail: () => ({
        section: { id: 'auto1', sportTypes: ['Ride'], activityPortions: [] },
      }),
    }),
    () => ({
      useSectionDetail: () => ({
        section: { id: 'rise', sportTypes: ['Ride'], activityPortions: [] },
      }),
    }),
    () => ({
      useSectionDetail: () => ({
        section: {
          id: 'ridge',
          sportTypes: ['Ride'],
          activityPortions: [],
          polyline: mockPolyline,
        },
      }),
    }),
    () => ({
      useSectionDetail: () => ({
        section: { id: 'climb', sportTypes: ['Ride'], activityPortions: [] },
      }),
    }),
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

jest.mock('@/features/routes/hooks/useSectionPerformances', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionPerformances',
    [
      () => ({
        useSectionPerformances: jest.fn(),
      }),
      () => ({
        useSectionPerformances: (section: unknown, sportType?: string) =>
          mockPerformancesInsightSheetSport(section, sportType),
      }),
      () => ({
        useSectionPerformances: () => ({
          records: [],
          bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
          isLoading: false,
        }),
      }),
      () => jest.requireActual('@/features/routes/hooks/useSectionPerformances'),
      () => ({
        useSectionPerformances: () => ({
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
        useSectionPerformances: () => ({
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

const { useSectionPerformances: mockPerformances } = jest.requireMock(
  '@/features/routes/hooks/useSectionPerformances'
) as { useSectionPerformances: jest.Mock };

function performances(overrides: { isLoading?: boolean; error?: string | null } = {}) {
  return {
    records: [],
    bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
    isLoading: false,
    error: null,
    refetch: mockRefetchStreams,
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

const mockPerformancesInsightSheetSport = jest.fn((_section: unknown, _sportType?: string) => ({
  records: [],
  bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
  isLoading: false,
}));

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

function sportAsked(): unknown {
  return mockPerformancesInsightSheetSport.mock.calls.at(-1)?.[1];
}

const LOOP = [
  { lat: 46.52, lng: 6.56 },
  { lat: 46.53, lng: 6.58 },
  { lat: 46.54, lng: 6.61 },
];

let mockPolyline: { lat: number; lng: number }[] = LOOP;

const SHEET_WIDTH = 320;

const previews = () =>
  screen.UNSAFE_queryAllByType((TrackPreview as unknown as { type: React.ComponentType }).type);

async function layout() {
  const measured = screen.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout);
  await act(async () => {
    for (const node of measured) {
      await fireEvent(node, 'layout', {
        nativeEvent: { layout: { width: SHEET_WIDTH, height: 150 } },
      });
    }
  });
}

function sheet(category: Insight['category']): Insight {
  return {
    id: category,
    category,
    priority: 2,
    title: category,
    icon: 'map',
    iconTone: 'neutral',
    timestamp: 0,
    isNew: false,
    supportingData: {
      sections: [{ sectionId: 'ridge', sectionName: 'Ridge', bestTime: 300, sportType: 'Ride' }],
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

function insightSectionPRContent(
  category: 'section_pr' | 'section_trend',
  sections: number
): Insight {
  return {
    id: 'i1',
    category,
    priority: 1,
    title: 'Climb',
    icon: 'trophy-outline',
    iconTone: 'record',
    timestamp: 0,
    isNew: false,
    supportingData: {
      sections: Array.from({ length: sections }, (_, i) => ({
        sectionId: `climb${i}`,
        sectionName: `Climb ${i}`,
        bestTime: 300,
        sportType: 'Ride',
        trend: -1,
      })),
    },
  } as Insight;
}

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return [(children ?? []).filter((c) => typeof c === 'string').join('')].concat(
    (children ?? []).filter((c) => typeof c !== 'string').flatMap(textOf)
  );
}

async function sheets(): Promise<string[]> {
  const pr = await render(<SectionPRContent insight={insightSectionPRContent('section_pr', 2)} />);
  const prText = textOf(pr.toJSON());
  const group = await render(
    <SectionTrendContent insight={insightSectionPRContent('section_trend', 2)} />
  );
  // The first row's chevron: its sport icon, its trend icon, then the chevron.
  await fireEvent.press(group.getAllByTestId('icon', { includeHiddenElements: true })[2]);
  const groupText = textOf(group.toJSON());
  return [...prText, ...groupText].filter((line) => /[A-Za-z]{4,}/.test(line));
}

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
    useVariant('@/features/routes/hooks/useSectionPerformances', 0);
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
      useVariant('@/features/routes/hooks/useSectionPerformances', 0);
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
      mockPerformances.mockReturnValue(performances());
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

      vaultIt('a read that answers nothing draws no failure', async () => {
        engineHooks.useSectionDetail.mockReturnValue({ section: null });
        const { queryByTestId } = await render(
          <SectionPRContent insight={insight('section_pr')} />
        );
        expect(queryByTestId('section-read-failure')).toBeNull();
      });
    });

    /// Scenario: the section reads, but reading or requesting its time streams
    /// throws. The sync settles failed and the cards drew a spinner for good.
    ///
    /// Expected behaviour: each card shows the failure with a Retry that asks again.

    describe('insight sheets whose time streams failed', () => {
      beforeEach(() => {
        engineHooks.useSectionDetail.mockReturnValue({ section: null });
        mockPerformances.mockReturnValue(
          performances({ error: 'Failed to load activity streams', isLoading: false })
        );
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

      vaultIt('draws no retry while the streams are still loading', async () => {
        mockPerformances.mockReturnValue(performances({ isLoading: true }));
        const { queryByTestId } = await render(
          <SectionPRContent insight={insight('section_pr')} />
        );
        expect(queryByTestId('section-stream-failure')).toBeNull();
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

    describe('route hooks hand the failure on', () => {
      vaultIt('useRouteGroups returns the error of its summaries read', async () => {
        const { result } = await renderHook(() => useRouteGroups());
        expect(engineErrorTag(result.current.error)).toBe('Database');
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
      useVariant('@/shared/native/useSectionDetail', 1);
      useVariant('@/features/routes/hooks/useEngine', 1);
      useVariant('@/features/routes/hooks/useSectionPerformances', 1);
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
      beforeEach(() => mockPerformancesInsightSheetSport.mockClear());

      it('reads the PR sport the record was set in, not the section own sport', async () => {
        await render(<SectionPRContent insight={insightInsightSheetSport('section_pr', 'Run')} />);
        expect(sportAsked()).toBe('Run');
      });

      it('reads the trend sport the accordion row carries', async () => {
        const { getByText } = await render(
          <SectionTrendContent insight={insightInsightSheetSport('section_trend', 'Run')} />
        );
        getByText('t(insights.sectionWithSport)');
        expect(sportAsked()).toBe('Run');
      });

      it('asks for no sport when the row carries none', async () => {
        await render(<SectionPRContent insight={insightInsightSheetSport('section_pr')} />);
        expect(mockPerformancesInsightSheetSport).toHaveBeenCalled();
        expect(sportAsked()).toBeUndefined();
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
      useVariant('@/shared/native/useSectionDetail', 2);
      useVariant('@/features/routes/hooks/useEngine', 1);
      useVariant('@/features/routes/hooks/useSectionPerformances', 2);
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
  });
});

vaultDescribe('SectionPRContent', () => {
  beforeAll(() => {
    useVariant('react-i18next', 3);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-haptics', 1);
    useVariant('expo-router', 1);
    useVariant('@/features/activity', 1);
    useVariant('react-native-body-highlighter', 1);
    useVariant('@/shared/native/useSectionDetail', 3);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('@/features/routes/hooks/useSectionPerformances', 3);
    useVariant('@/shared/app', 2);
    useVariant('@/features/routes', 1);
  });

  describe('sectionRecordBodyDrawsNoTrack', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/native/useSectionDetail', 3);
      useVariant('@/features/routes', 1);
      useVariant('@/features/routes/hooks/useSectionPerformances', 3);
    });

    /**
     * Scenario: the section record's line is drawn as the thumbnail in the sheet's
     * header, so the body under the record draws no track even once measured.
     *
     * Expected behaviour: the body holds no track preview.
     */

    beforeAll(() => initialiseI18n('en-GB'));

    beforeEach(() => {
      mockPolyline = LOOP;
    });

    it('draws no track in the body of the section record sheet', async () => {
      await render(<SectionPRContent insight={sheet('section_pr')} />);
      await layout();
      expect(previews()).toHaveLength(0);
    });
  });

  describe('sectionPRContent', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/native/useSectionDetail', 4);
      useVariant('@/features/routes', 0);
      useVariant('@/features/routes/hooks/useSectionPerformances', 4);
    });

    /**
     * Scenario: app language de-DE. The section PR sheet said "from previous",
     * "Previous: 5:12 on 3 Sept", "12 efforts", "Faster than 90% of efforts" and
     * "All efforts (12)", the section group sheet "Section group" and its two
     * sentences, and the efforts list "Recent efforts", all as English literals.
     *
     * Expected behaviour: every sentence and label on these sheets is in the
     * athlete's language. The numbers, dates and section names are not checked:
     * they read the same in both.
     */

    /** A section PR sheet, and a section group sheet with one row opened. */

    describe('the section insight sheets', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      afterAll(async () => {
        await changeLanguage('en-AU');
      });

      it('draw no English sentence or label in German', async () => {
        await changeLanguage('en-AU');
        const english = new Set((await sheets()).filter((line) => !/^Climb \d$/.test(line)));
        expect(english.size).toBeGreaterThan(5);

        await changeLanguage('de-DE');
        const german = await sheets();

        expect(german.filter((line) => english.has(line))).toEqual([]);

        // A line that also carries a localised date or number is not equal in the
        // two languages even when its words are English, so the words are checked
        // too. The section names and the month are the same in both.
        const words = (lines: Iterable<string>) =>
          new Set([...lines].flatMap((line) => line.match(/[A-Za-z]{4,}/g) ?? []));
        const shared = new Set(['Climb', 'Sept']);
        const englishWords = words(english);
        expect([...words(german)].filter((w) => englishWords.has(w) && !shared.has(w))).toEqual([]);
      });
    });

    describe('the record sheet opens the section from one row', () => {
      vaultIt('draws one row naming every traversal, which opens the section', async () => {
        const insight = {
          id: 'i1',
          category: 'section_pr',
          priority: 1,
          title: 'Ridge',
          icon: 'trophy-outline',
          iconTone: 'record',
          timestamp: 0,
          isNew: false,
          supportingData: {
            sections: [
              {
                sectionId: 'ridge',
                sectionName: 'Ridge',
                bestTime: 300,
                sportType: 'Ride',
                traversalCount: 23,
              },
            ],
          },
        } as unknown as Insight;

        const { getByTestId, queryByText } = await render(<SectionPRContent insight={insight} />);

        expect(queryByText('insights.data.recentEfforts')).toBeNull();
        const row = getByTestId('section-pr-all-efforts');
        expect(row).toHaveTextContent('All efforts (23)');

        (navigateTo as jest.Mock).mockClear();
        await fireEvent.press(row);
        expect(navigateTo).toHaveBeenCalledWith('/section/ridge?origin=insights');
      });
    });
  });
});
