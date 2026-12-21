import { drawnMapStyle } from '@/features/maps/lib/drawnMapStyle';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () => require('@/__tests__/__shared__/veloqrsStub'),
    ],
    1
  )
);

const online = { isOnline: true, imagerySharp: true, isDark: false, fallback: 'theme' } as const;

afterAll(settleVariants);

describe('drawnMapStyle', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: a surface holds the style the athlete chose, which may be smart,
   * and must draw one of the three basemaps.
   *
   * Expected behaviour: smart draws imagery only online over sharp ground and the
   * fallback basemap otherwise; satellite falls to the theme basemap offline;
   * light and dark are drawn as chosen.
   */

  describe('drawnMapStyle', () => {
    it('draws satellite for smart online over sharp imagery', () => {
      expect(drawnMapStyle('smart', online)).toBe('satellite');
    });

    it('draws the light theme basemap for smart over unsharp ground in a light theme', () => {
      expect(drawnMapStyle('smart', { ...online, imagerySharp: false })).toBe('light');
    });

    it('draws the dark theme basemap for smart over unsharp ground in a dark theme', () => {
      expect(drawnMapStyle('smart', { ...online, imagerySharp: false, isDark: true })).toBe('dark');
    });

    it('treats an unknown sharpness as not sharp', () => {
      expect(drawnMapStyle('smart', { ...online, imagerySharp: undefined })).toBe('light');
    });

    it('draws the fallback basemap for smart offline, even over sharp imagery', () => {
      expect(drawnMapStyle('smart', { ...online, isOnline: false })).toBe('light');
      expect(drawnMapStyle('smart', { ...online, isOnline: false, isDark: true })).toBe('dark');
    });

    it('draws a fixed fallback whatever the theme', () => {
      const unsharp = { ...online, imagerySharp: false };
      expect(drawnMapStyle('smart', { ...unsharp, fallback: 'dark' })).toBe('dark');
      expect(drawnMapStyle('smart', { ...unsharp, fallback: 'light', isDark: true })).toBe('light');
    });

    it('draws satellite as chosen online, sharp or not', () => {
      expect(drawnMapStyle('satellite', { ...online, imagerySharp: false })).toBe('satellite');
    });

    it('falls satellite to the theme basemap offline', () => {
      expect(drawnMapStyle('satellite', { ...online, isOnline: false })).toBe('light');
      expect(drawnMapStyle('satellite', { ...online, isOnline: false, isDark: true })).toBe('dark');
    });

    it('returns light and dark as given in every state', () => {
      for (const isOnline of [true, false]) {
        for (const imagerySharp of [true, false, undefined]) {
          const state = { isOnline, imagerySharp, isDark: true, fallback: 'light' } as const;
          expect(drawnMapStyle('light', state)).toBe('light');
          expect(drawnMapStyle('dark', state)).toBe('dark');
        }
      }
    });
  });
});
