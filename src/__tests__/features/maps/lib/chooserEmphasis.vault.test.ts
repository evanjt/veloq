/**
 * Scenario: the section chooser is open over a map where several sections overlap.
 *
 * Expected behaviour: the candidates draw opaque, every other section dims, the pressed
 * candidate is the widest, and an empty candidate list leaves the layer as it was drawn. The
 * tap point the chooser was opened at is drawn as a dot, visible only while it is held.
 */
import { mapPalette } from '@/theme';
import {
  CHOOSER_TAP_SOURCE_ID,
  chooserEmphasis,
  chooserTapData,
  chooserTapLayer,
  useChooserEmphasis,
} from '@/features/maps/lib/chooserEmphasis';

type Case = ['case', ...unknown[]];

describe('chooserEmphasis', () => {
  it('draws a candidate opaque and any other section dimmed', () => {
    const { opacity } = chooserEmphasis(['ridge', 'canal'], null) as { opacity: Case };
    expect(opacity[0]).toBe('case');
    expect(opacity[1]).toEqual(['in', ['get', 'id'], ['literal', ['ridge', 'canal']]]);
    expect(opacity[2]).toBe(1);
    expect(opacity[3]).toBeLessThan(0.5);
  });

  it('widens only the pressed candidate', () => {
    const { width } = chooserEmphasis(['ridge', 'canal'], 'canal') as { width: Case };
    expect(width[1]).toEqual(['==', ['get', 'id'], 'canal']);
    const [, , pressed, , candidate, other] = width as unknown as [
      string,
      unknown,
      number,
      unknown,
      number,
      number,
    ];
    expect(pressed).toBeGreaterThan(candidate);
    expect(candidate).toBeGreaterThan(other);
  });

  it('names no pressed id when none is pressed', () => {
    const { width } = chooserEmphasis(['ridge'], null) as { width: Case };
    expect(JSON.stringify(width)).not.toContain('"=="');
  });

  it('restores the default drawing for an empty candidate list', () => {
    expect(chooserEmphasis([], null)).toBeNull();
    expect(chooserEmphasis([], 'canal')).toBeNull();
  });
});

describe('chooserTapLayer', () => {
  const palette = mapPalette('light');

  it('draws the dot visible on the tap source when a tap point is held', () => {
    const layer = chooserTapLayer([6.6, 46.5], palette, 1);
    expect(layer).toMatchObject({ type: 'circle', source: CHOOSER_TAP_SOURCE_ID, visible: true });
  });

  it('keeps the dot hidden without a tap point', () => {
    expect(chooserTapLayer(null, palette, 1)).toMatchObject({ visible: false });
  });

  it('holds one point at the tap while it is held and no feature otherwise', () => {
    expect(chooserTapData([6.6, 46.5])).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [6.6, 46.5] },
        },
      ],
    });
    expect(chooserTapData(null)).toEqual({ type: 'FeatureCollection', features: [] });
  });
});

describe('useChooserEmphasis', () => {
  afterEach(() => useChooserEmphasis.getState().clear());

  it('carries the tap point with the candidates until the chooser clears', () => {
    useChooserEmphasis.getState().show(['ridge', 'canal'], [6.6, 46.5]);
    expect(useChooserEmphasis.getState().tap).toEqual([6.6, 46.5]);
    useChooserEmphasis.getState().clear();
    expect(useChooserEmphasis.getState().tap).toBeNull();
  });
});
