/**
 * Scenario: the athlete taps a section row on an activity card in a map sheet.
 *
 * Expected behaviour: the first tap writes the selection, lowers the sheet to Peek and marks the
 * row, and opens no card. A tap on the marked row, or on its chevron, opens the section card.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import { ActivitySectionsSection } from '@/features/activity/components/ActivitySectionsSection';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostSelection } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useMapSheetStops, restingStop } from '@/shared/app/mapSheetStop';

const mockOpen = jest.fn();
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/MapSheetCards', () => ({ useOpenDetail: () => mockOpen }));
jest.mock('@/features/activity/components/SectionInlinePlot', () => ({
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
}));
jest.mock('@/features/routes', () => ({ DataRangeFooter: () => null }));
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));

const encounters = [
  { sectionId: 'trail-0', direction: 'same' },
  { sectionId: 'trail-1', direction: 'same' },
];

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
          encounters={encounters as never}
          coordinates={[]}
          isDark={false}
          isMetric
          sectionCreationMode={false}
          cacheDays={30}
          highlightedSectionId={highlightedSectionId}
          onHighlightedSectionIdChange={jest.fn()}
          onSectionCreationModeChange={jest.fn()}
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
