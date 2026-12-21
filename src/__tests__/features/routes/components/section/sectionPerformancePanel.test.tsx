import React from 'react';
import { PaperProvider } from 'react-native-paper';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { PerformanceChartPanel } from '@/features/routes/components/section/PerformanceChartPanel';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import { availablePlots, initialAttempt } from '@/features/routes/lib/performancePanel';
import type { PerformanceDataPoint } from '@/types';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => ({ useMetricSystem: () => true }),
    () => jest.requireActual('@/shared/app/useMetricSystem'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn() }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

const { navigateTo } = jest.requireMock('@/shared/app/navigation') as { navigateTo: jest.Mock };

type Point = PerformanceDataPoint & { x: number };

const ATTEMPTS = Array.from({ length: 6 }, (_, i) => ({
  id: `lap-${i}`,
  activityId: `ride-${i}`,
  activityName: `Harbour loop ${i}`,
  date: new Date(2026, 5, i + 1),
  speed: 5 + i * 0.1,
  sectionTime: 305 - i * 2,
  sectionDistance: 3000,
  direction: i % 2 === 0 ? 'same' : 'reverse',
  recordGapSpeed: i === 4 ? 0 : 0.5,
  recordGapSecs: i === 4 ? 0 : 4,
  isBest: i === 4,
  x: i / 5,
})) as unknown as Point[];

const FORWARD_ONLY = ATTEMPTS.filter((p) => p.direction === 'same');

const STATS = (count: number) => ({ avgTime: 300, lastActivity: null, count });

function panel(props: Partial<React.ComponentProps<typeof PerformanceChartPanel>> = {}) {
  return (
    <PerformanceChartPanel
      chartData={ATTEMPTS}
      activityType="Ride"
      isDark={false}
      bestForwardRecord={null}
      bestReverseRecord={null}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      forwardStats={STATS(3)}
      reverseStats={STATS(3)}
      trendCurves={{}}
      {...props}
    />
  );
}

async function draw(element: React.ReactElement) {
  const tree = await render(<PaperProvider>{element}</PaperProvider>);
  await layoutViews(tree, 400, 220);
  return tree;
}

afterAll(settleVariants);

describe('sectionPerformancePanel', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  /**
   * Scenario: the section performance block as one panel. Views named by the
   * question they answer, one direction row in a fixed place, a card for the
   * selected attempt drawn by the panel under the chart, and excluded attempts
   * behind a link.
   *
   * Expected behaviour: the card is there before any touch, on this activity or
   * else the most recent attempt, and its actions are buttons with visible
   * labels. The direction row sits in the same place under every view, Compare
   * with joins it only under Ahead or behind, and Ahead or behind is offered
   * whenever the engine has lap curves.
   */

  /** Curves for both directions with a previous record, so Compare with has two choices. */

  describe('the selected-attempt card', () => {
    it('opens on the most recent attempt when the screen has no this-activity', async () => {
      const tree = await draw(panel({ chartData: FORWARD_ONLY }));

      const card = within(tree.getByTestId('selected-attempt-card'));
      expect(card.getByText('Harbour loop 4')).toBeTruthy();
      expect(card.queryByTestId('selected-attempt-this-activity')).toBeNull();
      await fireEvent.press(card.getByTestId('selected-attempt-open'));
      expect(navigateTo).toHaveBeenCalledWith('/activity/ride-4');
    });

    async function chooseFirstAttempt() {
      const onExcludeActivity = jest.fn();
      const onSetAsReference = jest.fn();
      const onActivitySelect = jest.fn();
      const tree = await draw(
        panel({
          chartData: FORWARD_ONLY,
          highlightedActivityId: 'ride-4',
          onExcludeActivity,
          onSetAsReference,
          onActivitySelect,
        })
      );

      const chosen = FORWARD_ONLY[0]!;
      await act(async () => {
        tree.UNSAFE_getByType(SectionScatterChart).props.onSelectPoint(chosen);
      });
      expect(onActivitySelect).toHaveBeenCalledWith('ride-0', undefined, chosen.date);
      const card = within(tree.getByTestId('selected-attempt-card'));
      expect(card.getByText('Harbour loop 0')).toBeTruthy();
      return { tree, card, onSetAsReference, onExcludeActivity };
    }

    it('follows the attempt chosen on the scatter and sets it as the reference from its menu', async () => {
      const { tree, card, onSetAsReference, onExcludeActivity } = await chooseFirstAttempt();

      await fireEvent.press(card.getByTestId('selected-attempt-menu'));
      await fireEvent.press(await screen.findByLabelText('sections.setAsReference'));
      expect(onSetAsReference).toHaveBeenCalledWith('ride-0');
      expect(onExcludeActivity).not.toHaveBeenCalled();
      expect(tree.getByTestId('selected-attempt-card')).toBeTruthy();
    });

    it('excludes the attempt chosen on the scatter from its menu', async () => {
      const { card, onSetAsReference, onExcludeActivity } = await chooseFirstAttempt();

      await fireEvent.press(card.getByTestId('selected-attempt-menu'));
      await fireEvent.press(await screen.findByLabelText('sections.attemptExclude'));
      expect(onExcludeActivity).toHaveBeenCalledWith('ride-0');
      expect(onSetAsReference).not.toHaveBeenCalled();
    });

    it('offers Include for an excluded attempt', async () => {
      const onIncludeActivity = jest.fn();
      const excluded = FORWARD_ONLY.map((p) => ({ ...p, isExcluded: p.activityId === 'ride-2' }));
      const tree = await draw(
        panel({ chartData: excluded, highlightedActivityId: 'ride-2', onIncludeActivity })
      );

      const card = within(tree.getByTestId('selected-attempt-card'));
      await fireEvent.press(card.getByTestId('selected-attempt-menu'));
      expect(screen.queryByLabelText('sections.attemptExclude')).toBeNull();
      await fireEvent.press(await screen.findByLabelText('sections.attemptInclude'));
      expect(onIncludeActivity).toHaveBeenCalledWith('ride-2');
    });
  });

  describe('the views offered', () => {
    it('leave out a view whose data is absent', () => {
      expect(availablePlots({ histogram: false, curves: true })).toEqual(['scatter', 'delta']);
      expect(availablePlots({ histogram: true, curves: false })).toEqual(['scatter', 'histogram']);
      expect(availablePlots({ histogram: false, curves: false })).toEqual(['scatter']);
    });
  });

  describe('the attempt the card opens on', () => {
    it('is this activity when shown, else the most recent counted attempt', () => {
      expect(initialAttempt(FORWARD_ONLY, 'ride-2')?.activityId).toBe('ride-2');
      expect(initialAttempt(FORWARD_ONLY, 'elsewhere')?.activityId).toBe('ride-4');
      expect(initialAttempt(FORWARD_ONLY, undefined)?.activityId).toBe('ride-4');
      const latestExcluded = FORWARD_ONLY.map((p) => ({
        ...p,
        isExcluded: p.activityId === 'ride-4',
      }));
      expect(initialAttempt(latestExcluded, undefined)?.activityId).toBe('ride-2');
      expect(initialAttempt([], undefined)).toBeUndefined();
    });

    it('skips an attempt outside the distance band while a counted one stands', () => {
      const latestOutside = FORWARD_ONLY.map((p) => ({
        ...p,
        outsideDistanceBand: p.activityId === 'ride-4',
      }));
      expect(initialAttempt(latestOutside, undefined)?.activityId).toBe('ride-2');

      const latestOutsideAndExcluded = latestOutside.map((p) => ({
        ...p,
        isExcluded: p.activityId === 'ride-4',
      }));
      expect(initialAttempt(latestOutsideAndExcluded, undefined)?.activityId).toBe('ride-2');

      const allOutside = FORWARD_ONLY.map((p) => ({ ...p, outsideDistanceBand: true }));
      expect(initialAttempt(allOutside, undefined)?.activityId).toBe('ride-4');
    });
  });
});
