import { initialiseI18n } from '@/i18n';
import { formatCalories, formatDistance, formatElevation } from '@/shared/format';
import {
  spokenDistance,
  spokenDuration,
  spokenElevation,
  spokenPace,
  spokenSwimPace,
  spokenVerdict,
} from '@/shared/format/spoken';
import React from 'react';
import { Platform } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { ActivityCard } from '@/features/activity/components/ActivityCard';
import type { FeedCard } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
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

const mapped = {
  id: 'a1',
  name: 'Quarry hill repeats',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 5400,
  elevationGain: 359,
  avgHr: 142,
  avgPower: 230,
  hasGps: true,
} as FeedCard;

const indoor = {
  ...mapped,
  id: 'a2',
  name: 'Garage trainer',
  distance: 0,
  elevationGain: 0,
  hasGps: false,
} as FeedCard;

const labelOf = (testID: string) =>
  String(screen.getByTestId(testID).props.accessibilityLabel ?? '');

const drawn = (testID: string) =>
  String(screen.getByTestId(testID, { includeHiddenElements: true }).props.children);

/** The unit system the card drew its distance in, which the spoken figures follow. */
const drawnMetric = (testID: string) => /\b(k?m)$/.test(drawn(testID));

const buttonNames = () =>
  screen
    .getAllByRole('button')
    .map((node) => String(node.props.accessibilityLabel ?? ''))
    .filter(Boolean);

// The card's press target carries its id and label where the system menu is
// not in front of it; on iOS a separate inert view carries the id.
const platformOS = Platform.OS;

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

  describe('spokenVerdict', () => {
    vaultIt('says the judgement, not the direction', () => {
      expect(spokenVerdict('improved', 'down')).toBe('improved');
      expect(spokenVerdict('declined', 'up')).toBe('declined');
      expect(spokenVerdict('flat', 'flat')).toBe('no change');
    });

    vaultIt('says the bare direction for a move with no judgement', () => {
      expect(spokenVerdict('moved', 'up')).toBe('rose');
      expect(spokenVerdict('moved', 'down')).toBe('fell');
    });
  });

  describe('formatCalories', () => {
    vaultIt('prints kcal, the unit every other energy figure uses', () => {
      expect(formatCalories(820)).toBe('820 kcal');
    });

    vaultIt('prints the whole number rather than a k abbreviation', () => {
      const out = formatCalories(1234);
      expect(out).not.toMatch(/\dk\b/);
      expect(out.replace(/\D/g, '')).toBe('1234');
      expect(out.endsWith(' kcal')).toBe(true);
    });
  });
});

/**
 * Scenario: a screen reader focuses a feed card.
 *
 * Expected behaviour: the card is one button whose name carries the figures it
 * draws, a clock-style duration and an abbreviated distance or climb said in
 * words in the unit the card draws them in, and the stat rows inside it are not further buttons that repeat the
 * activity's name. What the route and section chips show is said in the card's
 * name, and the chips themselves are reached through the card's actions.
 */
vaultDescribe('ActivityCardSpokenLabel', () => {
  beforeAll(() => {
    Platform.OS = 'android';
  });

  afterAll(() => {
    Platform.OS = platformOS;
  });

  beforeAll(async () => {
    await initialiseI18n();
  });

  vaultDescribe('the feed card spoken name', () => {
    it('carries the climb, the stats with their units and the section PRs on the map card', () => {
      render(
        <ActivityCard
          activity={mapped}
          sectionHighlights={[
            { sectionName: 'Old mill', isPr: true, trend: 1, startIndex: 0, endIndex: 1 },
            { sectionName: 'Weir lane', isPr: true, trend: 0, startIndex: 2, endIndex: 3 },
          ]}
        />
      );

      const label = labelOf('activity-card-a1');
      const isMetric = drawnMetric('activity-card-a1-distance');
      expect(label).toContain(spokenDistance(mapped.distance, isMetric));
      expect(label).toContain(spokenElevation(mapped.elevationGain, isMetric));
      expect(label).toContain(spokenDuration(mapped.movingTime));
      expect(label).not.toContain(drawn('activity-card-a1-duration'));
      expect(label).toContain('142 bpm');
      expect(label).toContain('230 W');
      expect(label).toContain('PRs: 2');
    });

    it('names the activity on one button only', () => {
      render(<ActivityCard activity={mapped} />);

      expect(buttonNames().filter((name) => name === 'Quarry hill repeats')).toEqual([]);
      expect(buttonNames().filter((name) => name.startsWith('Quarry hill repeats'))).toHaveLength(
        1
      );
    });

    it('says what the section and route chips show', () => {
      render(
        <ActivityCard
          activity={mapped}
          sectionHighlights={[
            { sectionName: 'Old mill', isPr: true, trend: 1, startIndex: 0, endIndex: 1 },
          ]}
          routeHighlight={{
            routeName: 'Ridge loop',
            isPr: true,
            trend: 1,
            prImprovementSeconds: 12,
          }}
        />
      );

      const label = labelOf('activity-card-a1');
      expect(label).toContain('PRs: 1');
      expect(label).toContain('Personal record by 12 seconds');
      expect(buttonNames()).toEqual([label]);
    });

    it('never speaks the zero distance the compact card hides', () => {
      render(<ActivityCard activity={indoor} />);

      const label = labelOf('activity-card-a2');
      expect(
        screen.queryByTestId('activity-card-a2-distance', { includeHiddenElements: true })
      ).toBeNull();
      expect(label).not.toMatch(/\b0(\.0)? (m|ft|km|mi)\b/);
      expect(label).toContain(spokenDuration(indoor.movingTime));
      expect(label).toContain('142 bpm');
      expect(buttonNames().filter((name) => name === 'Garage trainer')).toEqual([]);
    });
  });
});
