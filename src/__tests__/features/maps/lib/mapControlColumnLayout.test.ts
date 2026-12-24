/**
 * Scenario: the activity hero map draws up to six round buttons down its right edge, some only
 * when the activity has the data for them.
 *
 * Expected behaviour: the column never runs past the hero, wrapping into a second column when the
 * buttons do not fit, and the footprint it reports is the width the hero's text must leave clear,
 * sized to the buttons actually drawn.
 */

import { MAP_CONTROL_GAP, MAP_CONTROL_SIZE } from '@/features/maps/components/MapControlButton';
import {
  activityFitColumn,
  activityMapControlCount,
  mapControlColumnLayout,
} from '@/features/maps/lib/mapControlColumnLayout';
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

  it('reports the bottom edge of its lowest button, from the top of the map', () => {
    expect(mapControlColumnLayout(3, SMALLEST_HERO, TOP).bottom).toBe(TOP + 3 * BUTTON + 2 * GAP);
    expect(mapControlColumnLayout(0, SMALLEST_HERO, TOP).bottom).toBe(TOP);
  });
});

describe('activity fit column', () => {
  const HERO = 800;
  const fullscreen = { shown: true, enableFullscreen: true };

  it('lays the fit out for the compass slot, whether or not the compass is drawn', () => {
    // The layers button, full screen and the compass: the column the fit reserves.
    expect(activityFitColumn(fullscreen, HERO, TOP)).toEqual(
      mapControlColumnLayout(
        activityMapControlCount({ ...fullscreen, compassShown: true }),
        HERO,
        TOP
      )
    );
  });

  it('reads the taller column while the compass is hidden, so its arrival moves nothing', () => {
    // Without the compass this map draws two buttons and with it three: one more row at this size.
    const drawnWithout = mapControlColumnLayout(
      activityMapControlCount({ ...fullscreen, compassShown: false }),
      HERO,
      TOP
    );
    const drawnWith = mapControlColumnLayout(
      activityMapControlCount({ ...fullscreen, compassShown: true }),
      HERO,
      TOP
    );
    expect(drawnWith.bottom).toBeGreaterThan(drawnWithout.bottom);
    expect(activityFitColumn(fullscreen, HERO, TOP)).toEqual(drawnWith);
  });

  it('reserves nothing when the column is not drawn', () => {
    const fit = activityFitColumn({ shown: false, enableFullscreen: true }, HERO, TOP);
    expect(fit).toEqual({ columns: 0, maxHeight: 0, width: 0, footprint: 0, bottom: TOP });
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
