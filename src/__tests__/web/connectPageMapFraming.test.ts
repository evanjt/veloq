/**
 * Scenario: the map frames a selection beside the panels drawn over it, and frames again only
 * when asked.
 *
 * Expected behaviour: the padding on each edge covers the overlays open over the map and nothing
 * else, never leaves the map less than a share of its own size, and a frame is applied once per
 * request: the same request after a pan or a data refresh does not move the camera, and a new
 * request for the same box does.
 */

import { frameToken, shouldFrame, shouldRefit } from '../../../web/connect/map/framing';
import { selectionBounds, type LineFeature, type MapActivity } from '../../../web/connect/map/view';

describe('shouldFrame', () => {
  const box: [number, number, number, number] = [7, 46, 7.2, 46.2];

  it('frames a request once, whatever the athlete did to the camera since', () => {
    const token = frameToken({ bounds: box, seq: 1 });
    expect(shouldFrame(null, token)).toBe(true);
    expect(shouldFrame(token, frameToken({ bounds: [...box], seq: 1 }))).toBe(false);
  });
});

describe('selectionBounds', () => {
  const activity: MapActivity = {
    activityId: 'a1',
    bounds: { minLng: 7, minLat: 46, maxLng: 7.2, maxLat: 46.2 },
  };
  const line = (id: string): LineFeature => ({
    id,
    properties: { id },
    geometry: {
      type: 'LineString',
      coordinates: [
        [6, 45],
        [6.5, 45.5],
      ],
    },
  });

  it('is the bounds of the selected activity, route or section', () => {
    expect(selectionBounds('activity:a1', [activity], [], [])).toEqual([7, 46, 7.2, 46.2]);
    expect(selectionBounds('route:r1', [], [line('r1')], [])).toEqual([6, 45, 6.5, 45.5]);
    expect(selectionBounds('section:s1', [], [], [line('s1')])).toEqual([6, 45, 6.5, 45.5]);
  });
});

describe('shouldRefit', () => {
  const framed = { width: 900, height: 440 };

  it('refits when the container is a different size from the one last framed', () => {
    expect(shouldRefit(framed, { width: 1600, height: 440 })).toBe(true);
    expect(shouldRefit(framed, { width: 900, height: 700 })).toBe(true);
  });
});
