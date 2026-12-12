import React from 'react';
import { FlatList, Alert, StyleSheet } from 'react-native';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import { ActivitySectionsSection } from '@/features/activity/components/ActivitySectionsSection';
import { duration, swipeAction } from '@/theme';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostSelection } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useMapSheetStops, restingStop } from '@/shared/app/mapSheetStop';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { SectionEncounter } from 'veloqrs';
import type { SectionEncounterGroup } from '@/features/activity/lib/groupSectionEncounters';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/features/activity/components/SectionInlinePlot', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/SectionInlinePlot',
    [
      () => ({
        SectionInlinePlot: () => null,
      }),
      () => ({
        SectionInlinePlot: (props: {
          group: { sectionId: string };
          isHighlighted: boolean;
          onPress: (id: string) => void;
          onOpen: (id: string) => void;
        }) => {
          const { Pressable } = require('react-native');
          const id = props.group.sectionId;
          return (
            <>
              <Pressable
                testID={`row-${id}`}
                accessibilityState={{ selected: props.isHighlighted }}
                onPress={() => props.onPress(id)}
              />
              <Pressable testID={`open-${id}`} onPress={() => props.onOpen(id)} />
            </>
          );
        },
      }),
      () => ({
        SectionInlinePlot: (props: unknown) => mockSectionInlinePlot(props),
      }),
    ]
  )
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes', [
    () => ({ DataRangeFooter: () => null }),
    () => ({
      ...jest.requireActual('@/features/routes/components/SectionSwipeAction'),
      DataRangeFooter: () => null,
      removeSectionWithUndo: jest.requireActual('@/features/routes/lib/sectionVisibility')
        .removeSectionWithUndo,
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({ isEngineReady: () => true, getEngine: () => null }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ disableSection: mockDisableSection }),
    }),
  ])
);

jest.mock('@/shared/app/MapSheetCards', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/MapSheetCards', [
    () => jest.requireActual('@/shared/app/MapSheetCards'),
    () => ({ useOpenDetail: () => mockOpen }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
  ])
);

function encounters() {
  const list = Array.from({ length: 12 }, (_, i) => ({
    sectionId: `trail-${i}`,
    direction: 'same',
  }));
  list.splice(3, 0, { sectionId: 'trail-2', direction: 'reverse' });
  return list;
}

function renderList(props: {
  focusSectionId: string | null;
  onHighlightedSectionIdChange?: jest.Mock;
  onFocusHandled?: jest.Mock;
}) {
  const element = (focusSectionId: string | null) => (
    <ActivitySectionsSection
      activityId="a1"
      sportType="Ride"
      encounters={encounters() as never}
      isDark={false}
      isMetric
      cacheDays={30}
      highlightedSectionId={null}
      onHighlightedSectionIdChange={props.onHighlightedSectionIdChange ?? jest.fn()}
      removeSection={jest.fn()}
      focusSectionId={focusSectionId}
      onFocusHandled={props.onFocusHandled ?? jest.fn()}
    />
  );
  const screen = render(element(props.focusSectionId));
  return { ...screen, focus: (id: string | null) => screen.rerender(element(id)) };
}

const mockOpen = jest.fn();

const encountersSectionRowFocus = [
  { sectionId: 'trail-0', direction: 'same' },
  { sectionId: 'trail-1', direction: 'same' },
];

const mockSectionInlinePlot = jest.fn((_props: unknown) => null);

const mockDisableSection = jest.fn(() => true);

function encounter(sectionId: string, sectionType: string): SectionEncounter {
  return {
    sectionId,
    sectionType,
    sectionName: 'Hill',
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
  } as SectionEncounter;
}

async function plotProps(sectionId: string, sectionType: string, removeSection: jest.Mock) {
  mockSectionInlinePlot.mockClear();
  await render(
    <ActivitySectionsSection
      activityId="a1"
      sportType="Ride"
      encounters={[encounter(sectionId, sectionType)]}
      isDark={false}
      isMetric
      cacheDays={30}
      highlightedSectionId={null}
      onHighlightedSectionIdChange={jest.fn()}
      removeSection={removeSection}
    />
  );

  const received = mockSectionInlinePlot.mock.calls[0]?.[0];
  if (!received) throw new Error('SectionInlinePlot was not rendered');
  return received as {
    group: SectionEncounterGroup;
    renderRightActions: (
      group: SectionEncounterGroup,
      progress: unknown,
      drag: { value: number }
    ) => React.ReactNode;
    actionsFor: (
      group: SectionEncounterGroup
    ) => { name: string; label: string; run: () => void }[];
  };
}

async function swipeActions(sectionId: string, sectionType: string, removeSection: jest.Mock) {
  const props = await plotProps(sectionId, sectionType, removeSection);
  const actions = props.renderRightActions(props.group, null, { value: -80 });
  if (!React.isValidElement(actions)) throw new Error('Swipe actions were not rendered');
  return await render(actions);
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

function labelContrast(swipe: ReturnType<typeof render>, label: string): number {
  const text = swipe.getByText(label);
  const ink = StyleSheet.flatten(text.props.style).color as string;
  for (let node = text.parent; node; node = node.parent) {
    const fill = StyleSheet.flatten(node.props.style)?.backgroundColor;
    if (typeof fill === 'string') return contrastRatio(ink, fill);
  }
  throw new Error(`nothing is drawn behind ${label}`);
}

function renderTab(encounterCount: number) {
  const encounters = Array.from({ length: encounterCount }, (_, i) => ({
    sectionId: `s${i}`,
  }));
  return render(
    <ActivitySectionsSection
      activityId="a1"
      sportType="Ride"
      encounters={encounters as never}
      isDark={false}
      isMetric
      cacheDays={30}
      highlightedSectionId={null}
      onHighlightedSectionIdChange={jest.fn()}
      removeSection={jest.fn()}
    />
  );
}

afterAll(settleVariants);

describe('ActivitySectionsSection', () => {
  beforeAll(() => {
    useVariant('@/features/activity/components/SectionInlinePlot', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/MapSheetCards', 0);
    useVariant('veloqrs', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('sectionMarkerFocus', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/SectionInlinePlot', 0);
      useVariant('@/features/routes', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/MapSheetCards', 0);
      useVariant('veloqrs', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the athlete taps the ninth section's marker on the activity map,
     * and the Sections tab opens on a list of twelve.
     *
     * Expected behaviour: the list scrolls that section's card to the middle and
     * marks it for the hold duration, then clears the mark and reports the focus
     * handled so a second tap on the same marker scrolls again.
     */

    // Twelve sections, the third crossed both ways, so it draws one card and the
    // card index is not the encounter index.

    describe('a section marker tap brings its card into view', () => {
      let scrollToIndex: jest.SpyInstance;

      beforeEach(() => {
        jest.useFakeTimers();
        scrollToIndex = jest
          .spyOn(FlatList.prototype, 'scrollToIndex')
          .mockImplementation(() => {});
      });

      afterEach(() => {
        scrollToIndex.mockRestore();
        jest.useRealTimers();
      });

      it('scrolls the tapped section card to the middle of the list', () => {
        renderList({ focusSectionId: 'trail-9' });
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).toHaveBeenCalledWith(
          expect.objectContaining({ index: 9, viewPosition: 0.5 })
        );
      });

      it('counts a section crossed both ways as one card', () => {
        renderList({ focusSectionId: 'trail-4' });
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).toHaveBeenCalledWith(expect.objectContaining({ index: 4 }));
      });

      it('leaves the mark to the map selection, so the list neither sets nor clears it', () => {
        const onHighlightedSectionIdChange = jest.fn();
        renderList({ focusSectionId: 'trail-9', onHighlightedSectionIdChange });
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).toHaveBeenCalledWith(expect.objectContaining({ index: 9 }));

        act(() => jest.advanceTimersByTime(duration.hold * 2));
        expect(onHighlightedSectionIdChange).not.toHaveBeenCalled();
      });

      it('reports the focus handled so the same marker can be tapped again', () => {
        const onFocusHandled = jest.fn();
        const screen = renderList({ focusSectionId: 'trail-9', onFocusHandled });
        act(() => jest.runOnlyPendingTimers());
        expect(onFocusHandled).toHaveBeenCalledTimes(1);

        screen.focus(null);
        screen.focus('trail-9');
        act(() => jest.runOnlyPendingTimers());
        expect(onFocusHandled).toHaveBeenCalledTimes(2);
        expect(scrollToIndex.mock.calls.filter(([arg]) => arg.index === 9).length).toBe(2);
      });

      it('keeps the focus held when the list is unmounted before the scroll, so the remount scrolls', () => {
        const onFocusHandled = jest.fn();
        const first = renderList({ focusSectionId: 'trail-9', onFocusHandled });
        first.unmount();
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).not.toHaveBeenCalled();
        expect(onFocusHandled).not.toHaveBeenCalled();

        renderList({ focusSectionId: 'trail-9', onFocusHandled });
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).toHaveBeenCalledWith(expect.objectContaining({ index: 9 }));
        expect(onFocusHandled).toHaveBeenCalledTimes(1);
      });

      it('does nothing for a section the list does not hold, and waits for it', () => {
        const onFocusHandled = jest.fn();
        const onHighlightedSectionIdChange = jest.fn();
        renderList({ focusSectionId: 'trail-99', onFocusHandled, onHighlightedSectionIdChange });
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).not.toHaveBeenCalled();
        expect(onHighlightedSectionIdChange).not.toHaveBeenCalled();
        expect(onFocusHandled).not.toHaveBeenCalled();
      });

      vaultIt('scrolls nowhere without a focus', () => {
        renderList({ focusSectionId: null });
        act(() => jest.runOnlyPendingTimers());
        expect(scrollToIndex).not.toHaveBeenCalled();
      });
    });
  });

  describe('sectionRowFocus', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/SectionInlinePlot', 1);
      useVariant('@/features/routes', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/MapSheetCards', 1);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the athlete taps a section row on an activity card in a map sheet.
     *
     * Expected behaviour: the first tap writes the selection, lowers the sheet to Peek and marks the
     * row, and opens no card. A tap on the marked row, or on its chevron, opens the section card.
     */

    describe('a section row tap shows the section on the map', () => {
      let key: string;

      function card(highlightedSectionId: string | null = null) {
        return (
          <MapSheetCardContext.Provider
            value={{ hostKey: key, index: 0, onTop: true, opens: () => true } as never}
          >
            <ActivitySectionsSection
              activityId="a1"
              sportType="Ride"
              encounters={encountersSectionRowFocus as never}
              isDark={false}
              isMetric
              cacheDays={30}
              highlightedSectionId={highlightedSectionId}
              onHighlightedSectionIdChange={jest.fn()}
              removeSection={jest.fn()}
            />
          </MapSheetCardContext.Provider>
        );
      }

      function mount() {
        return render(card());
      }

      beforeEach(() => {
        mockOpen.mockClear();
        useMapSheetHosts.setState({ hosts: {} });
        useMapSheetStops.setState({ sheets: {}, presenters: {} });
        key = openHost('activity', 'a1');
      });

      it('writes the selection, lowers the sheet and opens no card', () => {
        const screen = mount();
        act(() => {
          useMapSheetStops.setState({ sheets: { [key]: { stop: 2, toolReturn: null } as never } });
        });

        fireEvent.press(screen.getByTestId('row-trail-1'));

        expect(hostSelection(key, 0)).toEqual({ kind: 'section', id: 'trail-1' });
        expect(restingStop(key)).toBe(0);
        expect(screen.getByTestId('row-trail-1').props.accessibilityState.selected).toBe(true);
        expect(screen.getByTestId('row-trail-0').props.accessibilityState.selected).toBe(false);
        expect(mockOpen).not.toHaveBeenCalled();
      });

      it('opens the card on a second tap of the marked row', () => {
        const screen = mount();
        fireEvent.press(screen.getByTestId('row-trail-1'));
        fireEvent.press(screen.getByTestId('row-trail-1'));
        expect(mockOpen).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'section', id: 'trail-1' })
        );
      });

      it('opens the card from the chevron without marking the row', () => {
        const screen = mount();
        fireEvent.press(screen.getByTestId('open-trail-0'));
        expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'trail-0' }));
        expect(hostSelection(key, 0)).toBeNull();
      });

      it('marks the scrubbed row while the scrub lasts and the held row once it ends', () => {
        const screen = mount();
        fireEvent.press(screen.getByTestId('row-trail-1'));

        screen.rerender(card('trail-0'));
        expect(screen.getByTestId('row-trail-0').props.accessibilityState.selected).toBe(true);
        expect(screen.getByTestId('row-trail-1').props.accessibilityState.selected).toBe(false);
        expect(hostSelection(key, 0)).toEqual({ kind: 'section', id: 'trail-1' });
      });
    });
  });

  describe('sectionSwipeActions', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/SectionInlinePlot', 2);
      useVariant('@/features/routes', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/MapSheetCards', 0);
      useVariant('veloqrs', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /** The label's ink against the fill of the action it sits on. */

    describe('activity section swipe actions', () => {
      vaultIt.each([
        ['custom', 'common.delete'],
        ['auto', 'common.remove'],
      ])('draws the %s section action label at 4.5:1 on its fill', async (sectionType, label) => {
        const swipe = await swipeActions('s1', sectionType, jest.fn());

        expect(labelContrast(swipe, label)).toBeGreaterThanOrEqual(4.5);
      });

      vaultIt('draws removing a detected section as the sections list draws it', async () => {
        const swipe = await swipeActions('s1', 'auto', jest.fn());
        const text = swipe.getByText('common.remove');
        let fill: unknown;
        for (let node = text.parent; node && fill === undefined; node = node.parent) {
          fill = StyleSheet.flatten(node.props.style)?.backgroundColor;
        }

        expect(fill).toBe(swipeAction.hide.bg);
        expect(StyleSheet.flatten(text.props.style).color).toBe(swipeAction.hide.text);
        expect(swipe.UNSAFE_getByType(MaterialCommunityIcons).props.name).toBe(
          'minus-circle-outline'
        );
      });

      vaultIt.each([
        ['custom', 'delete'],
        ['auto', 'remove'],
      ])(
        'names the %s section action by a copy-free id the flows can tap',
        async (sectionType, kind) => {
          const removeSection = jest.fn();
          const swipe = await swipeActions('s1', sectionType, removeSection);

          await fireEvent.press(swipe.getByTestId(`section-swipe-${kind}`));
          if (kind === 'remove') expect(mockDisableSection).toHaveBeenCalledWith('s1');
        }
      );

      it('deletes a custom section after confirmation even with a nonstandard id', async () => {
        const removeSection = jest.fn().mockResolvedValue(undefined);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const swipe = await swipeActions('foreign-id', 'custom', removeSection);

        await fireEvent.press(swipe.getByText('common.delete'));
        expect(alert).toHaveBeenCalledWith(
          'sections.deleteSection',
          expect.any(String),
          expect.any(Array),
          expect.objectContaining({ cancelable: true })
        );
        const buttons = alert.mock.calls[0][2];
        buttons?.find((button) => button.style === 'destructive')?.onPress?.();
        await waitFor(() => expect(removeSection).toHaveBeenCalledWith('foreign-id'));
        alert.mockRestore();
      });

      it('reports a failed deletion and lets the athlete retry', async () => {
        const removeSection = jest
          .fn()
          .mockRejectedValueOnce(new Error('Delete failed'))
          .mockResolvedValueOnce(undefined);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const swipe = await swipeActions('foreign-id', 'custom', removeSection);

        await fireEvent.press(swipe.getByText('common.delete'));
        alert.mock.calls[0][2]?.find((button) => button.style === 'destructive')?.onPress?.();
        await waitFor(() =>
          expect(alert).toHaveBeenCalledWith(
            'sections.deleteFailedTitle',
            'sections.deleteFailed',
            undefined,
            expect.objectContaining({ cancelable: true })
          )
        );

        await fireEvent.press(swipe.getByText('common.delete'));
        alert.mock.calls[2][2]?.find((button) => button.style === 'destructive')?.onPress?.();
        await waitFor(() => expect(removeSection).toHaveBeenCalledTimes(2));
        alert.mockRestore();
      });

      it('only offers Remove for an auto section', async () => {
        const removeSection = jest.fn();
        const swipe = await swipeActions('custom_legacy', 'auto', removeSection);

        expect(swipe.getByText('common.remove')).toBeTruthy();
        expect(swipe.queryByText('common.delete')).toBeNull();
        await fireEvent.press(swipe.getByText('common.remove'));
        expect(mockDisableSection).toHaveBeenCalledWith('custom_legacy');
        expect(removeSection).not.toHaveBeenCalled();
      });

      vaultIt(
        'offers a screen reader the action the swipe shows, running the same handler',
        async () => {
          const removeSection = jest.fn();
          const hide = await plotProps('auto-1', 'auto', removeSection);
          const [hideAction, ...noMore] = hide.actionsFor(hide.group);

          expect(noMore).toEqual([]);
          expect(hideAction).toMatchObject({ name: 'remove', label: 'common.remove' });
          hideAction.run();
          expect(mockDisableSection).toHaveBeenCalledWith('auto-1');

          const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
          const custom = await plotProps('custom-1', 'custom', removeSection);
          const [deleteAction] = custom.actionsFor(custom.group);
          expect(deleteAction).toMatchObject({ name: 'delete', label: 'common.delete' });
          deleteAction.run();
          expect(alert).toHaveBeenCalledWith(
            'sections.deleteSection',
            expect.any(String),
            expect.any(Array),
            expect.objectContaining({ cancelable: true })
          );
          alert.mockRestore();
        }
      );
    });
  });
});

vaultDescribe('noSectionScan', () => {
  beforeAll(() => {
    useVariant('@/features/activity/components/SectionInlinePlot', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/MapSheetCards', 0);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: an activity's Sections tab, with and without sections.
   *
   * Expected behaviour: the tab offers no scan for further sections. The empty tab is the shared
   * EmptyState with no action, and a non-empty list ends without a scan button or nearby results.
   */

  describe('the activity Sections tab', () => {
    it('draws the empty state with no action when no sections exist', async () => {
      const screen = await renderTab(0);
      expect(screen.getByTestId('empty-state-title')).toBeTruthy();
      expect(screen.getByText('activityDetail.noMatchedSections')).toBeTruthy();
      expect(screen.queryByText('sections.scanForMatches')).toBeNull();
      expect(screen.queryByTestId('empty-state-action')).toBeNull();
    });

    it('draws no scan button or nearby results under a list of sections', async () => {
      const screen = await renderTab(1);
      expect(screen.queryByText('sections.scanForMore')).toBeNull();
      expect(screen.queryByText('sections.noMatchesFound')).toBeNull();
      expect(screen.queryByText(/sections\.nearbySectionsCount/)).toBeNull();
    });
  });
});
