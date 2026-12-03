/**
 * Scenario: the Sections tab scrub is a hold then a drag on a row's plot.
 *
 * Expected behaviour: it waits for the deliberate hold, and a sideways move
 * before that fails it, so a row swipe stays a swipe. Each row's plot carries
 * its own gesture, since one gesture attached to several detectors loses its
 * handler when any of those rows unmounts.
 */

import React from 'react';
import { render } from '@testing-library/react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import type { SectionEncounter } from 'veloqrs';

import { SectionInlinePlot } from '@/features/activity/components/SectionInlinePlot';
import { groupSectionEncounters } from '@/features/activity/lib/groupSectionEncounters';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/features/routes/components/section/SectionSparkline', () => ({
  SectionSparkline: () => null,
}));

type Config = Record<string, number>;
const configOf = (gesture: unknown) => (gesture as { config: Config }).config;

function encounter(sectionId: string): SectionEncounter {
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
    isComplete: true,
    visitCount: 3,
    historyTimes: [150, 145, 140],
    historyPaceMetricTexts: [],
    historyPaceImperialTexts: [],
    historyActivityIds: ['act-0', 'act-1', 'act-2'],
    historyDates: [1700000000, 1700500000, 1701000000],
  } as unknown as SectionEncounter;
}

describe('the scrub on section rows', () => {
  const handlers = { start: jest.fn(), move: jest.fn(), end: jest.fn() };
  const row = (sectionId: string, index: number) => (
    <SectionInlinePlot
      group={groupSectionEncounters([encounter(sectionId)])[0]}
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
