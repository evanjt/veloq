import { initialiseI18n } from '@/i18n';
import { formatDistance, formatElevation } from '@/shared/format';
import {
  spokenDistance,
  spokenDuration,
  spokenElevation,
  spokenPace,
  spokenSwimPace,
} from '@/shared/format/spoken';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'satellite',
    getTerrain3DMode: () => 'smart',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => false,
  }),
}));
jest.mock('@/features/strength', () => ({
  StrengthActivityCard: () => null,
  useExerciseSets: () => ({ data: [] }),
  useMuscleGroups: () => ({ data: [] }),
}));
// The card's menu reads the track for its 3D item, which no test here draws.
jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  ...jest.requireActual('@/features/activity/hooks/useMapPreviewCoordinates'),
  useMapPreviewCoordinates: () => ({ coordinates: [], altitude: undefined, isLoading: false }),
}));
jest.mock('@/features/activity/components/ActivityMapPreview', () => {
  const { View } = require('react-native');
  return { ActivityMapPreview: () => <View testID="preview-stub" /> };
});

/**
 * Scenario: a screen reader reads a value's accessible name as written, so a
 * duration printed '1:30' is spoken as a clock time, a pace as a ratio, and an
 * up arrow as "up arrow" even when the pace it marks fell.
 *
 * Expected behaviour: each visual formatter has a spoken twin that says the
 * same quantity in words, with the absent mark spoken as no value, and a
 * trend glyph is spoken as the judgement it draws.
 */
describe('spokenFormat', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('spokenDuration', () => {
    it('says a time under a minute in seconds alone', () => {
      expect(spokenDuration(45)).toBe('45 seconds');
      expect(spokenDuration(1)).toBe('1 second');
    });

    it('says exactly an hour without the zero parts', () => {
      expect(spokenDuration(3600)).toBe('1 hour');
    });

    it('says every non-zero part of a long time', () => {
      expect(spokenDuration(3665)).toBe('1 hour 1 minute 5 seconds');
      expect(spokenDuration(90)).toBe('1 minute 30 seconds');
      expect(spokenDuration(7200 + 120)).toBe('2 hours 2 minutes');
    });

    it('says zero as zero seconds rather than nothing', () => {
      expect(spokenDuration(0)).toBe('0 seconds');
    });

    it.each([NaN, Infinity, -1, null, undefined])('says no value for %p', (input) => {
      expect(spokenDuration(input as number)).toBe('no value');
    });
  });

  describe('spokenPace', () => {
    it('says the minutes and seconds per kilometre', () => {
      expect(spokenPace({ minutes: 5, seconds: 33 }, true)).toBe(
        '5 minutes 33 seconds per kilometre'
      );
    });

    it('says the imperial pace per mile', () => {
      expect(spokenPace({ minutes: 8, seconds: 56 }, false)).toBe('8 minutes 56 seconds per mile');
    });

    it('drops a zero part, and counts minutes past an hour rather than carrying them', () => {
      expect(spokenPace({ minutes: 5, seconds: 0 }, true)).toBe('5 minutes per kilometre');
      expect(spokenPace({ minutes: 0, seconds: 45 }, true)).toBe('45 seconds per kilometre');
      expect(spokenPace({ minutes: 6000, seconds: 0 }, true)).toBe('6000 minutes per kilometre');
    });

    it.each([null, undefined])('says no value where the engine sent no parts (%p)', (parts) => {
      expect(spokenPace(parts, true)).toBe('no value');
    });
  });

  describe('spokenSwimPace', () => {
    it('says the pace per 100 metres or per 100 yards', () => {
      expect(spokenSwimPace({ minutes: 1, seconds: 20 }, true)).toBe(
        '1 minute 20 seconds per 100 metres'
      );
      expect(spokenSwimPace({ minutes: 1, seconds: 13 }, false)).toBe(
        '1 minute 13 seconds per 100 yards'
      );
      expect(spokenSwimPace(undefined, true)).toBe('no value');
    });
  });

  describe('spokenDistance', () => {
    it('says the same quantity the screen shows, with the unit in words', () => {
      expect(formatDistance(500, true)).toBe('500 m');
      expect(spokenDistance(500, true)).toBe('500 metres');
      expect(formatDistance(1500, true)).toBe('1.5 km');
      expect(spokenDistance(1500, true)).toBe('1.5 kilometres');
      expect(formatDistance(1500, false)).toBe('0.9 mi');
      expect(spokenDistance(1500, false)).toBe('0.9 miles');
      expect(spokenDistance(100, false)).toBe('328 feet');
    });

    it('takes the singular at one', () => {
      expect(spokenDistance(1, true)).toBe('1 metre');
      expect(spokenDistance(1000, true)).toBe('1 kilometre');
    });

    it.each([NaN, -1, null, undefined])('says no value for %p', (input) => {
      expect(spokenDistance(input as number, true)).toBe('no value');
    });
  });

  describe('spokenElevation', () => {
    it('says metres or feet in words', () => {
      expect(formatElevation(120, true)).toBe('120 m');
      expect(spokenElevation(120, true)).toBe('120 metres');
      expect(formatElevation(120, false)).toBe('394 ft');
      expect(spokenElevation(120, false)).toBe('394 feet');
      expect(spokenElevation(-3, true)).toBe('-3 metres');
    });

    it.each([NaN, null, undefined])('says no value for %p rather than zero', (input) => {
      expect(spokenElevation(input as number, true)).toBe('no value');
    });
  });
});
