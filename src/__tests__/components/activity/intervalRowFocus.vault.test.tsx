/**
 * Scenario: the athlete taps a row of the intervals table on an activity card in a map sheet.
 * Expected behaviour: the first tap holds the interval's range of the track as the selection and
 * lowers the sheet, a tap on the marked row lets it go, and an empty table draws no row.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { IntervalsTable } from '@/features/activity/components/IntervalsTable';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostSelection } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useMapSheetStops, restingStop } from '@/shared/app/mapSheetStop';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

const interval = { id: 4, type: 'WORK', startIndex: 2, endIndex: 9, elapsedTime: 60 } as never;

describe('an interval row tap shows its range on the map', () => {
  let key: string;

  function mount(intervals: never[] = [interval], seconds?: number[]) {
    return render(
      <MapSheetCardContext.Provider
        value={{ hostKey: key, index: 0, onTop: true, opens: () => true } as never}
      >
        <IntervalsTable
          intervals={intervals}
          activityType="Ride"
          isMetric
          isDark={false}
          seconds={seconds}
        />
      </MapSheetCardContext.Provider>
    );
  }

  beforeEach(() => {
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {} });
    key = openHost('activity', 'a1');
    useMapSheetStops.setState({ sheets: { [key]: { stop: 2, toolReturn: null } as never } });
  });

  it('holds the range, marks the row and lowers the sheet', () => {
    const screen = mount();
    fireEvent.press(screen.getByTestId('interval-row-4'));
    expect(hostSelection(key, 0)).toEqual({
      kind: 'interval',
      id: '4',
      range: { start: 2, end: 9 },
    });
    expect(restingStop(key)).toBe(0);
    expect(screen.getByTestId('interval-row-4').props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  it('lets the interval go on a second tap', () => {
    const screen = mount();
    fireEvent.press(screen.getByTestId('interval-row-4'));
    fireEvent.press(screen.getByTestId('interval-row-4'));
    expect(hostSelection(key, 0)).toBeNull();
  });

  it('draws no row for an empty list', () => {
    const screen = mount([]);
    expect(screen.queryByTestId('interval-row-4')).toBeNull();
  });

  it('places the range on the track by its seconds when samples were dropped', () => {
    const timed = { id: 7, type: 'WORK', startIndex: 4, endIndex: 9, startTime: 20, endTime: 40 };
    // Samples without a position were dropped, so the raw indexes run late of the seconds.
    const seconds = [0, 5, 15, 20, 25, 30, 35, 40, 45, 50];
    const screen = mount([timed as never], seconds);
    fireEvent.press(screen.getByTestId('interval-row-7'));
    expect(hostSelection(key, 0)?.range).toEqual({ start: 3, end: 7 });
  });
});
