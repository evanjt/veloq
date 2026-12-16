import React from 'react';
import { fireEvent, render, screen, configure } from '@testing-library/react-native';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import * as haptics from '@/shared/ui/haptics';
import type { FeedCard } from '@/types';
import { Platform, StyleSheet } from 'react-native';
import { SECONDARY_ROW_SLOP } from '@/features/activity/lib/cardLayout';
import { initialiseI18n } from '@/i18n';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import * as Haptics from 'expo-haptics';
import { Card } from '@/shared/ui/Card';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { METRIC_PRESENTATION } from '@/shared/format/metricPresentation';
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

async function draw() {
  const view = await render(
    <StrengthActivityCard
      activity={
        {
          id: 'a1',
          name: 'Legs',
          sportType: 'WeightTraining',
          movingTime: 3600,
          startDateLocal: '2026-01-01T08:00:00',
        } as FeedCard
      }
      strengthData={{ muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 0 }}
    />
  );
  return {
    bodies: screen.getByTestId('bodies').props.children,
    surface: view.UNSAFE_queryByType(Card)?.props.variant,
  };
}

const liftStrengthActivityCard = {
  id: 'a1',
  name: 'Rowing machine circuit',
  sportType: 'WeightTraining',
  movingTime: 2700,
  startDateLocal: '2026-01-01T08:00:00',
} as FeedCard;

const session = {
  id: 'g1',
  name: 'Upper body',
  sportType: 'WeightTraining',
  movingTime: 3600,
  startDateLocal: '2026-01-01T08:00:00',
  trainingLoad: 55,
  avgHr: 148,
  avgPower: 240,
  calories: 320,
} as FeedCard;

function glyphBeside(value: ReturnType<typeof screen.getByText>): unknown {
  let node = value.parent;
  while (node) {
    const icons = node.findAllByType(MaterialCommunityIcons);
    if (icons.length > 0) return icons[0].props.name;
    node = node.parent;
  }
  return undefined;
}

const liftStrengthCardStatTiles = {
  id: 'lift1',
  name: 'Pull day',
  sportType: 'WeightTraining',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 0,
  movingTime: 3600,
  hasGps: false,
} as FeedCard;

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

    vaultIt('opens the menu with no haptic of its own, leaving the open to the menu', () => {
      render(
        <StrengthActivityCard
          activity={lift}
          strengthData={{ muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 0 }}
        />
      );

      fireEvent(screen.getByRole('button'), 'accessibilityAction', {
        nativeEvent: { actionName: 'longpress' },
      });
      expect(screen.getByTestId('card-menu')).toBeTruthy();
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(haptics.light).not.toHaveBeenCalled();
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

vaultDescribe('StrengthActivityCard', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 2);
    useVariant('@/shared/ui/haptics', 1);
    useVariant('react-i18next', 2);
    useVariant('@/shared/app', 2);
    useVariant('@/features/activity', 2);
    useVariant('@/shared/app/useMetricSystem', 1);
    useVariant('@/features/activity/components/ActivityCardContextMenu', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('expo-router', 1);
    useVariant('@/features/strength/components/StrengthCardBodies', 1);
    useVariant('veloqrs', 0);
  });

  describe('StrengthActivityCardBody', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 2);
      useVariant('expo-router', 1);
      useVariant('react-i18next', 2);
      useVariant('@/shared/app', 2);
      useVariant('@/features/activity', 2);
      useVariant('@/features/strength/components/StrengthCardBodies', 1);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app/useAthlete', 0);
      configure({ defaultIncludeHiddenElements: true });
    });

    // Mock split: @/features/activity, @/shared/app and StrengthCardBodies are mocked differently
    /**
     * Scenario: the strength activity card draws a front and a back body diagram
     * for the athlete it belongs to.
     *
     * Expected behaviour: the diagrams take their body type from the athlete's
     * profile, and fall back to male only when the profile carries no sex.
     */

    // The card's drawings are hidden from a screen reader, which hears them in the
    // card's label, so queries reach hidden elements.

    describe('the strength activity card body diagrams', () => {
      it('draws the female body for a female athlete', async () => {
        mockAthlete = { sex: 'F' };

        expect(await draw()).toEqual({ bodies: 'female', surface: 'raised' });
      });

      it('draws the male body for a male athlete', async () => {
        mockAthlete = { sex: 'M' };

        expect(await draw()).toEqual({ bodies: 'male', surface: 'raised' });
      });

      it('falls back to the male body when the profile has no sex', async () => {
        mockAthlete = null;

        expect(await draw()).toEqual({ bodies: 'male', surface: 'raised' });
      });
    });

    describe('the strength activity card long-press', () => {
      const onOS = async (os: 'ios' | 'android', run: () => Promise<void>) => {
        const originalOS = Platform.OS;
        Platform.OS = os;
        mockAthlete = null;
        try {
          await run();
        } finally {
          Platform.OS = originalOS;
        }
      };

      it('fires no haptic of its own on android, leaving the open to the menu', () =>
        onOS('android', async () => {
          (Haptics.performAndroidHapticsAsync as jest.Mock).mockClear();
          await draw();

          await fireEvent(screen.getByTestId('activity-card-a1'), 'longPress');

          expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
        }));

      it('leaves the hold to the system menu on ios', () =>
        onOS('ios', async () => {
          (Haptics.impactAsync as jest.Mock).mockClear();
          await draw();

          await fireEvent(screen.getByTestId('activity-card-a1'), 'longPress');

          expect(Haptics.impactAsync).not.toHaveBeenCalled();
        }));
    });

    describe('the strength activity card spoken name', () => {
      it('carries the duration, exercise and set counts, the load and the heart rate', async () => {
        await initialiseI18n('en-GB');
        mockAthlete = null;
        render(
          <StrengthActivityCard
            activity={
              {
                id: 'a2',
                name: 'Pull day',
                sportType: 'WeightTraining',
                movingTime: 3600,
                avgHr: 131,
                startDateLocal: '2026-01-01T08:00:00',
              } as FeedCard
            }
            strengthData={{ muscles: [], exerciseCount: 4, setCount: 12, totalWeight: 0 }}
          />
        );

        const label = String(screen.getByTestId('activity-card-a2').props.accessibilityLabel);
        expect(label.startsWith('Pull day, ')).toBe(true);
        expect(label).toContain('strength.durationLabel: 1 hour');
        expect(label).toContain('activityDetail.exercises: 4');
        expect(label).toContain('strength.setsLabel: 12');
        expect(label).toContain('activity.heartRate: 131 bpm');
        expect(label).not.toContain('units.bpm');
        expect(label).not.toContain('strength.totalLabel');
      });

      it('leaves the stats row out of the screen reader order', () => {
        mockAthlete = null;
        draw();

        expect(screen.getAllByRole('button', { includeHiddenElements: false })).toHaveLength(1);
      });
    });
  });

  describe('strengthCardBodyHostViews', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 1);
      useVariant('expo-router', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/activity', 3);
      useVariant('@/features/strength/components/StrengthCardBodies', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app/useAthlete', 0);
      configure({ defaultIncludeHiddenElements: true });
    });

    /**
     * Scenario: the feed scrolls past strength cards. Each card's front and back
     * body diagrams were about 120 SVG host views, created and laid out inside the
     * scroll's frames.
     *
     * Expected behaviour: the card still draws both diagrams, and mounts no
     * react-native-svg host view to do it.
     */

    it('draws both diagrams without a react-native-svg host view', async () => {
      const view = await render(
        <StrengthActivityCard
          activity={liftStrengthActivityCard}
          strengthData={{
            muscles: [
              { slug: 'quadriceps', intensity: 2 },
              { slug: 'gluteal', intensity: 1 },
            ],
            exerciseCount: 2,
            setCount: 6,
            totalWeight: 0,
          }}
        />
      );

      expect(screen.getByTestId('activity-card-a1-bodies')).toBeTruthy();
      const svgHosts = view.UNSAFE_root.findAll(
        (node) => typeof node.type === 'string' && node.type.startsWith('RNSVG')
      );
      expect(svgHosts.map((node) => node.type)).toEqual([]);
    });
  });

  describe('strengthCardMetricGlyphs', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('expo-router', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/activity', 4);
      useVariant('@/features/strength/components/StrengthCardBodies', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app/useAthlete', 0);
    });

    /**
     * Scenario: a strength session with a training load of 55, 148 bpm average heart
     * rate, 240 W average power and 320 kcal of energy mounts its feed card.
     * Expected behaviour: each stat wears the glyph its metric carries in the shared
     * metric table, so the card matches the feed's ride cards and the detail tiles.
     */

    /** The glyph drawn in the same stat as a value, read from the icon's own name prop. */

    describe('a strength card stat glyph', () => {
      beforeEach(() => {
        render(
          <StrengthActivityCard
            activity={session}
            strengthData={{ muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 0 }}
          />
        );
      });

      it('draws the training load with the load glyph from the metric table', () => {
        const value = screen.getByText('55', { includeHiddenElements: true });
        expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.load.icon);
      });

      it('draws the heart rate with the heart rate glyph from the metric table', () => {
        const value = screen.getByText(/^148 /, { includeHiddenElements: true });
        expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.heartRate.icon);
      });

      it('draws the power with the power glyph from the metric table', () => {
        const value = screen.getByText(/^240 /, { includeHiddenElements: true });
        expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.power.icon);
      });

      it('draws the energy with the energy glyph from the metric table', () => {
        const value = screen.getByText(/^320 /, { includeHiddenElements: true });
        expect(glyphBeside(value)).toBe(METRIC_PRESENTATION.energy.icon);
      });
    });
  });

  describe('strengthCardStatTiles', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 1);
      useVariant('expo-router', 0);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/features/activity', 1);
      useVariant('@/features/strength/components/StrengthCardBodies', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/app/useMetricSystem', 1);
      useVariant('@/features/activity/components/ActivityCardContextMenu', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app/useAthlete', 1);
    });

    /**
     * Scenario: a strength session on the feed card shows its duration, its exercise and
     * set counts and the weight lifted as value and label pairs.
     *
     * Expected behaviour: each pair is one `StatTile`, so the figure takes the stat role
     * in proportional digits and the label the stats label role.
     */

    beforeAll(async () => {
      Platform.OS = 'android';
      await initialiseI18n('en-GB');
    });

    afterAll(() => {
      Platform.OS = platformOS;
    });

    describe('the strength feed card stats', () => {
      it('draws duration, counts and weight as stat tiles', () => {
        render(
          <StrengthActivityCard
            activity={liftStrengthCardStatTiles}
            strengthData={{ muscles: [], exerciseCount: 4, setCount: 12, totalWeight: 5000 }}
          />
        );

        for (const stat of ['duration', 'volume', 'weight']) {
          const value = screen.getByTestId(`activity-card-lift1-stat-${stat}-value`, hidden);
          const figures = StyleSheet.flatten(value.props.style as never) as {
            fontVariant?: string[];
          };
          expect(figures.fontVariant ?? []).toEqual([]);
        }
        expect(screen.getByText('4 / 12', hidden)).toBeTruthy();
        expect(screen.getByText('Exercises / Sets', hidden)).toBeTruthy();
      });

      it('leaves the weight tile out when nothing was lifted', () => {
        render(
          <StrengthActivityCard
            activity={liftStrengthCardStatTiles}
            strengthData={{ muscles: [], exerciseCount: 0, setCount: 0, totalWeight: 0 }}
          />
        );
        expect(screen.queryByTestId('activity-card-lift1-stat-weight-value', hidden)).toBeNull();
        expect(screen.getByTestId('activity-card-lift1-stat-duration-value', hidden)).toBeTruthy();
      });
    });
  });
});
