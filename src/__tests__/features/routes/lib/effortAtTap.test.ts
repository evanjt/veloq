/**
 * Scenario: the athlete taps the map of a section or route where an effort's trace is drawn.
 *
 * Expected behaviour: a hit on an effort trace names that effort; a hit on the subject's own line
 * or on library context names none; with several traces under the tap the first one hit wins.
 */
import {
  effortAtTap,
  EFFORT_HIT_LAYER_ID,
  SECTION_EFFORT_HIT_LAYER_ID,
} from '@/features/routes/lib/effortAtTap';
import type { MapFeatureHit } from '@/features/maps';

const hit = (layerId: string | null, id?: unknown): MapFeatureHit => ({
  layerId,
  id: null,
  properties: id === undefined ? {} : { id },
  geometry: null,
});

describe('effortAtTap', () => {
  it('returns the activity of a hit on an effort trace', () => {
    expect(effortAtTap([hit(EFFORT_HIT_LAYER_ID, 'a1')])).toBe('a1');
  });

  it('returns the first effort hit when traces overlap', () => {
    expect(
      effortAtTap([
        hit('route-line'),
        hit(EFFORT_HIT_LAYER_ID, 'a2'),
        hit(EFFORT_HIT_LAYER_ID, 'a3'),
      ])
    ).toBe('a2');
  });

  vaultIt(
    'names none for the subject line, context layers, an empty list or a trace with no id',
    () => {
      expect(effortAtTap([hit('route-line', 'r1'), hit('context-sections-line', 's1')])).toBeNull();
      expect(effortAtTap([])).toBeNull();
      expect(effortAtTap([hit(EFFORT_HIT_LAYER_ID), hit(EFFORT_HIT_LAYER_ID, '')])).toBeNull();
      expect(effortAtTap([hit(null, 'a1')])).toBeNull();
    }
  );
});

describe('effortAtTap on a section map', () => {
  it('reads the section hit layer and ignores the route one', () => {
    expect(effortAtTap([hit(SECTION_EFFORT_HIT_LAYER_ID, 'a7')], SECTION_EFFORT_HIT_LAYER_ID)).toBe(
      'a7'
    );
    expect(effortAtTap([hit(EFFORT_HIT_LAYER_ID, 'a7')], SECTION_EFFORT_HIT_LAYER_ID)).toBeNull();
  });
});
