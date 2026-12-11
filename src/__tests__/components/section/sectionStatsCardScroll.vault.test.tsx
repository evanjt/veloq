/**
 * Scenario: the athlete selects a section's effort on the map while the calendar card is open in
 * the sheet, and that effort is the best of a month the card's year holds collapsed.
 *
 * Expected behaviour: the card opens that year and scrolls to the month row the selection marks.
 * A press on a row of the card itself does not scroll, since that row is already on the screen.
 */

import React from 'react';
import type { ScrollViewInstance } from 'react-native';
import { View } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import {
  SectionStatsCards,
  type CalendarSummary,
} from '@/features/routes/components/section/SectionStatsCards';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { selectOnMap } from '@/shared/app/mapSelection';
import { spacing } from '@/theme';

const best = (id: string, time: number) => ({
  count: 4,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const calendar: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 8,
      activityCount: 8,
      forward: best('ride-march', 550),
      months: [
        { month: 3, traversalCount: 4, activityCount: 4, forward: best('ride-march', 550) },
        { month: 9, traversalCount: 4, activityCount: 4, reverse: best('ride-sept', 340) },
      ],
    },
  ],
  sectionDistance: 2000,
};

const ROW_Y = 240;

// Every view shares one measureLayout mock, which answers with the row's place in the content.
const measureLayout = (View as unknown as { prototype: { measureLayout: jest.Mock } }).prototype
  .measureLayout;

describe('the calendar card scrolls to the row a selection marks', () => {
  let hostKey: string;
  let scrollTo: jest.Mock;
  let scrollRef: React.RefObject<ScrollViewInstance | null>;
  let frameBefore: typeof global.requestAnimationFrame;

  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  beforeEach(() => {
    jest.useFakeTimers();
    measureLayout.mockImplementation((_content: unknown, done: (x: number, y: number) => void) =>
      done(0, ROW_Y)
    );
    // The card scrolls a frame after the row is measured. A frame is a pending timer, so one
    // run of the timers delivers it, and a frame the animation loop requests waits for the next.
    frameBefore = global.requestAnimationFrame;
    global.requestAnimationFrame = ((frame: FrameRequestCallback) =>
      setTimeout(() => frame(0), 0)) as unknown as typeof global.requestAnimationFrame;
    useMapSheetHosts.setState({ hosts: {} });
    hostKey = openHost('section', 'trail-harbour');
    scrollTo = jest.fn();
    const content = {};
    scrollRef = {
      current: { getInnerViewRef: () => content, scrollTo } as unknown as ScrollViewInstance,
    };
  });

  afterEach(() => {
    measureLayout.mockReset();
    global.requestAnimationFrame = frameBefore;
    jest.useRealTimers();
  });

  function renderCard() {
    return render(
      <MapSheetCardContext.Provider value={{ hostKey, index: 0, onTop: true, opens: () => false }}>
        <SectionStatsCards
          calendarSummary={calendar}
          isDark={false}
          basis="speed"
          scrollRef={scrollRef}
        />
      </MapSheetCardContext.Provider>
    );
  }

  it('opens the collapsed year and scrolls to the marked month row', () => {
    renderCard();

    act(() => selectOnMap(hostKey, 0, { kind: 'effort', id: 'ride-sept' }));
    act(() => jest.runOnlyPendingTimers());

    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: ROW_Y - spacing.sm, animated: false });
  });

  it('leaves the card where it is when the selection marks no entry of the calendar', () => {
    renderCard();

    act(() => selectOnMap(hostKey, 0, { kind: 'effort', id: 'ride-elsewhere' }));
    act(() => jest.runOnlyPendingTimers());

    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not scroll for a press on a row of the card, which is already on the screen', () => {
    const screen = renderCard();
    fireEvent.press(screen.getByLabelText('Year 2026'));

    fireEvent.press(screen.getByLabelText(/Reverse.*ride-sept/));
    act(() => jest.runOnlyPendingTimers());

    expect(scrollTo).not.toHaveBeenCalled();
  });
});
