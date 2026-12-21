import { fireEvent, render, screen } from '@testing-library/react-native';
import type { StalePrOpportunity } from 'veloqrs';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import type { TFunc } from '@/features/insights/types';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { navigateTo } from '@/shared/app/navigation';
import type { Insight } from '@/types';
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
  });
});
