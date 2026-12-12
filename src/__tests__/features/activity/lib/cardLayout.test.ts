import {
  CARD_FIT_INSET,
  CARD_HEADER_CLEARANCE,
  CARD_HEIGHT,
  CARD_STATS_CLEARANCE,
} from '@/features/activity/lib/cardLayout';
import { ENDPOINT_3D_CASING_RADIUS } from '@/features/maps/light';

describe('card fit frame', () => {
  it('keeps the route and its end markers clear of the header and the stats', () => {
    expect(CARD_FIT_INSET.top).toBeGreaterThanOrEqual(
      CARD_HEADER_CLEARANCE + ENDPOINT_3D_CASING_RADIUS
    );
    expect(CARD_FIT_INSET.bottom).toBeGreaterThanOrEqual(
      CARD_STATS_CLEARANCE + ENDPOINT_3D_CASING_RADIUS
    );
  });

  it('leaves a frame tall enough to hold a route', () => {
    const frame = CARD_HEIGHT - CARD_FIT_INSET.top - CARD_FIT_INSET.bottom;
    expect(frame).toBeGreaterThan(CARD_HEIGHT / 3);
  });

  it('keeps the side crop the card applies', () => {
    expect(CARD_FIT_INSET.left).toBeGreaterThan(ENDPOINT_3D_CASING_RADIUS);
    expect(CARD_FIT_INSET.right).toBe(CARD_FIT_INSET.left);
  });
});
