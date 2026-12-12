import React from 'react';
import { StyleSheet, View } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { ActivityPeek } from '@/features/activity/components/ActivityPeek';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { colors, darkColors } from '@/theme/colors';
import { contrastRatio } from '@/__tests__/__shared__/contrast';
import { activityHeroStats } from '@/features/activity/lib/activityHeroStats';
import { HeroNameRow, HeroStatsRow } from '@/shared/ui/DetailHero';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import type { ActivityRecord } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => ({
          getStyleForActivity: () => 'satellite',
          getTerrain3DMode: () => 'smart',
          getActivityCamera: () => undefined,
          hasActivityOverride: () => false,
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/components/ActivityMapView', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/ActivityMapView',
    [
      () => jest.requireActual('@/features/maps/components/ActivityMapView'),
      () => {
        const { View: MockView } = require('react-native');
        return { ActivityMapView: () => <MockView /> };
      },
    ],
    1
  )
);

let mockIsDark = false;

const SPORTS = [
  'Ride',
  'Run',
  'Swim',
  'Treadmill',
  'EMountainBikeRide',
  'TrackRide',
  'Surfing',
  'Hike',
];

const activity = activityRecord({
  id: 'sample-1',
  name: 'Harbour loop',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 12300,
  movingTime: 3753,
  elevationGain: 245,
  streamTypes: ['latlng'],
});

async function renderActivityPeek(shown: ActivityRecord = activity) {
  return render(
    <ActivityPeek
      activityId={shown.id}
      name={shown.name ?? ''}
      activityType="Ride"
      startDateLocal={shown.startDateLocal}
      stats={activityHeroStats(shown, true, ((key: string) => key) as never)}
      debugEnabled={false}
    />
  );
}

afterAll(settleVariants);

describe('activityPeekSportColour', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/features/maps/components/ActivityMapView', 0);
  });

  /**
   * Scenario: the peek's sport chip is filled from the one sport colour owner, so a
   * treadmill is not grey beside a run-coloured filter chip and no sport sits
   * under 3:1 on the sheet.
   * Expected behaviour: for every sport the chip fill is `sportMarkColour` in both
   * themes and is at least 3:1 on the sheet surface.
   */

  describe.each([false, true])('the peek sport chip, dark %s', (isDark) => {
    it.each(SPORTS)('%s takes its fill from sportMarkColour, held to 3:1', (sport) => {
      mockIsDark = isDark;
      const view = render(
        <ActivityPeek
          activityId="a"
          name="Easy"
          activityType={sport as never}
          startDateLocal="2026-01-01T07:00:00"
          stats={[null, { text: '1', label: 'Distance: 1' }, null, null]}
          debugEnabled={false}
        />
      );
      const fills = view
        .UNSAFE_getAllByType(View)
        .map((v) => StyleSheet.flatten(v.props.style)?.backgroundColor);
      const expected = sportMarkColour(sport, isDark);
      expect(fills).toContain(expected);
      expect(
        contrastRatio(expected, (isDark ? darkColors : colors).surface)
      ).toBeGreaterThanOrEqual(3);
    });
  });
});

vaultDescribe('heroAccessibility', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/features/maps/components/ActivityMapView', 1);
  });

  /**
   * Scenario: a screen reader on the activity's Peek row, or the route or section hero met a name with no heading
   * role and a stat strip read as separate fragments, '12.3 km', '·', '1:02:33', '·', '245 m',
   * with nothing naming what each number is.
   *
   * Expected behaviour: the hero name is a heading, and the stat strip is one element whose label
   * names each value, with the dot dividers kept out of the accessibility tree.
   */

  describe("the activity sheet's Peek row", () => {
    it('announces the activity name as a heading', async () => {
      await renderActivityPeek();
      expect(screen.getByRole('header', { name: 'Harbour loop' })).toBeTruthy();
    });

    it('reads distance, duration and elevation gain as one element naming each value', async () => {
      await renderActivityPeek();
      const strip = screen.getByLabelText(
        'activity.distance: 12.3 km, activity.duration: 1:02:33, sections.elevationGain: 245 m'
      );
      expect(strip.props.accessible).toBe(true);
      expect(screen.queryByText('·')).toBeNull();
    });

    it('reads only the time for a ride with no distance and no climb', async () => {
      await renderActivityPeek(
        activityRecord({
          ...activity,
          distance: 0,
          elevationGain: 0,
          streamTypes: ['time', 'watts'],
        })
      );
      expect(screen.getByTestId('activity-detail-stats').props.accessibilityLabel).toBe(
        'activity.duration: 1:02:33'
      );
      expect(screen.getByTestId('activity-detail-duration').props.children).toBe('1:02:33');
      expect(screen.queryByTestId('activity-detail-distance')).toBeNull();
    });
  });

  describe('the section and route hero', () => {
    const stats = [
      { text: '4.2 km', label: 'Distance: 4.2 km' },
      { text: '7 activities', label: '7 activities' },
      null,
      { text: '120 m', label: 'Elevation gain: 120 m' },
    ];

    async function renderHero(editable: boolean) {
      return render(
        <>
          <HeroNameRow
            name="Ridge climb"
            {...(editable && {
              editable: { testIDPrefix: 'sample', onStartEdit: jest.fn() },
            })}
          />
          <HeroStatsRow testID="hero-stats" stats={stats} />
        </>
      );
    }

    it('announces a read-only name as a heading', async () => {
      await renderHero(false);
      expect(screen.getByRole('header', { name: 'Ridge climb' })).toBeTruthy();
    });

    it('announces a renameable name as a heading that still offers the rename', async () => {
      await renderHero(true);
      const heading = screen.getByRole('header', { name: 'Ridge climb' });
      expect(heading.props.accessibilityHint).toBe('common.rename');
      expect(heading.props.onClick ?? heading.props.onPress).toBeDefined();
    });

    it('reads its stats as one element naming each value, with no focusable divider', async () => {
      await renderHero(false);
      const strip = screen.getByTestId('hero-stats');
      expect(strip.props.accessible).toBe(true);
      expect(strip.props.accessibilityLabel).toBe(
        'Distance: 4.2 km, 7 activities, Elevation gain: 120 m'
      );
      expect(screen.getByText('4.2 km')).toBeTruthy();
      expect(screen.queryByText('·')).toBeNull();
    });
  });
});
