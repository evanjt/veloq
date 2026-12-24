import React from 'react';
import { FlatList, Alert } from 'react-native';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import { ActivitySectionsSection } from '@/features/activity/components/ActivitySectionsSection';
import { duration } from '@/theme';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostSelection } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useMapSheetStops, restingStop } from '@/shared/app/mapSheetStop';
import type { ActivityLedgerChange, SectionEncounter } from 'veloqrs';
import type { SectionEncounterGroup } from '@/features/activity/lib/groupSectionEncounters';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => {
      const { resolvedLocale } = jest.requireActual(
        '@/__tests__/i18n/resolvedLocale'
      ) as typeof import('@/__tests__/i18n/resolvedLocale');
      const bundle = resolvedLocale('en-GB');
      return {
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          i18n: { language: 'en-GB' },
          t: (key: string, values?: Record<string, unknown>) => {
            const text = key
              .split('.')
              .reduce<unknown>(
                (acc, part) =>
                  acc && typeof acc === 'object'
                    ? (acc as Record<string, unknown>)[part]
                    : undefined,
                bundle
              );
            if (typeof text !== 'string') return key;
            return text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name] ?? ''));
          },
        }),
      };
    },
  ])
);

jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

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

const mockNavigateTo = jest.fn();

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

afterAll(settleVariants);

describe('ActivitySectionsSection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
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
    });
  });

  describe('ledgerChanges', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@/features/activity/components/SectionInlinePlot', 0);
      useVariant('@/features/routes', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/MapSheetCards', 0);
      useVariant('veloqrs', 0);
    });

    afterAll(() => {
      useVariant('react-i18next', 0);
    });

    /**
     * Scenario: a section changed near this activity, and the engine lists the
     * change on the activity's read.
     *
     * Expected behaviour: the footer draws the change under the real en-GB
     * title with the section's name, the change worded as the ledger words it
     * and the date of the row, and pressing it opens that section.
     */
    it('draws a split in the en-GB words and opens its section', () => {
      mockNavigateTo.mockClear();
      const change = {
        eventId: 7,
        sectionId: 'trail-0',
        sectionName: 'Berg Loop',
        sectionType: 'auto',
        at: '2026-11-03 08:15:00',
        kind: 'split',
        relation: 'around',
        summary: { moved: 'split', atMetres: 800 },
      } as unknown as ActivityLedgerChange;
      const screen = render(
        <ActivitySectionsSection
          activityId="a1"
          sportType="Ride"
          encounters={encountersSectionRowFocus as never}
          isDark={false}
          isMetric
          cacheDays={30}
          highlightedSectionId={null}
          onHighlightedSectionIdChange={jest.fn()}
          removeSection={jest.fn()}
          ledgerChanges={[change]}
        />
      );

      expect(screen.getByText('Section changes')).toBeTruthy();
      expect(screen.getByText('Berg Loop')).toBeTruthy();
      expect(screen.getByText(/^Split .+ in$/)).toBeTruthy();
      const row = screen.getByTestId('activity-ledger-change-7');
      expect(row.props.accessibilityLabel).toMatch(/^Berg Loop, .*2026/);

      fireEvent.press(row);
      expect(mockNavigateTo).toHaveBeenCalledWith('/section/trail-0');
    });

    it('draws nothing for an activity no change names', () => {
      const screen = render(
        <ActivitySectionsSection
          activityId="a1"
          sportType="Ride"
          encounters={encountersSectionRowFocus as never}
          isDark={false}
          isMetric
          cacheDays={30}
          highlightedSectionId={null}
          onHighlightedSectionIdChange={jest.fn()}
          removeSection={jest.fn()}
        />
      );
      expect(screen.queryByTestId('activity-ledger-changes')).toBeNull();
    });
  });
});
