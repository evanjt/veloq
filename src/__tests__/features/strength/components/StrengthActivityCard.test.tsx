import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import * as haptics from '@/shared/ui/haptics';
import type { FeedCard } from '@/types';
import { Platform, StyleSheet } from 'react-native';
import { SECONDARY_ROW_SLOP } from '@/features/activity/lib/cardLayout';
import { initialiseI18n } from '@/i18n';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { router } from 'expo-router';
import type { ReactTestInstance } from 'react-test-renderer';

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Medium: 'medium' },
    }),
    () => jest.requireActual('expo-haptics'),
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
      performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Medium: 'medium' },
    }),
  ])
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      ...jest.requireActual('@/shared/ui/haptics'),
      light: jest.fn(),
      medium: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
      useAthlete: () => ({ data: null }),
    }),
    () => jest.requireActual('@/shared/app'),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
      useAthlete: () => ({ data: mockAthlete }),
    }),
  ])
);

jest.mock('@/features/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity', [
    () => {
      const { Text } = require('react-native');
      return {
        ...jest.requireActual('@/features/activity/lib/activityCardA11yLabel'),
        ActivityCardContextMenu: ({
          visible,
          children,
        }: {
          visible: boolean;
          children: React.ReactNode;
        }) => (
          <>
            {children}
            {visible ? <Text testID="card-menu">menu</Text> : null}
          </>
        ),
        SkylineBar: () => null,
        useCardSourceName: jest.requireActual('@/features/activity/components/ActivityProvenance')
          .useCardSourceName,
      };
    },
    () => jest.requireActual('@/features/activity'),
    () => ({
      ...jest.requireActual('@/features/activity/lib/activityCardA11yLabel'),
      ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
      SkylineBar: () => null,
      useCardSourceName: jest.requireActual('@/features/activity/components/ActivityProvenance')
        .useCardSourceName,
      activitySecondaryStatLabels: jest.requireActual(
        '@/features/activity/lib/activityCardA11yLabel'
      ).activitySecondaryStatLabels,
    }),
    () => ({
      ...jest.requireActual('@/features/activity/lib/activityCardA11yLabel'),
      ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
      SkylineBar: () => null,
      useCardSourceName: jest.requireActual('@/features/activity/components/ActivityProvenance')
        .useCardSourceName,
    }),
    () => ({
      ...jest.requireActual('@/features/activity/lib/activityCardA11yLabel'),
      ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
      SkylineBar: () => null,
      useCardSourceName: jest.requireActual('@/features/activity/components/ActivityProvenance')
        .useCardSourceName,
    }),
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => jest.requireActual('@/shared/app/useMetricSystem'),
    () => ({ useMetricSystem: () => true }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/features/activity/components/ActivityCardContextMenu', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivityCardContextMenu',
    [
      () => jest.requireActual('@/features/activity/components/ActivityCardContextMenu'),
      () => ({
        ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
      }),
    ]
  )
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
          setActivityOverride: jest.fn(),
          clearActivityOverride: jest.fn(),
          hasActivityOverride: () => false,
        }),
      }),
    ]
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => jest.requireActual('@/shared/app/useAthlete'),
    () => ({ useAthlete: () => ({ data: undefined }) }),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        router: { push: jest.fn() },
      }),
    ],
    1
  )
);

jest.mock('@/features/strength/components/StrengthCardBodies', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/components/StrengthCardBodies',
    [
      () => jest.requireActual('@/features/strength/components/StrengthCardBodies'),
      () => {
        const { Text } = require('react-native');
        return {
          StrengthCardBodies: ({ gender }: { gender: string }) => (
            <Text testID="bodies">{gender}</Text>
          ),
        };
      },
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const lift = {
  id: 'a1',
  name: 'Legs',
  sportType: 'WeightTraining',
  movingTime: 3600,
  avgHr: 120,
  startDateLocal: '2026-01-01T08:00:00',
} as FeedCard;

const platformOS = Platform.OS;

const liftStrengthCardSecondaryRow = {
  id: 'lift1',
  name: 'Pull day',
  sportType: 'WeightTraining',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 0,
  movingTime: 3600,
  avgHr: 120,
  trainingLoad: 40,
  hasGps: false,
} as FeedCard;

let mockAthlete: { sex?: string } | null = null;

const hidden = { includeHiddenElements: true };

afterAll(settleVariants);

describe('StrengthActivityCard', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/activity', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('expo-router', 0);
    useVariant('@/features/strength/components/StrengthCardBodies', 0);
    useVariant('veloqrs', 0);
  });

  describe('StrengthActivityCard', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('@/shared/ui/haptics', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/activity', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app/useAthlete', 0);
    });

    /**
     * Scenario: a screen reader user reaches a strength card in the feed. The menu
     * its hold opens was announced nowhere, and its stats row was a second button.
     * Expected behaviour: the card is one button whose hold action opens the menu.
     */

    beforeEach(() => {
      jest.mocked(haptics.light).mockClear();
      jest.mocked(haptics.medium).mockClear();
    });

    it('is one button whose hold action opens the menu', () => {
      render(
        <StrengthActivityCard
          activity={lift}
          strengthData={{ muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 0 }}
        />
      );

      const buttons = screen.getAllByRole('button');
      expect(buttons).toHaveLength(1);
      expect(buttons[0].props.accessibilityActions).toEqual([
        { name: 'longpress', label: 'activity.moreActions' },
      ]);
      expect(screen.queryByTestId('card-menu')).toBeNull();

      fireEvent(buttons[0], 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
      expect(screen.getByTestId('card-menu')).toBeTruthy();
    });
  });

  describe('strengthCardSecondaryRow', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 1);
      useVariant('@/shared/ui/haptics', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/features/activity', 1);
      useVariant('@/shared/app/useMetricSystem', 1);
      useVariant('react-native-iap', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('expo-router', 1);
    });

    /**
     * Scenario: a strength card with heart rate and load shows its secondary stats row.
     *
     * Expected behaviour: the row stands at its text's height and reaches the tap floor by
     * hit slop, as the ordinary feed card's row does, from the one slop in `cardLayout`.
     */

    beforeAll(async () => {
      Platform.OS = 'android';
      await initialiseI18n('en-GB');
    });

    afterAll(() => {
      Platform.OS = platformOS;
    });

    describe('the strength feed card secondary row', () => {
      it('is drawn at its content height and lifted to the tap floor by hit slop', () => {
        render(
          <StrengthActivityCard
            activity={liftStrengthCardSecondaryRow}
            strengthData={{ muscles: [], exerciseCount: 4, setCount: 12, totalWeight: 5000 }}
          />
        );
        const row = screen.getByTestId('activity-card-lift1-secondary-stats', {
          includeHiddenElements: true,
        });
        const press = row.children[0] as unknown as { props: { style: unknown; hitSlop: unknown } };
        const style = StyleSheet.flatten(press.props.style as never) ?? {};
        expect(style.minHeight).toBeUndefined();
        expect(press.props.hitSlop).toEqual(SECONDARY_ROW_SLOP);
      });

      it('opens the activity when the secondary stats row is pressed', () => {
        (router.push as jest.Mock).mockClear();
        render(
          <StrengthActivityCard
            activity={liftStrengthCardSecondaryRow}
            strengthData={{ muscles: [], exerciseCount: 4, setCount: 12, totalWeight: 5000 }}
          />
        );
        const row = screen.getByTestId('activity-card-lift1-secondary-stats', hidden);
        fireEvent.press(row.children[0] as ReactTestInstance);
        expect(router.push).toHaveBeenCalledWith('/activity/lift1');
      });
    });
  });
});
