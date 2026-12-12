import React from 'react';
import { render, act, fireEvent, renderHook } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { typography } from '@/theme';
import { ActivityDotsChart } from '@/features/fitness/components/ActivityDotsChart';
import type { FeedCard, WellnessData } from '@/types';
import { dayActivityRow } from '@/__tests__/__shared__/dayActivityRow';
import { answerSheet } from '@/__tests__/__shared__/answerSheet';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { Gesture } from 'react-native-gesture-handler';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
      useLocalSearchParams: () => mockParams,
    }),
  ])
);

const WELLNESS = [
  { id: '2026-03-10', ctl: 40, atl: 50 },
  { id: '2026-03-11', ctl: 41, atl: 49 },
  { id: '2026-03-12', ctl: 42, atl: 48 },
] as WellnessData[];

function activity(id: string, day: string): FeedCard {
  return {
    id,
    name: `Ride ${id}`,
    sportType: 'Ride',
    startDateLocal: `${day}T07:00:00`,
  } as FeedCard;
}

const withLoad = (a: FeedCard, sport: FeedCard['sportType'], load: number): FeedCard =>
  ({ ...a, sportType: sport, trainingLoad: load }) as FeedCard;

function strip(selectedDate: string | null, activities: FeedCard[]) {
  return (
    <ActivityDotsChart
      data={WELLNESS}
      activities={activities.map(dayActivityRow)}
      dailyLoads={[]}
      selectedDate={selectedDate}
    />
  );
}

const MIXED = [
  withLoad(activity('r1', '2026-03-10'), 'Ride', 50),
  withLoad(activity('u1', '2026-03-11'), 'Run', 30),
  withLoad(activity('w1', '2026-03-12'), 'Walk', 0),
];

const mockPush = jest.fn();

const mockParams: { request?: string } = {};

const WELLNESSActivityStripPicker = [
  { id: '2026-03-10', ctl: 40, atl: 50 },
  { id: '2026-03-11', ctl: 41, atl: 49 },
] as WellnessData[];

const activityActivityStripPicker = (id: string, day: string): FeedCard =>
  ({ id, name: `Ride ${id}`, sportType: 'Ride', startDateLocal: `${day}T07:00:00` }) as FeedCard;

const ACTIVITIES = [
  activityActivityStripPicker('a1', '2026-03-10'),
  activityActivityStripPicker('a2', '2026-03-10'),
  activityActivityStripPicker('a3', '2026-03-10'),
  activityActivityStripPicker('b1', '2026-03-11'),
];

const WIDTH = 300;

const stripActivityStripPicker = () => (
  <ActivityDotsChart
    data={WELLNESSActivityStripPicker}
    activities={ACTIVITIES.map(dayActivityRow)}
  />
);

type TapHandlers = { onEnd: (event: { x: number; y: number }) => void };

const taps: ReturnType<typeof Gesture.Tap>[] = [];

async function tapAt(x: number) {
  const tree = await render(stripActivityStripPicker());
  fireEvent(tree.getByTestId('activity-dots-surface'), 'layout', {
    nativeEvent: { layout: { width: WIDTH, height: 32, x: 0, y: 0 } },
  });
  const tap = taps.at(-1) as unknown as { handlers: TapHandlers };
  await act(async () => {
    tap.handlers.onEnd({ x, y: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return tree;
}

const pushedRoutes = () => mockPush.mock.calls.map(([target]) => target);

afterAll(settleVariants);

describe('activityStripDayLoad', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('expo-router', 0);
  });

  /**
   * Scenario: the activity strip under the fitness plot sits above the form plot on one phone
   * screen, so it carries no title, no load text, no gloss sentence and no Show data link.
   *
   * Expected behaviour: one chip counts the range's activities with an icon for each sport family
   * beside it; a pinned day narrows the chip to its activity's name or count, or a rest day, and
   * the icons to that day's sports. Each icon is named for a screen reader and prints no text.
   */

  describe('the activity strip', () => {
    vaultIt('prints no title, day row, load text, gloss or Show data link', async () => {
      const tree = await render(strip('2026-03-10', MIXED));

      expect(tree.queryByText(/fitness\.daysTrained/)).toBeNull();
      expect(tree.queryByRole('header')).toBeNull();
      expect(tree.queryByTestId('fitness-day-load')).toBeNull();
      expect(tree.queryByTestId('fitness-strip-gloss')).toBeNull();
      expect(tree.queryByTestId('activity-dots-plot-show-data')).toBeNull();
      expect(tree.queryByText(/metrics\.trainingLoad/)).toBeNull();
    });

    vaultIt(
      'counts the range in the chip and keys each loaded sport family as a named icon',
      async () => {
        const tree = await render(strip(null, MIXED));

        expect(tree.getByTestId('fitness-strip-chip')).toHaveTextContent('fitness.activitiesCount');
        expect(tree.getByLabelText('sportFamilies.ride')).toBeTruthy();
        expect(tree.getByLabelText('sportFamilies.run')).toBeTruthy();
        expect(tree.queryByText(/sportFamilies\./)).toBeNull();
        expect(tree.queryByLabelText('sportFamilies.foot')).toBeNull();
      }
    );

    it('narrows the chip and icons to a pinned day, and keeps that day once the scrub lets go', async () => {
      const tree = await render(strip('2026-03-10', MIXED));
      expect(tree.getByTestId('fitness-strip-chip')).toHaveTextContent('Ride r1');
      expect(tree.getByTestId('fitness-strip-key-Ride')).toBeTruthy();
      expect(tree.queryByTestId('fitness-strip-key-Run')).toBeNull();

      // Letting go clears the shared selection, and the link stays on the day so it can be opened.
      await tree.rerender(strip(null, MIXED));
      expect(tree.getByTestId('fitness-strip-chip')).toHaveTextContent('Ride r1');
      expect(tree.getByRole('link', { name: 'Ride r1' })).toBeTruthy();
      expect(tree.queryByRole('button', { name: 'Ride r1' })).toBeNull();
    });

    it('widens to the range when the scrub lets go on a rest day', async () => {
      const tree = await render(strip('2026-03-10', [MIXED[0]]));
      await tree.rerender(strip('2026-03-11', [MIXED[0]]));
      await tree.rerender(strip(null, [MIXED[0]]));
      expect(tree.getByTestId('fitness-strip-chip')).toHaveTextContent('fitness.activitiesCount');
    });

    vaultIt('says rest day for a pinned day with no activity, and keys no sport', async () => {
      const tree = await render(strip('2026-03-11', [MIXED[0]]));
      expect(tree.getByTestId('fitness-strip-chip')).toHaveTextContent('fitness.restDay');
      expect(tree.queryByTestId('fitness-strip-key-Ride')).toBeNull();
    });

    vaultIt('keys sports of one group as that group, once', async () => {
      const tree = await render(
        strip(null, [
          withLoad(activity('r1', '2026-03-10'), 'Ride', 50),
          withLoad(activity('v1', '2026-03-11'), 'VirtualRide', 40),
          withLoad(activity('g1', '2026-03-12'), 'GravelRide', 30),
        ])
      );

      expect(tree.getByTestId('fitness-strip-key-Ride')).toBeTruthy();
      expect(tree.queryByTestId('fitness-strip-key-VirtualRide')).toBeNull();
      expect(tree.queryByTestId('fitness-strip-key-GravelRide')).toBeNull();
    });

    it('keys a window with an unloaded day in the neutral outline the strip draws for it', async () => {
      const tree = await render(
        strip(null, [
          withLoad(activity('r1', '2026-03-10'), 'Ride', 50),
          withLoad(activity('w1', '2026-03-11'), 'Walk', 0),
        ])
      );

      expect(tree.getByTestId('fitness-strip-key-noLoad')).toBeTruthy();
      expect(tree.getByLabelText('fitness.loadUnavailable')).toBeTruthy();
    });

    vaultIt('omits sports and the no-load entry that the window does not show', async () => {
      const tree = await render(strip(null, [withLoad(activity('r1', '2026-03-10'), 'Ride', 50)]));

      expect(tree.getByTestId('fitness-strip-key-Ride')).toBeTruthy();
      expect(tree.queryByTestId('fitness-strip-key-Run')).toBeNull();
      expect(tree.queryByTestId('fitness-strip-key-noLoad')).toBeNull();
    });

    vaultIt('has no legend on a window of rest days', async () => {
      const tree = await render(strip(null, []));

      expect(tree.queryByTestId('fitness-strip-key-Ride')).toBeNull();
      expect(tree.queryByTestId('fitness-strip-key-noLoad')).toBeNull();
    });

    vaultIt(
      'holds the chip row at one caption line for the range total, a day with activities and a rest day',
      async () => {
        const rows = [];
        const cases: [string | null, FeedCard[]][] = [
          [null, MIXED],
          ['2026-03-10', MIXED],
          ['2026-03-12', [MIXED[0], MIXED[1]]],
        ];
        for (const [day, activities] of cases) {
          const tree = await render(strip(day, activities));
          const row = StyleSheet.flatten(tree.getByTestId('fitness-strip-chip-row').props.style);
          rows.push({ minHeight: row.minHeight, marginBottom: row.marginBottom });
          tree.unmount();
        }
        const caption = { minHeight: typography.caption.lineHeight, marginBottom: undefined };
        expect(rows).toEqual([caption, caption, caption]);
      }
    );

    vaultIt(
      'keys five loaded families and a no-load day in one row that does not wrap',
      async () => {
        const tree = await render(
          strip(null, [
            withLoad(activity('r1', '2026-03-10'), 'Ride', 50),
            withLoad(activity('u1', '2026-03-10'), 'Run', 30),
            withLoad(activity('t1', '2026-03-10'), 'WeightTraining', 25),
            withLoad(activity('s1', '2026-03-11'), 'Swim', 40),
            withLoad(activity('w1', '2026-03-11'), 'Walk', 20),
            withLoad(activity('y1', '2026-03-12'), 'Yoga', 0),
          ])
        );

        expect(tree.getAllByTestId(/^fitness-strip-key-/)).toHaveLength(6);
        const row = StyleSheet.flatten(tree.getByTestId('fitness-strip-chip-row').props.style);
        expect(row.flexWrap).toBeUndefined();
        expect(tree.getByTestId('fitness-strip-chip').props.numberOfLines).toBe(1);
      }
    );
  });
});

describe('activityStripPicker', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('expo-router', 1);
  });

  /**
   * Scenario: a tap on the strip opens the activities of the day under the finger.
   *
   * Expected behaviour: a tap on a day with several activities opens the activity sheet with that
   * day's activities, the chosen id opens that activity, a dismissed sheet opens nothing, a
   * one-activity day skips the sheet, and a rest day opens nothing.
   */

  /** Every tap the strip builds, newest last. */

  /** Lays the strip out at a known width and taps it at x, as the finger would. */

  beforeEach(() => {
    mockPush.mockClear();
    taps.length = 0;
    const tap = Gesture.Tap.bind(Gesture);
    jest.spyOn(Gesture, 'Tap').mockImplementation(() => {
      const gesture = tap();
      taps.push(gesture);
      return gesture;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('the strip activity picker', () => {
    it('opens the sheet with the day activities and opens the chosen one', async () => {
      await tapAt(0);
      const sheet = pushedRoutes()[0];
      expect(sheet.pathname).toBe('sheets/day-activities');

      mockParams.request = sheet.params.request;
      const reader = await renderHook(() => useSheetRequest<'sheets/day-activities'>());
      expect(reader.result.current.input?.activities.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
      await act(() => reader.result.current.resolve('a2'));
      await reader.unmount();
      await act(async () => {});
      expect(pushedRoutes().at(-1)).toBe('/activity/a2');
    });

    it('opens nothing when the sheet is dismissed', async () => {
      await tapAt(0);
      await answerSheet(mockPush, mockParams, null);
      await act(async () => {});
      expect(pushedRoutes()).toHaveLength(1);
    });

    it('opens the activity a pinned link names', async () => {
      const tree = await render(
        <ActivityDotsChart
          data={WELLNESSActivityStripPicker}
          activities={ACTIVITIES.map(dayActivityRow)}
          selectedDate="2026-03-11"
        />
      );
      await act(async () => {
        fireEvent.press(tree.getByRole('link', { name: 'Ride b1' }));
      });
      expect(pushedRoutes().at(-1)).toBe('/activity/b1');
    });

    it('goes straight to the activity on a one-activity day', async () => {
      await tapAt(WIDTH);
      expect(pushedRoutes()).toEqual(['/activity/b1']);
    });
  });
});
