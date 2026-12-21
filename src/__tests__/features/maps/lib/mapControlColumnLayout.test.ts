/**
 * Scenario: the activity hero map draws up to six round buttons down its right edge, some only
 * when the activity has the data for them.
 *
 * Expected behaviour: the column never runs past the hero, wrapping into a second column when the
 * buttons do not fit, and the footprint it reports is the width the hero's text must leave clear,
 * sized to the buttons actually drawn.
 */

import { MAP_CONTROL_GAP, MAP_CONTROL_SIZE } from '@/features/maps/components/MapControlButton';
import { mapControlColumnLayout } from '@/features/maps/lib/mapControlColumnLayout';
import { detailMapLayerRows } from '@/features/maps/components/DetailMapLayers';

/** The most buttons the activity hero's column draws: the scenario's six. */
const MAX_CONTROLS = 6;

const SMALLEST_HERO = Math.round(560 * 0.42);
const TOP = 48;
const BUTTON = MAP_CONTROL_SIZE;
const GAP = MAP_CONTROL_GAP;

describe('mapControlColumnLayout', () => {
  it('keeps every button inside the hero at the smallest hero height with six buttons', () => {
    const result = mapControlColumnLayout(MAX_CONTROLS, SMALLEST_HERO, TOP);
    expect(TOP + result.maxHeight).toBeLessThanOrEqual(SMALLEST_HERO);
    const perColumn = Math.floor((result.maxHeight + GAP) / (BUTTON + GAP));
    expect(perColumn * result.columns).toBeGreaterThanOrEqual(MAX_CONTROLS);
  });
});

describe('detailMapLayerRows', () => {
  it('puts style and 3D ahead of the context rows', () => {
    const context = { testID: 'ctx', icon: 'fire', label: 'Heat', onPress: jest.fn() } as const;
    const rows = detailMapLayerRows({
      testIDPrefix: 'section-map',
      styleIcon: 'satellite-variant',
      styleLabel: 'Style',
      onToggleStyle: jest.fn(),
      threeD: { label: '3D', active: false, onToggle: jest.fn() },
      context: [context],
    });
    expect(rows.map((row) => row.testID)).toEqual([
      'section-map-style-toggle',
      'section-map-3d-toggle',
      'ctx',
    ]);
  });
});
