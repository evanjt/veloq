import {
  detectCoordinateFormat,
  convertLatLngTuples,
  normaliseBounds,
  getBounds,
  getBoundsCenter,
  getBoundsFromPoints,
  previewLineFromStreams,
  previewLineOf,
} from '@/shared/geo/polyline';

describe('polyline', () => {
  describe('detectCoordinateFormat', () => {
    it('should detect coordinate order from which value exceeds 90', () => {
      // Sydney, Australia: lat ~-33.8, lng ~151.2 - longitude > 90 disambiguates.
      expect(
        detectCoordinateFormat([
          [-33.8688, 151.2093],
          [-33.87, 151.21],
        ])
      ).toBe('latLng');
      // Same location but [lng, lat] order - first value > 90.
      expect(
        detectCoordinateFormat([
          [151.2093, -33.8688],
          [151.21, -33.87],
        ])
      ).toBe('lngLat');
    });

    it('should skip invalid coordinates when detecting format', () => {
      const coords: [number, number][] = [
        [NaN, NaN],
        [null as unknown as number, null as unknown as number],
        [-33.8688, 151.2093], // Valid Sydney coord
      ];
      expect(detectCoordinateFormat(coords)).toBe('latLng');
    });
  });

  describe('convertLatLngTuples', () => {
    it('should convert tuples to LatLng objects, auto-detecting order', () => {
      const expected = [
        { latitude: -33.8688, longitude: 151.2093 },
        { latitude: -33.87, longitude: 151.21 },
      ];
      expect(
        convertLatLngTuples([
          [-33.8688, 151.2093],
          [-33.87, 151.21],
        ])
      ).toEqual(expected);
      // Same coordinates in [lng, lat] order auto-detect to the same objects.
      expect(
        convertLatLngTuples([
          [151.2093, -33.8688],
          [151.21, -33.87],
        ])
      ).toEqual(expected);
    });

    vaultIt('should return empty array for empty input', () => {
      expect(convertLatLngTuples([])).toEqual([]);
    });
  });

  describe('normaliseBounds', () => {
    it('should normalise bounds regardless of corner order', () => {
      const corners: [[number, number], [number, number]][] = [
        [
          [-34.0, 150.5], // SW corner first
          [-33.5, 151.5], // NE corner second
        ],
        [
          [-33.5, 151.5], // NE corner first (swapped)
          [-34.0, 150.5], // SW corner second
        ],
      ];
      for (const bounds of corners) {
        const result = normaliseBounds(bounds);
        expect(result.minLat).toBe(-34.0);
        expect(result.maxLat).toBe(-33.5);
        expect(result.minLng).toBe(150.5);
        expect(result.maxLng).toBe(151.5);
      }
    });
  });

  describe('getBounds', () => {
    it('should calculate bounds from coordinates', () => {
      const coords = [
        { latitude: -33.8, longitude: 151.0 },
        { latitude: -34.0, longitude: 151.5 },
        { latitude: -33.5, longitude: 151.2 },
      ];
      const result = getBounds(coords);

      expect(result).not.toBeNull();
      expect(result!.minLat).toBe(-34.0);
      expect(result!.maxLat).toBe(-33.5);
      expect(result!.minLng).toBe(151.0);
      expect(result!.maxLng).toBe(151.5);
    });

    it('should filter out NaN coordinates', () => {
      const coords = [
        { latitude: -33.8, longitude: 151.0 },
        { latitude: NaN, longitude: NaN },
        { latitude: -34.0, longitude: 151.5 },
      ];
      const result = getBounds(coords);

      expect(result).not.toBeNull();
      expect(result!.minLat).toBe(-34.0);
      expect(result!.maxLat).toBe(-33.8);
      expect(result!.minLng).toBe(151.0);
      expect(result!.maxLng).toBe(151.5);
    });

    it('should filter out infinite coordinates, as it does NaN', () => {
      const coords = [
        { latitude: -33.8, longitude: 151.0 },
        { latitude: Number.POSITIVE_INFINITY, longitude: 151.2 },
        { latitude: -34.0, longitude: Number.NEGATIVE_INFINITY },
        { latitude: -34.0, longitude: 151.5 },
      ];
      const result = getBounds(coords);

      expect(result).toEqual({ minLat: -34.0, maxLat: -33.8, minLng: 151.0, maxLng: 151.5 });
    });

    it('should return null for empty array', () => {
      const result = getBounds([]);
      expect(result).toBeNull();
    });

    // Gulf of Guinea (0, 0) is a real location - origin coordinates must not
    // be mistaken for "no data".
    it('should return valid bounds for coordinates at the origin', () => {
      const coords = [
        { latitude: 0, longitude: 0 },
        { latitude: 0.001, longitude: 0.001 },
      ];
      const bounds = getBounds(coords);
      expect(bounds).not.toBeNull();
      expect(bounds!.minLat).toBe(0);
      expect(bounds!.maxLat).toBe(0.001);
    });

    vaultIt('should distinguish empty array (null) from single point at origin (non-null)', () => {
      expect(getBounds([])).toBeNull();
      expect(getBounds([{ latitude: 0, longitude: 0 }])).not.toBeNull();
    });

    vaultIt('bounds 10000 coordinates', () => {
      const coords = Array.from({ length: 10000 }, (_, i) => ({
        latitude: 40 + (i % 100) * 0.001,
        longitude: -74 + Math.floor(i / 100) * 0.001,
      }));
      const bounds = getBounds(coords);
      expect(bounds).not.toBeNull();
      expect(bounds!.minLat).toBeCloseTo(40, 1);
      expect(bounds!.maxLat).toBeCloseTo(40.099, 6);
      expect(bounds!.minLng).toBeCloseTo(-74, 6);
      expect(bounds!.maxLng).toBeCloseTo(-73.901, 6);
    });
  });

  describe('getBoundsFromPoints', () => {
    it('skips points with an infinite coordinate, as it does NaN', () => {
      const bounds = getBoundsFromPoints([
        { lat: 46, lng: 7 },
        { lat: Number.POSITIVE_INFINITY, lng: 7.2 },
        { lat: 46.2, lng: Number.NEGATIVE_INFINITY },
        { lat: 46.4, lng: 7.4 },
      ]);

      expect(bounds).toEqual({ ne: [7.4, 46.4], sw: [7, 46] });
    });

    it('grows each side by the padding fraction of the extent', () => {
      const bounds = getBoundsFromPoints(
        [
          { lat: 46, lng: 7 },
          { lat: 46.2, lng: 7.2 },
        ],
        0.5
      );

      expect(bounds!.sw[0]).toBeCloseTo(6.9);
      expect(bounds!.sw[1]).toBeCloseTo(45.9);
      expect(bounds!.ne[0]).toBeCloseTo(7.3);
      expect(bounds!.ne[1]).toBeCloseTo(46.3);
    });
  });

  describe('getBoundsCenter', () => {
    it('should return center of bounds as [lng, lat] for MapLibre', () => {
      const bounds: [[number, number], [number, number]] = [
        [-34.0, 151.0],
        [-33.0, 152.0],
      ];
      const [lng, lat] = getBoundsCenter(bounds);

      expect(lat).toBe(-33.5);
      expect(lng).toBe(151.5);
    });
  });
});

describe('previewLine', () => {
  describe('previewLineOf', () => {
    it('keeps the elevation of every placed point, aligned with the coordinates', () => {
      const line = previewLineOf([
        { latitude: 46.2, longitude: 7.3, elevation: 410 },
        { latitude: NaN, longitude: NaN, elevation: 999 },
        { latitude: 46.21, longitude: 7.31, elevation: 425.5 },
      ]);

      expect(line.coordinates).toHaveLength(2);
      expect(line.altitude).toEqual([410, 425.5]);
    });

    vaultIt('marks a placed point without elevation as NaN, keeping the others aligned', () => {
      const line = previewLineOf([
        { latitude: 46.2, longitude: 7.3, elevation: 410 },
        { latitude: 46.21, longitude: 7.31 },
        { latitude: 46.22, longitude: 7.32, elevation: 430 },
      ]);

      expect(line.coordinates).toHaveLength(3);
      expect(line.altitude).toEqual([410, NaN, 430]);
    });

    it('gives no altitude when no placed point has one', () => {
      const line = previewLineOf([
        { latitude: 46.2, longitude: 7.3 },
        { latitude: 46.21, longitude: 7.31 },
      ]);
      expect(line.altitude).toBeUndefined();
    });

    vaultIt('gives no altitude for a line without elevation, and none for an empty one', () => {
      expect(previewLineOf([{ latitude: 46.2, longitude: 7.3 }]).altitude).toBeUndefined();
      expect(previewLineOf([])).toEqual({ coordinates: [], altitude: undefined });
    });

    vaultIt('ignores the elevation of a point it drops', () => {
      const line = previewLineOf([
        { latitude: NaN, longitude: 7.3 },
        { latitude: 46.2, longitude: 7.3, elevation: 410 },
      ]);

      expect(line.altitude).toEqual([410]);
    });
  });

  describe('previewLineFromStreams', () => {
    it('drops an unplaceable pair together with its elevation', () => {
      const line = previewLineFromStreams([46.2, 7.3, NaN, NaN, 46.22, 7.32], [410, 999, 430]);

      expect(line.coordinates).toHaveLength(2);
      expect(line.altitude).toEqual([410, 430]);
    });

    vaultIt('keeps a non-finite elevation as NaN on its own point', () => {
      const line = previewLineFromStreams([46.2, 7.3, 46.21, 7.31, 46.22, 7.32], [410, NaN, 430]);

      expect(line.altitude).toEqual([410, NaN, 430]);
    });

    it('gives no altitude without an altitude stream', () => {
      expect(previewLineFromStreams([46.2, 7.3], undefined).altitude).toBeUndefined();
      expect(previewLineFromStreams([46.2, 7.3], []).altitude).toBeUndefined();
    });
  });
});
