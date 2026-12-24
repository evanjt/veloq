/**
 * Scenario: the engine returns the activity detail's cards and one block per chart lane, and the
 * athlete's lane choice is stored in that same list.
 *
 * Expected behaviour: the chosen lanes are the shown lane blocks in layout order, a lane with no
 * stream on this activity keeps its flag when another is toggled, and a hidden card is not drawn.
 */
import type { TFunction } from 'i18next';
import type { FfiLayoutBlock } from 'veloqrs';

import {
  activityCardShown,
  activityLaneLabels,
  chosenLanes,
  editableActivityBlocks,
  hiddenCards,
  inLaneOrder,
  layoutWithLanes,
  laneBlockId,
} from '@/features/activity/lib/activityLayout';
import { CHART_CONFIGS, PRIMARY_CHART_IDS } from '@/features/activity/lib/chartConfig';

const KNOWN = new Set<string>(Object.keys(CHART_CONFIGS));
const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
  sportFamilies: [],
});
// A translator that returns each key, so a label shows which key the app asked for.
const keyOf = ((key: string) => key) as unknown as TFunction;

// The activity registry as the engine returns it: its cards, then one lane block per chart lane.
const REGISTRY: FfiLayoutBlock[] = [
  block('chart', true, true),
  block('zones'),
  block('stats'),
  ...[
    'power',
    'heartrate',
    'cadence',
    'speed',
    'pace',
    'gap',
    'elevation',
    'grade',
    'wbal',
    'distance',
    'temp',
    'moving_time',
    'elapsed_time',
  ].map((chart) => block(`lane_${chart}`)),
];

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

  it('names each lane by its chart, in the app language', () => {
    const labels = activityLaneLabels(CHART_CONFIGS, keyOf);

    expect(labels.lane_heartrate).toBe('activity.heartRate');
    expect(labels.lane_power).toBe('activity.power');
    expect(labels.lane_elevation).toBe('recording.fields.elevation');
  });

  it('offers only the lanes a chart draws, and keeps every other card in order', () => {
    const drawable = new Set<string>(PRIMARY_CHART_IDS);
    const offered = editableActivityBlocks(REGISTRY);
    const lanes = offered.filter((b) => b.id.startsWith('lane_'));

    expect(lanes.every((b) => drawable.has(b.id.slice('lane_'.length)))).toBe(true);
    expect(lanes.map((b) => b.id)).not.toContain('lane_distance');
    expect(lanes.map((b) => b.id)).not.toContain('lane_moving_time');
    expect(lanes.map((b) => b.id)).not.toContain('lane_elapsed_time');
    expect(offered.filter((b) => !b.id.startsWith('lane_')).map((b) => b.id)).toEqual([
      'chart',
      'zones',
      'stats',
    ]);
  });

  it('still reads a stored lane the editor does not offer', () => {
    const stored = [...BLOCKS, block('lane_moving_time', true)];

    expect(() => chosenLanes(stored, KNOWN)).not.toThrow();
    const kept = layoutWithLanes(stored, ['power'], new Set(['power']), KNOWN);
    expect(kept.find((c) => c.id === 'lane_moving_time')?.shown).toBe(true);
  });
});
