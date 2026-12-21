/**
 * Scenario: a preview run over one riding area can return sections belonging to
 * a geographic component that reaches far past that area.
 *
 * Expected behaviour: the camera stays on the selected area's ~5 km bin. It
 * tightens onto the geometry that falls inside the bin and never grows to frame
 * the rest of the result.
 */
import {
  PREVIEW_BIN_DEG,
  previewAreaBounds,
  previewCameraBounds,
} from '@/features/routes/lib/previewMapCamera';
import type { LngLat } from '@/features/maps/lib/coordinates';

// The maps barrel reaches the engine binding, which registers a TurboModule at
// import time, so the graph this renders cannot load without the stub.
jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
// floor(46.948 / 0.045) = 1043, floor(7.447 / 0.045) = 165.
const CENTRE = { binKey: '1043:165', lat: 46.948, lng: 7.447 };
const BIN_SW: LngLat = [165 * PREVIEW_BIN_DEG, 1043 * PREVIEW_BIN_DEG];
const BIN_NE: LngLat = [166 * PREVIEW_BIN_DEG, 1044 * PREVIEW_BIN_DEG];

const NEIGHBOUR = { binKey: '1044:166', lat: 46.99, lng: 7.49 };

const INSIDE: LngLat[] = [
  [7.44, 46.945],
  [7.45, 46.95],
];
const FAR_AWAY: LngLat[] = [
  [8.54, 47.37],
  [8.56, 47.39],
];

describe('preview area bounds', () => {
  it('is the bin box the centre key names', () => {
    const area = previewAreaBounds(CENTRE)!;

    expect(area.sw[0]).toBeCloseTo(BIN_SW[0], 9);
    expect(area.sw[1]).toBeCloseTo(BIN_SW[1], 9);
    expect(area.ne[0]).toBeCloseTo(BIN_NE[0], 9);
    expect(area.ne[1]).toBeCloseTo(BIN_NE[1], 9);
  });

  it('bins a southern hemisphere centre onto the same grid the engine uses', () => {
    const area = previewAreaBounds({ binKey: '-829:3399', lat: -37.3, lng: 152.96 })!;

    expect(area.sw[1]).toBeCloseTo(-829 * PREVIEW_BIN_DEG, 9);
    expect(area.ne[1]).toBeCloseTo(-828 * PREVIEW_BIN_DEG, 9);
  });
});

describe('preview camera bounds', () => {
  it('stays on the area when every section is outside it', () => {
    const camera = previewCameraBounds(CENTRE, [FAR_AWAY])!;

    expect(camera.sw[0]).toBeCloseTo(BIN_SW[0], 9);
    expect(camera.sw[1]).toBeCloseTo(BIN_SW[1], 9);
    expect(camera.ne[0]).toBeCloseTo(BIN_NE[0], 9);
    expect(camera.ne[1]).toBeCloseTo(BIN_NE[1], 9);
  });

  it('ignores the portion of the result that lies outside the area', () => {
    const camera = previewCameraBounds(CENTRE, [INSIDE, FAR_AWAY])!;

    expect(camera.ne[0]).toBeCloseTo(7.4515, 9);
    expect(camera.ne[1]).toBeCloseTo(46.95075, 9);
  });

  it('never reaches past the area, however long the section running out of it', () => {
    const runsOut: LngLat[] = [
      [7.446, 46.947],
      [9.2, 48.8],
    ];

    const camera = previewCameraBounds(CENTRE, [runsOut])!;

    expect(camera.ne[0]).toBeLessThanOrEqual(BIN_NE[0]);
    expect(camera.ne[1]).toBeLessThanOrEqual(BIN_NE[1]);
    expect(camera.sw[0]).toBeGreaterThanOrEqual(BIN_SW[0]);
    expect(camera.sw[1]).toBeGreaterThanOrEqual(BIN_SW[1]);
  });

  it('moves to the next area picked while the previous result is still held', () => {
    const first = previewCameraBounds(CENTRE, [INSIDE])!;
    const second = previewCameraBounds(NEIGHBOUR, [INSIDE])!;

    expect(second.sw[0]).toBeCloseTo(166 * PREVIEW_BIN_DEG, 9);
    expect(second.sw[1]).toBeCloseTo(1044 * PREVIEW_BIN_DEG, 9);
    expect(second.ne[0]).toBeCloseTo(167 * PREVIEW_BIN_DEG, 9);
    expect(second.ne[1]).toBeCloseTo(1045 * PREVIEW_BIN_DEG, 9);
    expect(second.sw[0]).toBeGreaterThan(first.ne[0]);
  });
});
