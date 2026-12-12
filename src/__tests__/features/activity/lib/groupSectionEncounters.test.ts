/**
 * Scenario: a section traversed both ways produced two cards on the activity
 * Sections tab, so one section occupied two index numbers.
 *
 * Expected behaviour: encounters group by section identity, never by display
 * name, and each group keeps the order the engine handed them in.
 */

import {
  groupSectionEncounters,
  hiddenListHeight,
  sectionFocusViewPosition,
  sectionGroupIndex,
  sectionRowLabels,
} from '@/features/activity/lib/groupSectionEncounters';
import type { SectionEncounter } from 'veloqrs';

function encounter(overrides: Partial<SectionEncounter> & { sectionId: string }): SectionEncounter {
  return {
    sectionType: 'auto',
    sectionName: `Section ${overrides.sectionId}`,
    direction: 'same',
    distanceMeters: 1000,
    startIndex: 0,
    lapTime: 120,
    lapPace: 2,
    isPr: false,
    isComplete: true,
    visitCount: 3,
    historyTimes: [],
    historyPaceMetricTexts: [],
    historyPaceImperialTexts: [],
    historyActivityIds: [],
    historyDates: [],
    ...overrides,
  };
}

describe('groupSectionEncounters', () => {
  vaultIt('returns no groups for an empty list', () => {
    expect(groupSectionEncounters([])).toEqual([]);
  });

  it('puts forward and reverse traversals of one section in a single group', () => {
    const groups = groupSectionEncounters([
      encounter({ sectionId: 'sec-63', direction: 'same' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse' }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].sectionId).toBe('sec-63');
    expect(groups[0].encounters.map((e) => e.direction)).toEqual(['same', 'reverse']);
  });

  vaultIt('keeps a single-direction section as its own group', () => {
    const groups = groupSectionEncounters([encounter({ sectionId: 'sec-70' })]);

    expect(groups).toHaveLength(1);
    expect(groups[0].encounters).toHaveLength(1);
  });

  it('keeps distinct sections that share a display name separate', () => {
    const groups = groupSectionEncounters([
      encounter({ sectionId: 'sec-a', sectionName: 'Climb' }),
      encounter({ sectionId: 'sec-b', sectionName: 'Climb' }),
    ]);

    expect(groups.map((g) => g.sectionId)).toEqual(['sec-a', 'sec-b']);
  });

  it('orders groups by where each section first appears', () => {
    const groups = groupSectionEncounters([
      encounter({ sectionId: 'sec-63' }),
      encounter({ sectionId: 'sec-64' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse' }),
    ]);

    expect(groups.map((g) => g.sectionId)).toEqual(['sec-63', 'sec-64']);
    expect(groups[0].encounters).toHaveLength(2);
    expect(groups[1].encounters).toHaveLength(1);
  });

  vaultIt('names the group from its first encounter', () => {
    const groups = groupSectionEncounters([
      encounter({ sectionId: 'sec-63', sectionName: 'Mont d’Orge' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse', sectionName: 'Mont d’Orge' }),
    ]);

    expect(groups[0].sectionName).toBe('Mont d’Orge');
  });

  it('reports whether a group carries more than one direction', () => {
    const [both, one] = groupSectionEncounters([
      encounter({ sectionId: 'sec-63', direction: 'same' }),
      encounter({ sectionId: 'sec-63', direction: 'reverse' }),
      encounter({ sectionId: 'sec-64', direction: 'reverse' }),
    ]);

    expect(both.hasBothDirections).toBe(true);
    expect(one.hasBothDirections).toBe(false);
  });

  it('collapses a repeated direction into the same group rather than dropping it', () => {
    const groups = groupSectionEncounters([
      encounter({ sectionId: 'sec-63', direction: 'same', lapTime: 100 }),
      encounter({ sectionId: 'sec-63', direction: 'same', lapTime: 110 }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].encounters.map((e) => e.lapTime)).toEqual([100, 110]);
    expect(groups[0].hasBothDirections).toBe(false);
  });
});

describe('sectionGroupIndex', () => {
  const groups = groupSectionEncounters([
    encounter({ sectionId: 'sec-1', direction: 'same' }),
    encounter({ sectionId: 'sec-2', direction: 'same' }),
    encounter({ sectionId: 'sec-1', direction: 'reverse' }),
    encounter({ sectionId: 'sec-3', direction: 'same' }),
  ]);

  it('finds the card a section id is drawn on, counting a two-way section once', () => {
    expect(sectionGroupIndex(groups, 'sec-1')).toBe(0);
    expect(sectionGroupIndex(groups, 'sec-2')).toBe(1);
    expect(sectionGroupIndex(groups, 'sec-3')).toBe(2);
  });

  it('agrees with the label the map marker shows', () => {
    const labels = sectionRowLabels(groups);
    for (const group of groups) {
      expect(String(sectionGroupIndex(groups, group.sectionId)! + 1)).toBe(
        labels.get(group.sectionId)
      );
    }
  });

  it('returns null for a section the list does not hold', () => {
    expect(sectionGroupIndex(groups, 'sec-9')).toBeNull();
    expect(sectionGroupIndex([], 'sec-1')).toBeNull();
  });
});

describe('sectionFocusViewPosition', () => {
  const header = 40;
  const rowHeight = 100;
  const rows = 13;
  const listHeight = 900;

  /** Where the card's top edge lands in the list's viewport once scrolled as the position says. */
  function landedTop(index: number, visibleHeight: number): number {
    const viewPosition = sectionFocusViewPosition({ listHeight, visibleHeight, rowHeight });
    const rowTop = header + index * rowHeight;
    const wanted = rowTop - viewPosition * (listHeight - rowHeight);
    const content = header + rows * rowHeight + hiddenListHeight(listHeight, visibleHeight);
    const offset = Math.min(Math.max(wanted, 0), Math.max(content - listHeight, 0));
    return rowTop - offset;
  }

  it.each([468, 585])('keeps the last cards wholly inside a visible height of %d', (visible) => {
    for (const index of [0, 6, 11, 12]) {
      const top = landedTop(index, visible);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + rowHeight).toBeLessThanOrEqual(visible);
    }
  });

  it('centres in the list while the visible height is unmeasured', () => {
    expect(sectionFocusViewPosition({ listHeight, visibleHeight: 0, rowHeight })).toBeCloseTo(0.5);
  });

  it('pins a card taller than the visible part to its top edge', () => {
    expect(sectionFocusViewPosition({ listHeight, visibleHeight: 80, rowHeight })).toBe(0);
  });

  it('has no hidden part when the visible height is unknown or the whole list', () => {
    expect(hiddenListHeight(900, 0)).toBe(0);
    expect(hiddenListHeight(900, 900)).toBe(0);
    expect(hiddenListHeight(900, 468)).toBe(432);
  });
});
