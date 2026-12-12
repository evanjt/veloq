import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { StalePrOpportunity } from 'veloqrs';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import type { TFunc } from '@/features/insights/types';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { navigateTo } from '@/shared/app/navigation';
import type { Insight } from '@/types';
import * as haptics from '@/shared/ui/haptics';
import { TrackPreview } from '@/shared/ui/TrackPreview';
import { ROW_PREVIEW_HEIGHT, ROW_PREVIEW_WIDTH } from '@/shared/ui/trackRowLayout';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/native/useSectionDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSectionDetail', [
    () => ({
      useSectionDetail: () => ({ section: null }),
    }),
    () => jest.requireActual('@/shared/native/useSectionDetail'),
  ])
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui/haptics',
    [
      () => jest.requireActual('@/shared/ui/haptics'),
      () => ({
        selection: jest.fn(),
        light: jest.fn(),
        medium: jest.fn(),
        success: jest.fn(),
      }),
    ],
    1
  )
);

const t = i18n.t.bind(i18n) as unknown as TFunc;

const DAY = 86_400;

function staleRecord(): Insight {
  const [card] = generateStalePRInsights(
    [
      {
        sectionId: 'quarry',
        sectionName: 'Quarry Climb',
        bestTimeSecs: 372,
        daysSinceLast: 40,
        traversalCount: 6,
        fitnessMetric: 'power',
        currentValue: 252,
        previousValue: 238,
        gainPercent: 6,
        unit: 'W',
        sportType: 'Ride',
        bestActivityId: 'quarry-2',
        recentEfforts: [
          { value: 390, date: DAY, activityId: 'quarry-1' },
          { value: 372, date: DAY * 2, activityId: 'quarry-2' },
          { value: 380, date: DAY * 3, activityId: 'quarry-3' },
        ],
      } as StalePrOpportunity,
    ],
    t,
    0
  );
  return card;
}

function weekOnWeek(): Insight {
  const week = (totalTss: number) => ({
    count: 3,
    totalDuration: 3600,
    totalDistance: 1,
    totalTss,
  });
  const [card] = generatePeriodComparisonInsights(
    week(400),
    week(300),
    null,
    undefined,
    {
      metric: 'tss',
      current: 400,
      previous: 300,
      ratio: 1 / 3,
      comparedStart: 0,
      direction: 'up',
      verdict: 'moved',
    },
    null,
    0,
    t
  );
  return card;
}

const HOW = 'How was this calculated?';

async function openSheet(insight: Insight) {
  await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);
}

const insight = {
  id: 'fitness_milestone-ridge',
  category: 'fitness_milestone',
  priority: 1,
  title: 'Fitness at a season high',
  icon: 'chart-line',
  iconTone: 'info',
  timestamp: 0,
  isNew: false,
} as Insight;

afterAll(settleVariants);

describe('insightSheetHowCalculated', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/shared/ui/haptics', 0);
  });

  /**
   * Scenario: an insight sheet printed its body, then a flat list of the
   * athlete's numbers, then the method prose and formula, all expanded, and
   * ended with no link to the data the card was computed from.
   *
   * Expected behaviour: the numbers and the method fold under one "How was this
   * calculated?" disclosure, collapsed when the sheet opens. Opened, it holds the
   * method, the formula, the numbers as rows and a link to the data, and the link
   * opens the screen that data lives on.
   */

  describe('the How was this calculated disclosure on an insight sheet', () => {
    beforeAll(() => initialiseI18n('en-GB'));
    beforeEach(() => {
      changeLanguage('en-GB');
      jest.mocked(navigateTo).mockClear();
    });

    vaultIt.each([
      ['a stale record', staleRecord],
      ['a week on week comparison', weekOnWeek],
    ])('opens collapsed on %s, with none of its numbers or method showing', async (_, build) => {
      const insight = build();
      await openSheet(insight);

      const header = screen.getByRole('header', { name: HOW });
      expect(header.props.accessibilityState).toMatchObject({ expanded: false });

      // The figure the sheet leads with stands above the fold; every other row is folded.
      const hero = insight.supportingData?.hero;
      for (const row of insight.supportingData?.dataPoints ?? []) {
        if (row.label === hero?.label) continue;
        expect(screen.queryByText(row.label)).toBeNull();
      }
      if (insight.methodology?.description) {
        expect(screen.queryByText(insight.methodology.description)).toBeNull();
      }
      expect(screen.queryByTestId('insight-data-link')).toBeNull();
    });

    vaultIt(
      'holds the method, the formula, every number and the data link once opened',
      async () => {
        const insight = staleRecord();
        await openSheet(insight);

        await fireEvent.press(screen.getByRole('header', { name: HOW }));

        expect(screen.getByRole('header', { name: HOW }).props.accessibilityState).toMatchObject({
          expanded: true,
        });
        expect(
          screen.getByText(insight.supportingData?.algorithmDescription as string)
        ).toBeTruthy();
        expect(screen.getByText(insight.supportingData?.formula as string)).toBeTruthy();
        // Every number is drawn once, the leading figure above the fold among them.
        for (const row of insight.supportingData?.dataPoints ?? []) {
          expect(screen.getAllByText(row.label)).toHaveLength(1);
        }
        expect(screen.getByTestId('insight-data-link')).toBeTruthy();
      }
    );

    it('opens the section with the record effort highlighted from the data link', async () => {
      await openSheet(staleRecord());

      await fireEvent.press(screen.getByRole('header', { name: HOW }));
      await fireEvent.press(screen.getByTestId('insight-data-link'));

      expect(navigateTo).toHaveBeenCalledTimes(1);
      expect(navigateTo).toHaveBeenCalledWith(
        '/section/quarry?activityId=quarry-2&origin=insights'
      );
    });

    it('leaves the sheet open under a section it opens, so back returns to the sheet', async () => {
      const onClose = jest.fn();
      await render(<InsightDetailSheet insight={staleRecord()} onClose={onClose} />);

      await fireEvent.press(screen.getByRole('header', { name: HOW }));
      await fireEvent.press(screen.getByTestId('insight-data-link'));

      expect(navigateTo).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('closes the sheet before a tab opens, since a tab cannot sit over it', async () => {
      const onClose = jest.fn();
      await render(<InsightDetailSheet insight={weekOnWeek()} onClose={onClose} />);

      await fireEvent.press(screen.getByRole('header', { name: HOW }));
      await fireEvent.press(screen.getByTestId('insight-data-link'));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(jest.mocked(navigateTo).mock.calls[0][0]).toMatch(/^\/fitness\?/);
    });

    vaultIt('names where the data link goes', async () => {
      await openSheet(staleRecord());

      await fireEvent.press(screen.getByRole('header', { name: HOW }));

      expect(screen.getByRole('button', { name: 'Open Quarry Climb' })).toBeTruthy();
    });

    vaultIt('opens a week comparison on the fitness window it compared', async () => {
      await openSheet(weekOnWeek());

      await fireEvent.press(screen.getByRole('header', { name: HOW }));
      await fireEvent.press(screen.getByTestId('insight-data-link'));

      expect(jest.mocked(navigateTo).mock.calls[0][0]).toMatch(/^\/fitness\?/);
    });
  });
});

vaultDescribe('insightSheetCloseIsSilent', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 1);
    useVariant('@/shared/ui/haptics', 1);
  });

  /**
   * Scenario: closing an insight sheet is a press that only leaves, so it fires no haptic.
   */

  describe('closing an insight sheet', () => {
    beforeAll(() => initialiseI18n('en-GB'));
    beforeEach(() => {
      changeLanguage('en-GB');
      jest.clearAllMocks();
    });

    it('calls onClose and fires no haptic, on a first press and a second', async () => {
      const onClose = jest.fn();
      await render(<InsightDetailSheet insight={insight} onClose={onClose} />);

      await fireEvent.press(screen.getByLabelText('Close'));
      await fireEvent.press(screen.getByLabelText('Close'));

      expect(onClose).toHaveBeenCalledTimes(2);
      expect(haptics.light).not.toHaveBeenCalled();
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(haptics.selection).not.toHaveBeenCalled();
      expect(haptics.success).not.toHaveBeenCalled();
    });
  });
});

vaultDescribe('insightSheetHeaderThumbnail', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/shared/ui/haptics', 0);
  });

  /**
   * Scenario: a section record sheet shows its section as a thumbnail in the
   * header, beside the title, at the size a track row draws it.
   *
   * Expected behaviour: one thumbnail at row size under the id
   * `insight-header-thumbnail`. A section with fewer than two usable points keeps
   * the tone icon, and other insight categories keep their header.
   */

  describe('the section thumbnail in the header of a section record sheet', () => {
    beforeAll(() => initialiseI18n('en-GB'));
    beforeEach(() => {
      changeLanguage('en-GB');
    });

    const RIDGE = [
      { lat: 46.52, lng: 6.56 },
      { lat: 46.53, lng: 6.58 },
      { lat: 46.54, lng: 6.61 },
    ];

    function sectionRecord(
      category: 'section_pr' | 'section_trend',
      previewPoints: { lat: number; lng: number }[]
    ): Insight {
      return {
        id: `${category}-ridge`,
        category,
        priority: 2,
        title: 'Ridge record',
        icon: 'map',
        iconTone: 'neutral',
        timestamp: 0,
        isNew: false,
        supportingData: {
          sections: [
            {
              sectionId: 'ridge',
              sectionName: 'Ridge',
              bestTime: 300,
              sportType: 'Ride',
              previewPoints,
            },
          ],
        },
      } as Insight;
    }

    const thumbnails = () =>
      screen.UNSAFE_queryAllByType((TrackPreview as unknown as { type: React.ComponentType }).type);

    vaultIt('draws the section as one row-size thumbnail in the header', async () => {
      await openSheet(sectionRecord('section_pr', RIDGE));

      const drawn = thumbnails();
      expect(drawn).toHaveLength(1);
      expect(drawn[0].props.testID).toBe('insight-header-thumbnail');
      expect(drawn[0].props.width).toBe(ROW_PREVIEW_WIDTH);
      expect(drawn[0].props.height).toBe(ROW_PREVIEW_HEIGHT);
    });

    vaultIt('keeps the tone icon when the section has fewer than two usable points', async () => {
      await openSheet(
        sectionRecord('section_pr', [RIDGE[0], { lat: Number.NaN, lng: Number.NaN }])
      );

      expect(thumbnails()).toHaveLength(0);
      expect(screen.UNSAFE_queryByProps({ name: 'map' })).not.toBeNull();
    });

    function sectionChanged(points: { lat: number; lng: number }[]): Insight {
      return {
        id: 'section_changed-ridge-1',
        category: 'section_changed',
        priority: 3,
        title: 'Ridge changed',
        line: 'Ridge changed',
        icon: 'history',
        iconTone: 'info',
        timestamp: 0,
        isNew: false,
        supportingData: { history: { kind: 'line', points, target: '/section/ridge' } },
      } as Insight;
    }

    it('draws the section that changed as the row-size thumbnail in the header', async () => {
      await openSheet(sectionChanged(RIDGE));

      const drawn = thumbnails();
      expect(drawn).toHaveLength(1);
      expect(drawn[0].props.testID).toBe('insight-header-thumbnail');
      expect(drawn[0].props.width).toBe(ROW_PREVIEW_WIDTH);
      expect(drawn[0].props.height).toBe(ROW_PREVIEW_HEIGHT);
    });

    vaultIt('draws no thumbnail for a section whose line did not arrive', async () => {
      await openSheet(sectionChanged([RIDGE[0]]));

      expect(thumbnails()).toHaveLength(0);
    });

    vaultIt('leaves the header of a section trend sheet unchanged', async () => {
      await openSheet(sectionRecord('section_trend', RIDGE));

      expect(thumbnails()).toHaveLength(0);
      expect(screen.UNSAFE_queryByProps({ name: 'map' })).not.toBeNull();
    });
  });
});
