/**
 * Scenario: the engine returns the activity detail's cards and one block per chart lane, and the
 * athlete's lane choice is stored in that same list.
 *
 * Expected behaviour: the chosen lanes are the shown lane blocks in layout order, a lane with no
 * stream on this activity keeps its flag when another is toggled, and a hidden card is not drawn.
 */
import type { FfiLayoutBlock } from 'veloqrs';

import {
  activityCardShown,
  chosenLanes,
  hiddenCards,
  inLaneOrder,
  layoutWithLanes,
  laneBlockId,
} from '@/features/activity/lib/activityLayout';
import { CHART_CONFIGS } from '@/features/activity/lib/chartConfig';

const KNOWN = new Set<string>(Object.keys(CHART_CONFIGS));
const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
  sportFamilies: [],
});

const BLOCKS = [
  block('chart', true, true),
  block('zones'),
  block('stats', false),
  block('lane_power', false),
  block('lane_heartrate', true),
  block('lane_cadence', true),
  block('lane_speed', false),
  block('lane_unheard_of', true),
];

describe('activity layout', () => {
  it('reads the chosen lanes in layout order and ignores an id the app has no lane for', () => {
    expect(chosenLanes(BLOCKS, KNOWN)).toEqual(['heartrate', 'cadence']);
  });

  it('chooses no lane from a layout with none shown or no read at all', () => {
    expect(chosenLanes([], KNOWN)).toEqual([]);
    expect(chosenLanes([block('lane_power', false)], KNOWN)).toEqual([]);
  });

  it('draws every card without a read and honours a hidden card with one', () => {
    expect(activityCardShown([], 'stats')).toBe(true);
    expect(activityCardShown(BLOCKS, 'stats')).toBe(false);
    expect(activityCardShown(BLOCKS, 'zones')).toBe(true);
    expect(hiddenCards(BLOCKS)).toBe(1);
  });

  it('stores the toggled lanes and keeps the cards as they were', () => {
    const stored = layoutWithLanes(
      BLOCKS,
      ['power', 'heartrate'],
      new Set(['power', 'heartrate', 'cadence', 'speed']),
      KNOWN
    );

    expect(stored.find((c) => c.id === 'lane_power')?.shown).toBe(true);
    expect(stored.find((c) => c.id === 'lane_cadence')?.shown).toBe(false);
    expect(stored.find((c) => c.id === 'stats')?.shown).toBe(false);
    expect(stored.map((c) => c.id)).toEqual(BLOCKS.map((b) => b.id));
  });

  it('keeps a chosen lane this activity has no stream for', () => {
    const stored = layoutWithLanes(BLOCKS, ['heartrate'], new Set(['heartrate']), KNOWN);

    expect(stored.find((c) => c.id === 'lane_cadence')?.shown).toBe(true);
    expect(stored.find((c) => c.id === 'lane_power')?.shown).toBe(false);
  });

  it('orders lanes by the layout, whatever order they were toggled in', () => {
    expect(inLaneOrder(BLOCKS, ['cadence', 'power', 'heartrate'], KNOWN)).toEqual([
      'power',
      'heartrate',
      'cadence',
    ]);
    expect(laneBlockId('wbal')).toBe('lane_wbal');
  });
});
