import React, { type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { SectionInlinePlot } from '@/features/activity/components/SectionInlinePlot';
import type { SectionSparkline } from '@/features/routes';
import {
  groupSectionEncounters,
  type SectionEncounterGroup,
} from '@/features/activity/lib/groupSectionEncounters';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';
import { colors, darkColors, sectionPaletteIndex, stroke, trophyMetal } from '@/theme';
import type { ActivityLedgerChange, SectionEncounter } from 'veloqrs';
import { GestureDetector } from 'react-native-gesture-handler';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/i18nMock').keysExcept({
    'sections.bestTime': ({ time }: { time: string }) => `best ${time}`,
  })
);

jest.mock('@/features/routes/components/section/SectionSparkline', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/section/SectionSparkline',
    [
      () => ({
        SectionSparkline: (props: MockSparklineProps) => mockSparkline(props),
      }),
      () => ({
        SectionSparkline: () => null,
      }),
    ]
  )
);

type MockSparklineProps = Partial<ComponentProps<typeof SectionSparkline>>;

const mockSparkline = jest.fn((_props: MockSparklineProps) => null);

function encounter(overrides: Partial<SectionEncounter> & { sectionId: string }): SectionEncounter {
  return {
    sectionType: 'auto',
    sectionName: 'Mont d’Orge',
    direction: 'same',
    distanceMeters: 1200,
    startIndex: 0,
    lapTime: 140,
    lapPace: 2.3,
    isPr: false,
    isRecentPr: false,
    isComplete: true,
    visitCount: 8,
    historyTimes: [],
    historyPaceMetricTexts: [],
    historyPaceImperialTexts: [],
    historyActivityIds: [],
    historyDates: [],
    ...overrides,
  };
}

function renderGroup(
  encounters: SectionEncounter[],
  index = 0,
  sportType = 'Ride',
  isDark = false,
  actionsFor: () => { name: string; label: string; run: () => void }[] = () => []
) {
  const [group] = groupSectionEncounters(encounters);
  return render(
    <SectionInlinePlot
      group={group}
      activityId="act-1"
      sportType={sportType}
      index={index}
      isHighlighted={false}
      isDark={isDark}
      isMetric
      onPress={jest.fn()}
      onSwipeableOpen={jest.fn()}
      renderRightActions={() => null}
      actionsFor={actionsFor}
      swipeableRefs={{ current: new Map() }}
    />
  );
}

function sectionIdInSlot(slot: number): string {
  for (let i = 0; ; i++) {
    if (sectionPaletteIndex(`slot-${i}`) === slot) return `slot-${i}`;
  }
}

function encounterSectionRowScrubRerenders(sectionId: string): SectionEncounter {
  return {
    sectionId,
    sectionType: 'auto',
    sectionName: 'Mont d’Orge',
    direction: 'same',
    distanceMeters: 1200,
    startIndex: 0,
    lapTime: 140,
    lapPace: 2.3,
    isPr: false,
    isRecentPr: false,
    isComplete: true,
    visitCount: 8,
    historyTimes: [],
    historyPaceMetricTexts: [],
    historyPaceImperialTexts: [],
    historyActivityIds: [],
    historyDates: [],
  } as SectionEncounter;
}

function props(
  sectionId: string,
  renderRightActions: jest.Mock<React.ReactNode, [SectionEncounterGroup]>
) {
  const group = groupSectionEncounters([encounterSectionRowScrubRerenders(sectionId)])[0];
  return {
    group,
    activityId: 'act-1',
    sportType: 'Ride',
    index: 0,
    isHighlighted: false,
    isDark: false,
    isMetric: true,
    onPress: jest.fn(),
    onSwipeableOpen: jest.fn(),
    renderRightActions,
    actionsFor: () => [],
    swipeableRefs: { current: new Map() },
  };
}

type Config = Record<string, number>;

const configOf = (gesture: unknown) => (gesture as { config: Config }).config;

function encounterSectionScrubGesture(sectionId: string): SectionEncounter {
  return {
    sectionId,
    sectionType: 'auto',
    sectionName: 'Quarry loop',
    direction: 'same',
    distanceMeters: 1200,
    startIndex: 0,
    lapTime: 140,
    lapPace: 2.3,
    isPr: false,
    isRecentPr: false,
    isComplete: true,
    visitCount: 3,
    historyTimes: [150, 145, 140],
    historyPaceMetricTexts: [],
    historyPaceImperialTexts: [],
    historyActivityIds: ['act-0', 'act-1', 'act-2'],
    historyDates: [1700000000, 1700500000, 1701000000],
  } as unknown as SectionEncounter;
}

afterAll(settleVariants);

describe('sectionInlinePlot', () => {
  beforeAll(() => {
    useVariant('@/features/routes/components/section/SectionSparkline', 0);
  });

  describe('SectionInlinePlot', () => {
    it('shows the engine pace text for a run, not a pace worked out from its speed', async () => {
      const { getByText, queryByText } = await renderGroup(
        [
          encounter({
            sectionId: 'sec-pace',
            distanceMeters: 1000,
            lapTime: 100,
            lapPace: 2.5,
            lapPaceMetricText: '7:11',
            lapPaceImperialText: '11:34',
          }),
        ],
        0,
        'Run'
      );

      expect(getByText('7:11 /km')).toBeTruthy();
      expect(queryByText('6:40 /km')).toBeNull();
    });

    it('shows the engine pace text per 100 metres for a swim', async () => {
      const { getByText, queryByText } = await renderGroup(
        [
          encounter({
            sectionId: 'sec-swim',
            distanceMeters: 100,
            lapTime: 100,
            lapPace: 2.5,
            lapPaceMetricText: '0:41',
            lapPaceImperialText: '0:37',
          }),
        ],
        0,
        'Swim'
      );

      expect(getByText('0:41 /100m')).toBeTruthy();
      expect(queryByText('0:40 /100m')).toBeNull();
    });

    it('shows the absent mark for a run whose pace the engine sent no text for', async () => {
      const { getByText } = await renderGroup(
        [encounter({ sectionId: 'sec-none', lapTime: 100, lapPace: 2.5 })],
        0,
        'Run'
      );

      expect(getByText('--:--')).toBeTruthy();
    });

    it('keeps elapsed time for a ride', async () => {
      const { getByText } = await renderGroup([
        encounter({ sectionId: 'sec-ride', lapTime: 140, lapPace: 2.5 }),
      ]);

      expect(getByText('2:20')).toBeTruthy();
    });

    it('shows one colour key and one name for a section crossed both ways', async () => {
      const { getAllByText, getAllByTestId } = await renderGroup([
        encounter({ sectionId: 'sec-63', direction: 'same' }),
        encounter({ sectionId: 'sec-63', direction: 'reverse' }),
      ]);

      expect(getAllByTestId('section-key-0', { hidden: true })).toHaveLength(1);
      expect(getAllByText('Mont d’Orge', { hidden: true })).toHaveLength(1);
    });

    it('gives each direction its own trophy, so one PR does not claim both', async () => {
      const { queryByTestId } = await renderGroup([
        encounter({ sectionId: 'sec-63', direction: 'same', isPr: true }),
        encounter({ sectionId: 'sec-63', direction: 'reverse', isPr: false }),
      ]);

      expect(queryByTestId('section-inline-trophy-0')).toBeTruthy();
      expect(queryByTestId('section-inline-trophy-0-1')).toBeNull();
    });

    it('draws the PR trophy as the gold mark, with no canvas, in the trophy metal', async () => {
      const { getByTestId, queryByTestId } = await renderGroup([
        encounter({ sectionId: 'sec-63', direction: 'same', isPr: true }),
      ]);

      expect(queryByTestId('section-inline-trophy-0-canvas', { hidden: true })).toBeNull();
      expect(getByTestId('section-inline-trophy-0-glyph', { hidden: true })).toHaveStyle({
        color: trophyMetal(false).top,
      });
    });

    vaultIt(
      'shines the PR trophy and speaks it as a new record when the engine says it is recent',
      async () => {
        const { getByTestId, queryByTestId } = await renderGroup([
          encounter({ sectionId: 'sec-63', direction: 'same', isPr: true, isRecentPr: true }),
        ]);

        expect(queryByTestId('section-inline-trophy-0-canvas', { hidden: true })).toBeTruthy();
        expect(
          getByTestId('section-inline-trophy-0', { hidden: true }).props.accessibilityLabel
        ).toBe('a11y.newPersonalRecord');
      }
    );

    vaultIt(
      'keeps the still trophy and its plain label for a PR the engine does not call recent',
      async () => {
        const { getByTestId, queryByTestId } = await renderGroup([
          encounter({ sectionId: 'sec-63', direction: 'same', isPr: true, isRecentPr: false }),
        ]);

        expect(queryByTestId('section-inline-trophy-0-canvas', { hidden: true })).toBeNull();
        expect(
          getByTestId('section-inline-trophy-0', { hidden: true }).props.accessibilityLabel
        ).toBe('a11y.personalRecord');
      }
    );

    vaultIt.each([false, true])(
      'draws no trophy for an under-coverage pass whether or not it is recent (recent: %s)',
      async (isRecentPr) => {
        const { queryByTestId } = await renderGroup([
          encounter({ sectionId: 'sec-short', isComplete: false, isPr: true, isRecentPr }),
        ]);

        expect(queryByTestId('section-inline-trophy-0', { hidden: true })).toBeNull();
      }
    );

    it('labels an under-coverage pass without a trophy', async () => {
      const { getByTestId, queryByTestId } = await renderGroup([
        encounter({ sectionId: 'sec-short', isComplete: false, isPr: true }),
      ]);

      expect(getByTestId('section-inline-partial-0')).toBeTruthy();
      expect(queryByTestId('section-inline-trophy-0')).toBeNull();
    });

    it('does not label a complete pass as partial', async () => {
      const { queryByTestId } = await renderGroup([encounter({ sectionId: 'sec-full' })]);
      expect(queryByTestId('section-inline-partial-0')).toBeNull();
    });

    // Four of the five palette hues are under 3:1 on white, so the key's edge is
    // drawn in the control boundary tone and tells the key from the row.
    it.each([false, true])(
      'outlines the colour key in the control boundary at one point, dark %s',
      async (dark) => {
        const screen = await renderGroup(
          [encounter({ sectionId: sectionIdInSlot(0) })],
          0,
          'Ride',
          dark
        );

        const disc = StyleSheet.flatten(
          screen.getByTestId('section-key-0', { hidden: true }).props.style
        );
        const card = dark ? darkColors.surfaceRaised : colors.surface;

        expect(disc.borderColor).toBe(dark ? darkColors.controlBoundary : colors.controlBoundary);
        expect(disc.borderWidth).toBe(stroke.one);
        expect(contrastRatio(disc.borderColor as string, card)).toBeGreaterThanOrEqual(3);
      }
    );

    it('speaks a partial pass as partial and claims no record for it', async () => {
      const { getByRole } = await renderGroup([
        encounter({ sectionId: 'sec-short', isComplete: false, isPr: true }),
      ]);

      expect(getByRole('button').props.accessibilityLabel).toBe(
        'Mont d’Orge, 1.2 km, 2:20, sections.partial'
      );
    });

    it('offers the swipe actions on the card a screen reader focuses', async () => {
      const hide = jest.fn();
      const { getByRole } = await renderGroup(
        [encounter({ sectionId: 'sec-a11y' })],
        0,
        'Ride',
        false,
        () => [{ name: 'hide', label: 'common.hide', run: hide }]
      );
      const card = getByRole('button');

      expect(card.props.accessibilityActions).toEqual([{ name: 'hide', label: 'common.hide' }]);
      await fireEvent(card, 'accessibilityAction', { nativeEvent: { actionName: 'hide' } });
      expect(hide).toHaveBeenCalledTimes(1);
    });
  });

  describe('SectionInlinePlot hold', () => {
    const touch = {
      persist: () => {},
      currentTarget: 1,
      nativeEvent: {
        changedTouches: [],
        touches: [],
        identifier: 0,
        locationX: 0,
        locationY: 0,
        pageX: 0,
        pageY: 0,
        timestamp: 0,
      },
    };

    function renderCard(onPress: () => void) {
      const [group] = groupSectionEncounters([encounter({ sectionId: 'sec-hold' })]);
      return render(
        <SectionInlinePlot
          group={group}
          activityId="act-1"
          sportType="Ride"
          index={0}
          isHighlighted={false}
          isDark={false}
          isMetric
          onPress={onPress}
          onSwipeableOpen={jest.fn()}
          renderRightActions={() => null}
          actionsFor={() => []}
          swipeableRefs={{ current: new Map() }}
        />
      );
    }

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not press the row when a hold that scrubs the sections is released', () => {
      const onPress = jest.fn();
      const { getByRole } = renderCard(onPress);
      const card = getByRole('button');

      act(() => {
        fireEvent(card, 'responderGrant', touch);
      });
      act(() => {
        jest.advanceTimersByTime(DELIBERATE_HOLD_MS + 50);
      });
      act(() => {
        fireEvent(card, 'responderRelease', touch);
      });
      expect(onPress).not.toHaveBeenCalled();

      act(() => {
        fireEvent(card, 'responderGrant', touch);
      });
      act(() => {
        fireEvent(card, 'responderRelease', touch);
      });
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('presses the row for a tap released before the scrub hold', () => {
      const onPress = jest.fn();
      const { getByRole } = renderCard(onPress);
      const card = getByRole('button');

      act(() => {
        fireEvent(card, 'responderGrant', touch);
      });
      act(() => {
        jest.advanceTimersByTime(DELIBERATE_HOLD_MS - 100);
      });
      act(() => {
        fireEvent(card, 'responderRelease', touch);
      });
      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });

  describe('the card header', () => {
    it('opens the section through the shared navigation row', () => {
      const screen = renderGroup([encounter({ sectionId: 'weir' })]);

      const header = screen.getByTestId('section-open-0', { hidden: true });

      expect(within(header).getByTestId('row-chevron', { hidden: true })).toBeTruthy();
      expect(within(header).getByText('Mont d’Orge', { hidden: true })).toBeTruthy();
    });
  });
});

describe('sectionRowScrubRerenders', () => {
  beforeAll(() => {
    useVariant('@/features/routes/components/section/SectionSparkline', 1);
  });

  /**
   * Scenario: one scrub tick on the sections tab re-rendered every visible row,
   * because each row was handed a fresh `renderRightActions` closure built in the
   * list's render item. Each row is a Swipeable, a Pressable and up to two
   * sparklines, so the cost scales with the sections the activity matched.
   *
   * Expected behaviour: only the row whose highlight changed re-renders. The row
   * builds its own swipe-action closure from the group it already holds, so the
   * prop the list passes is one stable function for every row.
   */

  describe('section row scrub re-renders', () => {
    /**
     * The list passes one stable function for every row, so the memo can hold.
     * The row builds the per-group closure itself, from the group it already has,
     * which is why the group has to reach the callback.
     */
    it('hands the swipe actions the row its own group', async () => {
      const renderRightActions = jest.fn<React.ReactNode, [SectionEncounterGroup]>(() => null);
      const p = props('s1', renderRightActions);

      await render(<SectionInlinePlot {...p} />);

      expect(renderRightActions).toHaveBeenCalled();
      for (const call of renderRightActions.mock.calls) {
        expect(call[0]).toBe(p.group);
      }
    });
  });
});

describe('sectionScrubGesture', () => {
  beforeAll(() => {
    useVariant('@/features/routes/components/section/SectionSparkline', 1);
  });

  /**
   * Scenario: the Sections tab scrub is a hold then a drag on a row's plot.
   *
   * Expected behaviour: it waits for the deliberate hold, and a sideways move
   * before that fails it, so a row swipe stays a swipe. Each row's plot carries
   * its own gesture, since one gesture attached to several detectors loses its
   * handler when any of those rows unmounts.
   */

  describe('the scrub on section rows', () => {
    const handlers = { start: jest.fn(), move: jest.fn(), end: jest.fn() };
    const row = (sectionId: string, index: number) => (
      <SectionInlinePlot
        group={groupSectionEncounters([encounterSectionScrubGesture(sectionId)])[0]}
        activityId="act-2"
        sportType="Ride"
        index={index}
        isHighlighted={false}
        isDark={false}
        isMetric
        onPress={jest.fn()}
        onSwipeableOpen={jest.fn()}
        renderRightActions={() => null}
        actionsFor={() => []}
        swipeableRefs={{ current: new Map() }}
        scrubHandlers={handlers}
      />
    );

    it('gives each row its own gesture, held for the deliberate hold', async () => {
      const tree = await render(
        <>
          {row('loop-1', 0)}
          {row('loop-2', 1)}
        </>
      );

      const scrubs = tree
        .UNSAFE_getAllByType(GestureDetector)
        .map((d) => d.props.gesture)
        .filter((g) => configOf(g)?.activateAfterLongPress === DELIBERATE_HOLD_MS);
      expect(scrubs).toHaveLength(2);
      expect(scrubs[0]).not.toBe(scrubs[1]);
    });

    it('fails on a sideways move before the hold, leaving the swipe to the row', async () => {
      const tree = await render(row('loop-1', 0));

      const scrub = tree
        .UNSAFE_getAllByType(GestureDetector)
        .map((d) => configOf(d.props.gesture))
        .find((c) => c?.activateAfterLongPress === DELIBERATE_HOLD_MS);
      expect(scrub?.failOffsetXStart).toBeLessThan(0);
      expect(scrub?.failOffsetXEnd).toBeGreaterThan(0);
    });
  });

  /**
   * Scenario: this activity's pass changed a section, and the engine named the change on the
   * section's row.
   * Expected behaviour: the row draws the change's headline on its own line inside the card, a
   * press on it opens that history entry, and a row with no change draws no line.
   */
  describe('the change the activity took part in', () => {
    const change = {
      eventId: 41,
      sectionId: 'mont-d-orge',
      sectionName: 'Mont d’Orge',
      sectionType: 'auto',
      at: '2026-09-12 08:15:00',
      kind: 'recut',
      relation: 'around',
      available: true,
      summary: { lengthBefore: 3000, lengthAfter: 1500, moved: 'end' },
    } as unknown as ActivityLedgerChange;

    it('draws the headline under the plot and opens the entry on a press', () => {
      const [group] = groupSectionEncounters([encounter({ sectionId: 'mont-d-orge' })]);
      const onOpenChange = jest.fn();
      const screen = render(
        <SectionInlinePlot
          group={group}
          activityId="act-1"
          sportType="Ride"
          index={0}
          isHighlighted={false}
          isDark={false}
          isMetric
          onPress={jest.fn()}
          onSwipeableOpen={jest.fn()}
          renderRightActions={() => null}
          actionsFor={() => []}
          swipeableRefs={{ current: new Map() }}
          change={change}
          onOpenChange={onOpenChange}
        />
      );
      const line = screen.getByTestId('section-inline-change-0', { hidden: true });
      expect(within(line).getByText(/\S/, { hidden: true })).toBeTruthy();
      fireEvent.press(line);
      expect(onOpenChange).toHaveBeenCalledWith(change);
    });

    it('draws no line for a section no change names', () => {
      const screen = renderGroup([encounter({ sectionId: 'mont-d-orge' })]);
      expect(screen.queryByTestId('section-inline-change-0', { hidden: true })).toBeNull();
    });
  });
});
