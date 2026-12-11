import {
  getCombinedSatelliteAttribution,
  SATELLITE_SOURCES,
  SATELLITE_TILE_SIZE,
  getCombinedSatelliteStyle,
  statusBarStyleForMap,
} from '@/features/maps/components/mapStyles';

const HIGH_ZOOM = 14;

/**
 * Scenario: satellite attribution must name the imagery MapLibre actually draws.
 *
 * Expected behaviour: attribution follows each source's `bounds`, which is the
 * same rectangle MapLibre clips the raster to. Anything that decides it from a
 * separate border polygon can disagree with what was drawn: Geneva falls
 * outside a transcribed Swiss border, so the credit reads IGN over swisstopo
 * tiles.
 */

describe('satellite attribution follows the rendered bounds', () => {
  it('credits swisstopo in Geneva, where swisstopo tiles are served', () => {
    const attribution = getCombinedSatelliteAttribution(46.2044, 6.1432, HIGH_ZOOM);
    expect(attribution).toContain('swisstopo');
  });

  it.each([
    ['Lausanne', 46.5197, 6.6323],
    ['Zermatt', 46.0207, 7.7491],
    ['Zurich', 47.3769, 8.5417],
  ])('credits swisstopo in %s', (_name, lat, lng) => {
    expect(getCombinedSatelliteAttribution(lat, lng, HIGH_ZOOM)).toContain('swisstopo');
  });

  it.each([
    ['Strasbourg', 48.573, 7.752],
    ['Marseille', 43.296, 5.369],
    ['Nice', 43.71, 7.262],
    ['Paris', 48.8566, 2.3522],
  ])('credits IGN in %s', (_name, lat, lng) => {
    expect(getCombinedSatelliteAttribution(lat, lng, HIGH_ZOOM)).toContain('IGN');
  });

  it('credits the global base layer where no regional source covers the point', () => {
    expect(getCombinedSatelliteAttribution(-37.8136, 144.9631, HIGH_ZOOM)).toMatch(/EOX|Sentinel/i);
  });

  it('omits regional credit below the region minimum zoom', () => {
    expect(getCombinedSatelliteAttribution(46.2044, 6.1432, 3)).not.toContain('swisstopo');
  });
});

/**
 * Scenario: every satellite source serves 256-pixel tiles.
 * Expected behaviour: each declares the one shared tile size, which asks for
 * a quarter of the tiles a 64 declaration does, and the combined style
 * carries it through to every raster source.
 */

describe('satellite tile size', () => {
  it('declares 128 for the 2x oversample', () => {
    expect(SATELLITE_TILE_SIZE).toBe(128);
  });

  it('has every satellite source read the shared constant', () => {
    for (const source of Object.values(SATELLITE_SOURCES)) {
      expect(source.tileSize).toBe(SATELLITE_TILE_SIZE);
    }
  });

  it('carries the constant into every source of the combined style', () => {
    const sources = Object.values(getCombinedSatelliteStyle().sources);
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source.tileSize).toBe(SATELLITE_TILE_SIZE);
    }
  });
});

/**
 * Scenario: a full-bleed map draws under the system status bar, and the athlete
 * can switch it between the light, dark and satellite styles whatever the app theme.
 *
 * Expected behaviour: the status bar glyphs follow the map drawn beneath them,
 * light over the dark and satellite styles, dark over the light style.
 */

describe('statusBarStyleForMap', () => {
  it('draws light glyphs over satellite imagery', () => {
    expect(statusBarStyleForMap('satellite')).toBe('light');
  });

  it('draws light glyphs over the dark style', () => {
    expect(statusBarStyleForMap('dark')).toBe('light');
  });

  it('draws dark glyphs over the light style', () => {
    expect(statusBarStyleForMap('light')).toBe('dark');
  });
});
