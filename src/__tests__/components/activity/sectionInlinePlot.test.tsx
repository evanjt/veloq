/**
 * Scenario: Section 63 crossed forward and back filled cards 1 and 2 on the
 * activity Sections tab, so one section carried two index numbers.
 *
 * Expected behaviour: one card per section, one index, and a row per
 * direction inside it.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, within, type RenderAPI } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import { SectionInlinePlot } from '@/features/activity/components/SectionInlinePlot';
import { groupSectionEncounters } from '@/features/activity/lib/groupSectionEncounters';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';
import { colors, darkColors, sectionPalette, sectionPaletteIndex, stroke } from '@/theme';
import type { SectionEncounter } from 'veloqrs';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

const mockSparkline = jest.fn((_props: { showRange?: boolean }) => null);
jest.mock('@/features/routes/components/section/SectionSparkline', () => ({
  SectionSparkline: (props: { showRange?: boolean }) => mockSparkline(props),
}));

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

function relativeLuminance(hex: string): number {
  const srgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = srgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The flattened style of the nearest filled view behind a piece of text. */
function filledAncestorStyle(screen: RenderAPI, text: string): Record<string, unknown> {
  const label = screen.getByText(text, { hidden: true });
  for (let node = label.parent; node; node = node.parent) {
    const style = typeof node.props.style === 'function' ? null : node.props.style;
    const flat: Record<string, unknown> = StyleSheet.flatten(style) ?? {};
    if (typeof flat.backgroundColor === 'string' && flat.backgroundColor !== 'transparent') {
      return flat;
    }
  }
  throw new Error(`nothing is drawn behind ${text}`);
}

/** The colour of a piece of text and of the nearest fill drawn behind it. */
function inkAndGround(screen: RenderAPI, text: string): [string, string] {
  const label = screen.getByText(text, { hidden: true });
  const ink = StyleSheet.flatten(label.props.style)?.color as string;
  return [ink, filledAncestorStyle(screen, text).backgroundColor as string];
}

/** A section id whose palette slot is `slot`, found the way the map finds it. */
function sectionIdInSlot(slot: number): string {
  for (let i = 0; ; i++) {
    if (sectionPaletteIndex(`slot-${i}`) === slot) return `slot-${i}`;
  }
}

/** Whether a Text node sits inside another Text, where it wraps with the run around it. */
function insideTextRun(node: ReactTestInstance): boolean {
  for (let up = node.parent; up; up = up.parent) {
    const type: unknown = up.type;
    if (type === 'Text') return true;
  }
  return false;
}

/** The nearest host node above `node`, which is its parent as layout sees it. */
function hostParent(node: ReactTestInstance): ReactTestInstance | null {
  for (let up = node.parent; up; up = up.parent) {
    if (typeof up.type === 'string') return up;
  }
  return null;
}

const TRAVERSALS_WORD = 'sections.traversalsCount';

function historied(): SectionEncounter {
  return encounter({
    sectionId: 'sec-63',
    historyTimes: [140, 150],
    historyActivityIds: ['act-1', 'act-0'],
    historyDates: [1_700_000_000, 1_700_086_400],
  });
}

async function layOutRow(screen: RenderAPI, width: number) {
  await act(() => {
    screen.getByTestId('section-inline-row-0').props.onLayout({
      nativeEvent: { layout: { width, height: 40 } },
    });
  });
}

/** Reports each measured word of the meta line at the width `wordWidth` gives it. */
async function layOutMetaWords(screen: RenderAPI, wordWidth: (word: string) => number) {
  const probes = screen.getAllByTestId(/^section-inline-measure-0-\d+$/, {
    includeHiddenElements: true,
  });
  await act(() => {
    for (const probe of probes) {
      probe.props.onLayout({
        nativeEvent: { layout: { width: wordWidth(probe.props.children), height: 16 } },
      });
    }
  });
}

describe('SectionInlinePlot row layout', () => {
  const slowSecond = () =>
    encounter({
      sectionId: 'sec-climb',
      rank: 2,
      distanceMeters: 12_400,
      lapTime: 4_500,
      lapPace: 0.6,
      lapPaceMetricText: '27:47',
      visitCount: 124,
      historyTimes: [4_500, 4_400],
      historyActivityIds: ['act-1', 'act-0'],
      historyDates: [1_700_000_000, 1_700_086_400],
    });

  beforeEach(() => mockSparkline.mockClear());

  vaultIt('prints the pace as its own line that cannot break between value and unit', async () => {
    const { getByText } = await renderGroup([slowSecond()], 0, 'Run');

    const pace = getByText('27:47 /km');

    expect(insideTextRun(pace)).toBe(false);
    expect(pace.props.numberOfLines).toBe(1);
  });

  vaultIt('gives the medal and the plot their own slots beside the text column', async () => {
    const { getByTestId } = await renderGroup([slowSecond()], 0, 'Run');

    const row = getByTestId('section-inline-row-0');
    const text = getByTestId('section-inline-text-0');
    const markers = getByTestId('section-inline-markers-0');
    const plot = getByTestId('section-inline-sparkline-0');

    // Compared as booleans: a failed match on a node would print the whole tree.
    expect([text, markers, plot].map((slot) => hostParent(slot) === row)).toEqual([
      true,
      true,
      true,
    ]);
    expect(markers).toContainElement(getByTestId('section-inline-place-0'));
    expect(insideTextRun(getByTestId('section-inline-place-0'))).toBe(false);
    expect(StyleSheet.flatten(markers.props.style)?.flexShrink).toBe(0);
    expect(StyleSheet.flatten(plot.props.style)?.flexShrink).toBe(0);
    expect(StyleSheet.flatten(text.props.style)).toEqual(
      expect.objectContaining({ flex: 1, minWidth: 0 })
    );
  });

  vaultIt('keeps the trophy and the partial word in the marker slot', async () => {
    const { getByTestId } = await renderGroup([
      encounter({ sectionId: 'sec-a', direction: 'same', isPr: true }),
      encounter({ sectionId: 'sec-a', direction: 'reverse', isComplete: false }),
    ]);

    expect(getByTestId('section-inline-markers-0')).toContainElement(
      getByTestId('section-inline-trophy-0')
    );
    expect(getByTestId('section-inline-markers-0-1')).toContainElement(
      getByTestId('section-inline-partial-0-1')
    );
  });

  vaultIt('drops the range labels once the row is too narrow for them and the pace', async () => {
    const screen = await renderGroup([slowSecond()], 0, 'Run');
    expect(mockSparkline).toHaveBeenLastCalledWith(expect.objectContaining({ showRange: true }));

    await act(() => {
      screen.getByTestId('section-inline-row-0').props.onLayout({
        nativeEvent: { layout: { width: 280, height: 40 } },
      });
    });

    expect(mockSparkline).toHaveBeenLastCalledWith(expect.objectContaining({ showRange: false }));
  });

  vaultIt(
    'keeps the distance and traversals line beside the pace while its widest word fits',
    async () => {
      const screen = await renderGroup([historied()], 0, 'Ride');

      await layOutRow(screen, 375);
      await layOutMetaWords(screen, (word) => (word === TRAVERSALS_WORD ? 60 : 20));

      const text = screen.getByTestId('section-inline-text-0');
      expect(hostParent(screen.getByTestId('section-inline-meta-0')) === text).toBe(true);
    }
  );

  vaultIt(
    'moves the distance and traversals line onto its own line at narrow width and text size 1.3',
    async () => {
      const screen = await renderGroup([historied()], 0, 'Ride');

      await layOutRow(screen, 260);
      await layOutMetaWords(screen, (word) => (word === TRAVERSALS_WORD ? 120 : 20));

      const row = screen.getByTestId('section-inline-row-0');
      expect(hostParent(screen.getByTestId('section-inline-meta-0')) === row).toBe(true);
    }
  );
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

  it('shows one index and one name for a section crossed both ways', async () => {
    const { getAllByText, queryByText } = await renderGroup([
      encounter({ sectionId: 'sec-63', direction: 'same' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse' }),
    ]);

    expect(getAllByText('1', { hidden: true })).toHaveLength(1);
    expect(getAllByText('Mont d’Orge', { hidden: true })).toHaveLength(1);
    expect(queryByText('2')).toBeNull();
  });

  vaultIt('marks each direction inside the card', async () => {
    const { getByText } = await renderGroup([
      encounter({ sectionId: 'sec-63', direction: 'same' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse' }),
    ]);

    expect(getByText('→')).toBeTruthy();
    expect(getByText('↩')).toBeTruthy();
  });

  vaultIt('leaves a single forward crossing unmarked', async () => {
    const { queryByText } = await renderGroup([encounter({ sectionId: 'sec-70' })]);

    expect(queryByText('→')).toBeNull();
    expect(queryByText('↩')).toBeNull();
  });

  vaultIt('marks a single reverse crossing, which is not the default direction', async () => {
    const { getByText } = await renderGroup([
      encounter({ sectionId: 'sec-70', direction: 'reverse' }),
    ]);

    expect(getByText('↩')).toBeTruthy();
  });

  it('gives each direction its own trophy, so one PR does not claim both', async () => {
    const { queryByTestId } = await renderGroup([
      encounter({ sectionId: 'sec-63', direction: 'same', isPr: true }),
      encounter({ sectionId: 'sec-63', direction: 'reverse', isPr: false }),
    ]);

    expect(queryByTestId('section-inline-trophy-0')).toBeTruthy();
    expect(queryByTestId('section-inline-trophy-0-1')).toBeNull();
  });

  vaultIt.each([
    [2, 'sections.placeSecond'],
    [3, 'sections.placeThird'],
  ])('marks place %i beside the trophy slot with its label', async (rank, label) => {
    const { getByTestId, queryByTestId } = await renderGroup([
      encounter({ sectionId: 'sec-podium', rank }),
    ]);

    expect(getByTestId('section-inline-place-0').props.accessibilityLabel).toBe(label);
    expect(queryByTestId('section-inline-trophy-0')).toBeNull();
  });

  vaultIt.each([4, undefined])('draws no place mark for rank %s', async (rank) => {
    const { queryByTestId } = await renderGroup([
      encounter({ sectionId: 'sec-podium', ...(rank === undefined ? {} : { rank }) }),
    ]);

    expect(queryByTestId('section-inline-place-0')).toBeNull();
  });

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

  vaultIt('shows neither direction nor visits for a partial-direction pass', async () => {
    const { getByTestId, queryByText } = await renderGroup([
      encounter({ sectionId: 'sec-short', direction: 'partial', isComplete: false, visitCount: 0 }),
    ]);

    expect(getByTestId('section-inline-partial-0')).toBeTruthy();
    expect(queryByText('→')).toBeNull();
    expect(queryByText('↩')).toBeNull();
    expect(queryByText(/0 routes.visits/)).toBeNull();
  });

  // The index number matches its section's colour on the map, and the palette
  // is drawn for map lines: four of the five hues are under 3:1 on white.
  vaultIt.each(
    sectionPalette.flatMap((hue, slot) => [
      [hue, slot, false],
      [hue, slot, true],
    ])
  )(
    'draws the index number for %s, slot %i, at 4.5:1 on its ground (dark %s)',
    async (_hue, slot, dark) => {
      const screen = await renderGroup(
        [encounter({ sectionId: sectionIdInSlot(slot as number) })],
        0,
        'Ride',
        dark as boolean
      );

      const [ink, ground] = inkAndGround(screen, '1');

      expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(4.5);
    }
  );

  vaultIt('keeps the section colour beside the index number', async () => {
    const slot = 4;
    const screen = await renderGroup([encounter({ sectionId: sectionIdInSlot(slot) })]);

    const [, ground] = inkAndGround(screen, '1');

    expect(ground).toBe(sectionPalette[slot]);
  });

  // Four of the five palette hues are under 3:1 on white, so the disc's edge is
  // drawn in the control boundary tone and tells the disc from the card.
  it.each([false, true])(
    'outlines the index disc in the control boundary at one point, dark %s',
    async (dark) => {
      const screen = await renderGroup(
        [encounter({ sectionId: sectionIdInSlot(0) })],
        0,
        'Ride',
        dark
      );

      const disc = filledAncestorStyle(screen, '1');
      const card = dark ? darkColors.surfaceRaised : colors.surface;

      expect(disc.borderColor).toBe(dark ? darkColors.controlBoundary : colors.controlBoundary);
      expect(disc.borderWidth).toBe(stroke.one);
      expect(contrastRatio(disc.borderColor as string, card)).toBeGreaterThanOrEqual(3);
    }
  );

  vaultIt(
    'speaks each direction with its distance, traversals, lap, record and place',
    async () => {
      const { getByRole } = await renderGroup([
        encounter({
          sectionId: 'sec-63',
          direction: 'same',
          isPr: true,
          historyTimes: [140, 150],
          historyActivityIds: ['act-1', 'act-0'],
          historyDates: [1_700_000_000, 1_700_086_400],
        }),
        encounter({ sectionId: 'sec-63', direction: 'reverse', lapTime: 150, rank: 2 }),
      ]);

      expect(getByRole('button').props.accessibilityLabel).toBe(
        'Mont d’Orge, sections.forward, 1.2 km, sections.traversalsCount, 2:20, a11y.personalRecord, ' +
          'charts.summary.series, sections.reverse, 1.2 km, 2:30, sections.placeSecond'
      );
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

  vaultIt('speaks the record trophy rather than leaving it a bare icon', async () => {
    const { getByTestId } = await renderGroup([encounter({ sectionId: 'sec-pr', isPr: true })]);

    const trophy = getByTestId('section-inline-trophy-0');
    expect(trophy.props.accessible).toBe(true);
    expect(trophy.props.accessibilityLabel).toBe('a11y.personalRecord');
  });

  vaultIt('reports the whole card height once, not one height per direction', async () => {
    const onRowHeight = jest.fn();
    const [group] = groupSectionEncounters([
      encounter({ sectionId: 'sec-63', direction: 'same' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse' }),
    ]);
    const { getByTestId } = await render(
      <SectionInlinePlot
        group={group}
        activityId="act-1"
        index={2}
        isHighlighted={false}
        isDark={false}
        isMetric
        onPress={jest.fn()}
        onSwipeableOpen={jest.fn()}
        onRowHeight={onRowHeight}
        renderRightActions={() => null}
        actionsFor={() => []}
        swipeableRefs={{ current: new Map() }}
      />
    );

    getByTestId('section-inline-plot-2').props.onLayout({
      nativeEvent: { layout: { height: 94 } },
    });

    expect(onRowHeight).toHaveBeenCalledTimes(1);
    expect(onRowHeight).toHaveBeenCalledWith(2, 94);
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
