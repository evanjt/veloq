import React from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import { render, act } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SyncProgressBanner } from '@/features/maps/components/timeline/SyncProgressBanner';
import { ControlBar } from '@/features/recording/components/ControlBar';
import { UnlockTrack } from '@/features/recording/components/UnlockTrack';
import { MapControlStack } from '@/features/maps/components/regional/MapControlStack';
import { colors, darkColors, recording, mapPalette, themePalette } from '@/theme';
import { contrastRatio } from '@/__tests__/__shared__/contrast';
import { useSyncPillYielded } from '@/shared/ui/syncPillYield';
import { getEngine } from '@/shared/native/engine';
import { initialiseI18n } from '@/i18n';
import { SyncState, FfiTrackStep, type SyncStatus, type FfiTrackStage } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SyncDateRangeStore', [
    () => ({
      useSyncDateRange: (selector: (state: unknown) => unknown) =>
        selector({
          extendedFetch: { running: true },
        }),
    }),
    () => ({
      useSyncDateRange: (selector: (state: unknown) => unknown) => selector(mockState.current),
    }),
  ])
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSyncStatus', [
    () => ({
      useTrackStage: () => ({
        step: require('@/__tests__/__shared__/veloqrsStub').FfiTrackStep.Downloading,
        completed: 4,
        total: 10,
        percent: 40,
      }),
    }),
    () => jest.requireActual('@/shared/native/useSyncStatus'),
  ])
);

jest.mock('@/shared/app/extendedFetch', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/extendedFetch', [
    () => ({ isExtendedFetchRunning: () => false }),
    () => ({
      isExtendedFetchRunning: (fetch: { running: boolean }) => fetch.running,
    }),
  ])
);

jest.mock('@/shared/native/useLibraryCoverage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useLibraryCoverage', [
    () => ({
      useLibraryCoverage: () => ({
        upstream: 100,
        fetched: 40,
        tracksUpstream: 80,
        tracksStored: 20,
      }),
    }),
    () => ({
      useLibraryCoverage: () => null,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
  ])
);

jest.mock('react-native-reanimated', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-reanimated', [
    () => jest.requireActual('react-native-reanimated'),
    () => {
      const { View } = jest.requireActual('react-native');
      return {
        ...jest.requireActual('react-native-reanimated'),
        __esModule: true,
        default: { View },
        useSharedValue: (initial: number) => {
          const ref = jest.requireActual('react').useRef({ value: initial });
          return ref.current;
        },
        useAnimatedStyle: (build: () => unknown) => build(),
        withTiming: (toValue: number) => toValue,
        withRepeat: (animation: unknown) => animation,
        cancelAnimation: jest.fn(),
      };
    },
    () => {
      const { View } = jest.requireActual('react-native');
      return {
        ...jest.requireActual('react-native-reanimated'),
        __esModule: true,
        default: { View },
        // Stable across renders, like the real one: a fresh object every render
        // would change the effect's dependency and hide the defect.
        useSharedValue: (initial: number) => {
          const ref = jest.requireActual('react').useRef({ value: initial });
          return ref.current;
        },
        useAnimatedStyle: (build: () => unknown) => build(),
        // Called through, not passed: the banner is imported before this file's
        // own bindings are initialised, so the factory must not capture the spy.
        withTiming: (...args: unknown[]) => mockWithTiming(...(args as [number])),
        withRepeat: (animation: unknown) => animation,
        cancelAnimation: jest.fn(),
      };
    },
  ])
);

let mockIsDark = false;

const flat = (style: unknown) =>
  (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;

function inksWithin(root: ReactTestInstance): string[] {
  const texts = root.findAllByType(Text).map((n) => flat(n.props.style).color as string);
  const glyphs = root.findAllByType(MaterialCommunityIcons).map((n) => n.props.color as string);
  return [...texts, ...glyphs].filter(Boolean);
}

const mockState: { current: Record<string, unknown> } = { current: {} };

function engineReporting(tracks: FfiTrackStage | undefined) {
  const snapshot = {
    state: SyncState.Idle,
    inFlight: 0,
    completed: 3,
    total: 3,
    stepItemsDone: 0,
    stepItemsTotal: 0,
    tracks,
  } as unknown as SyncStatus;
  (getEngine as jest.Mock).mockReturnValue({
    getSyncStatus: () => snapshot,
    subscribe: () => () => undefined,
  });
}

function renderBanner() {
  return render(<SyncProgressBanner />);
}

function bannerLine(): string {
  const children = renderBanner().getByTestId('sync-progress-message').props.children;
  return ([] as unknown[]).concat(children).join('');
}

function YieldProbe() {
  return <Text testID="pill-yield">{String(useSyncPillYielded())}</Text>;
}

const mockWithTiming = jest.fn((toValue: number) => toValue);

afterAll(settleVariants);

describe('filledAccentInk', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/extendedFetch', 0);
    useVariant('@/shared/native/useLibraryCoverage', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-reanimated', 0);
  });

  /**
   * Scenario: the sync banner and the unlock handle draw content on a filled
   * ground, and a map column control that is on fills the control on blue. An
   * ink chosen for another ground falls under the 4.5:1 text and the 3:1 icons
   * owe. The recording control bar's main button takes the record red for Start
   * and Resume and the action blue for Pause, Review and the manual Save, and its
   * Lap and Finish stay neutral side controls.
   *
   * Expected behaviour: every text and glyph on such a fill reaches 4.5:1
   * against it, drawn at full opacity.
   */

  afterEach(() => {
    mockIsDark = false;
  });

  /** Every colour drawn inside `root`, text and glyph alike. */

  describe('the sync progress banner', () => {
    it('draws every line and its icon in an ink the teal can carry', async () => {
      const { getByTestId } = await render(<SyncProgressBanner />);
      const banner = getByTestId('sync-progress-banner');
      const fill = flat(banner.props.style).backgroundColor as string;
      const inks = inksWithin(banner);

      expect(fill).toBe(colors.actionPrimary);
      // The headline, the count, two library lines and the icon.
      expect(inks.length).toBeGreaterThanOrEqual(4);
      for (const ink of inks) {
        expect(ink).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(contrastRatio(ink, fill)).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  describe('the recording control bar', () => {
    const bar = {
      mode: 'gps' as never,
      onLap: jest.fn(),
      onPause: jest.fn(),
      onResume: jest.fn(),
      onStart: jest.fn(),
      onStop: jest.fn(),
      onReview: jest.fn(),
    };

    const primaries = [
      ['idle', 'gps', 'control-start', 'record'],
      ['paused', 'gps', 'control-resume', 'record'],
      ['recording', 'gps', 'control-pause', 'action'],
      ['stopped', 'gps', 'control-review', 'action'],
      ['idle', 'manual', 'control-save', 'action'],
    ] as const;
    const themes = [false, true] as const;
    // A status fill with a label, never a button.
    const neverFills = [colors.successFill, darkColors.successFill].map((c) => c.toUpperCase());

    describe.each(themes)('with dark %s', (isDark) => {
      beforeEach(() => {
        mockIsDark = isDark;
      });

      it.each(primaries)(
        'fills the %s %s main button with its role and a glyph it carries',
        async (status, mode, testID, role) => {
          const { getByTestId } = await render(
            <ControlBar {...bar} mode={mode as never} status={status} />
          );
          const button = getByTestId(testID);
          const fill = flat(button.props.style).backgroundColor as string;
          const [glyph] = button.findAllByType(MaterialCommunityIcons);
          const expected =
            role === 'record'
              ? isDark
                ? recording.dark
                : recording.light
              : themePalette(isDark).actionPrimary;

          expect(fill).toBe(expected);
          expect(neverFills).not.toContain(fill.toUpperCase());
          expect(contrastRatio(glyph.props.color, fill)).toBeGreaterThanOrEqual(4.5);
        }
      );

      it.each(['recording', 'paused'] as const)(
        'draws Finish and Lap as neutral side controls on the raised ground with an edge (%s)',
        async (status) => {
          const { getByTestId, queryByTestId, getByText } = await render(
            <ControlBar {...bar} status={status} />
          );
          const palette = themePalette(isDark);
          const sides = ['control-stop', ...(status === 'recording' ? ['control-lap'] : [])];
          if (status === 'paused') expect(queryByTestId('control-lap')).toBeNull();

          for (const testID of sides) {
            const button = getByTestId(testID);
            const style = flat(button.props.style);
            const [glyph] = button.findAllByType(MaterialCommunityIcons);

            expect(style.backgroundColor).toBe(palette.surfaceRaised);
            expect(style.borderColor).toBe(palette.controlBoundary);
            expect(style.borderWidth).toBeGreaterThan(0);
            // The ink is the icon button's own, the secondary icon ink on an unfilled ground.
            expect(glyph.props.color).toBe((isDark ? darkColors : colors).iconSecondary);
            expect(contrastRatio(glyph.props.color, palette.surfaceRaised)).toBeGreaterThanOrEqual(
              4.5
            );
          }
          expect(getByTestId('control-stop').props.accessibilityLabel).toBe(
            'recording.controls.finish'
          );
          expect(getByText('recording.controls.finish')).toBeTruthy();
        }
      );
    });
  });

  describe('the slide to unlock handle', () => {
    it('draws its lock glyph in an ink the teal can carry', async () => {
      const { getByTestId } = await render(<UnlockTrack onUnlock={() => {}} />);
      const handle = getByTestId('unlock-track-handle');
      const fill = flat(handle.props.style).backgroundColor as string;
      const [glyph] = handle.findAllByType(MaterialCommunityIcons);

      expect(contrastRatio(glyph.props.color, fill)).toBeGreaterThanOrEqual(4.5);
    });
  });

  describe('the map control column', () => {
    it.each([false, true])(
      'draws an on control on the control on blue under an ink it carries (dark %s)',
      async (isDark) => {
        mockIsDark = isDark;
        const { getByTestId } = await render(
          <MapControlStack
            top={100}
            linePalette={mapPalette(isDark ? 'dark' : 'light')}
            isDark={isDark}
            is3DMode
            can3D
            styleIcon="weather-night"
            onToggleStyle={jest.fn()}
            compassShown={false}
            showActivities
            showHeatmap={false}
            showSections
            showRoutes={false}
            userLocationActive
            locationLoading={false}
            sectionCount={3}
            routeCount={2}
            activityCount={10}
            bearingAnim={new Animated.Value(0)}
            onToggle3D={jest.fn()}
            onResetOrientation={jest.fn()}
            onGetLocation={jest.fn()}
            onToggleActivities={jest.fn()}
            onToggleHeatmap={jest.fn()}
            onToggleSections={jest.fn()}
            onToggleRoutes={jest.fn()}
            onFitAll={jest.fn()}
          />
        );
        for (const testID of ['map-location']) {
          const button = getByTestId(testID);
          const fill = flat(button.props.style).backgroundColor as string;
          const [glyph] = button.findAllByType(MaterialCommunityIcons);

          expect(fill).toBe(themePalette(isDark).controlOn);
          expect(button.props.accessibilityState).toMatchObject({ selected: true });
          expect(contrastRatio(glyph.props.color, fill)).toBeGreaterThanOrEqual(4.5);
        }
      }
    );
  });
});

describe('syncProgressBannerLine', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/SyncDateRangeStore', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('@/shared/app/extendedFetch', 1);
    useVariant('@/shared/native/useLibraryCoverage', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('react-native-reanimated', 1);
  });

  /**
   * Scenario: the map's sync banner shows the older-activities fetch, then the
   * track work the engine reports on its sync status, in real en-GB copy. The
   * engine runs that work on its own clock: a GPS pass it kept owed starts after
   * the sync itself has settled, with nothing on the TypeScript side following
   * it.
   *
   * Expected behaviour: the banner shows whatever track stage the sync status
   * carries, whatever the sync's own state, and prints the line the formatter
   * gives it and adds nothing. It used to append its own ellipsis and figure, so
   * a string that already ended in one read "Loading older activities......" and
   * a stage with a figure of its own carried two.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  /** The engine as the status hook reads it: one snapshot, a sync that has settled. */

  beforeEach(() => {
    mockState.current = { extendedFetch: { running: false } };
    engineReporting(undefined);
  });

  it('prints one ellipsis while older activities load', () => {
    mockState.current = { extendedFetch: { running: true } };

    const line = bannerLine();

    expect(line).not.toContain('......');
    expect(line).not.toContain('...');
    expect(line.split('…').length - 1).toBe(1);
  });

  it('shows a GPS pass the engine is running after the sync itself has settled', () => {
    engineReporting({
      step: FfiTrackStep.Downloading,
      completed: 3,
      total: 12,
      percent: 25,
    });

    const screen = renderBanner();

    expect(screen.getByTestId('sync-progress-message').props.children).toBe(
      'Downloading tracks… 25%'
    );
    expect(screen.getByText('3/12')).toBeTruthy();
  });

  it('steps the sync pill aside while the track work shows in the banner', () => {
    engineReporting({
      step: FfiTrackStep.Downloading,
      completed: 3,
      total: 12,
      percent: 25,
    });

    const screen = render(
      <>
        <SyncProgressBanner />
        <YieldProbe />
      </>
    );

    expect(screen.getByTestId('pill-yield').props.children).toBe('true');
  });

  it('leaves the sync pill in front when the banner is not visible', () => {
    engineReporting({
      step: FfiTrackStep.Downloading,
      completed: 3,
      total: 12,
      percent: 25,
    });

    const screen = render(
      <>
        <SyncProgressBanner visible={false} />
        <YieldProbe />
      </>
    );

    expect(screen.getByTestId('pill-yield').props.children).toBe('false');
  });

  it('names detection with its own percent and no count', () => {
    engineReporting({
      step: FfiTrackStep.Analysing,
      completed: 40,
      total: 90,
      percent: 62,
    });

    const screen = renderBanner();

    expect(screen.getByTestId('sync-progress-message').props.children).toBe(
      'Analysing routes… 62%'
    );
    expect(screen.queryByText('40/90')).toBeNull();
  });

  it('prints one figure during the heatmap pass', () => {
    engineReporting({
      step: FfiTrackStep.DrawingHeatmap,
      completed: 40,
      total: 100,
      percent: 40,
    });

    const line = bannerLine();

    expect(line.split('%').length - 1).toBe(1);
    expect(line).toBe('Finalising heatmap… 40%');
  });

  it('shows nothing when the engine reports no track work and no window is loading', () => {
    expect(renderBanner().queryByTestId('sync-progress-banner')).toBeNull();
  });
});

describe('syncProgressBannerWrites', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/extendedFetch', 0);
    useVariant('@/shared/native/useLibraryCoverage', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-reanimated', 2);
  });

  /**
   * Scenario: the map timeline re-renders while the sync banner is on screen,
   * which the timeline does on every store tick.
   *
   * Expected behaviour: the banner drives its shared values from an effect. A
   * `withTiming` written in the render body restarts both animations on every
   * render, including the renders React throws away, so the height eases from
   * wherever it had got to and the bar never settles.
   */

  // Reanimated exports its surface as non-configurable getters, so it cannot be
  // spied on or spread over. The banner uses six of them and a stand-in for each
  // is cheaper than reaching inside the real module.

  // The library figure is its own suite. Here it reports nothing, which is what
  // an engine that has never synced answers anyway.

  describe('the sync progress banner', () => {
    beforeEach(() => mockWithTiming.mockClear());

    it('does not restart its animations when the tree re-renders unchanged', async () => {
      const { rerender } = await render(<SyncProgressBanner />);
      const afterMount = mockWithTiming.mock.calls.length;

      await rerender(<SyncProgressBanner />);
      await rerender(<SyncProgressBanner />);

      expect(mockWithTiming.mock.calls.length).toBe(afterMount);
    });

    it('still animates once on mount', async () => {
      await render(<SyncProgressBanner />);

      expect(mockWithTiming.mock.calls.length).toBeGreaterThan(0);
    });
  });

  describe('the sync progress banner height', () => {
    it('animates to the measured content height so the lines and the track are not clipped', async () => {
      const { getByTestId, getByTestId: byId } = await render(<SyncProgressBanner />);
      const content = byId('sync-progress-banner-content');

      await act(() => {
        content.props.onLayout({ nativeEvent: { layout: { height: 75, width: 320, x: 0, y: 0 } } });
      });

      const style = StyleSheet.flatten(getByTestId('sync-progress-banner').props.style);
      expect(style.height).toBe(75);
    });

    it('follows the content when it grows after the first measure', async () => {
      const { getByTestId } = await render(<SyncProgressBanner />);
      const content = getByTestId('sync-progress-banner-content');

      await act(() => {
        content.props.onLayout({ nativeEvent: { layout: { height: 59, width: 320, x: 0, y: 0 } } });
      });
      await act(() => {
        content.props.onLayout({ nativeEvent: { layout: { height: 75, width: 320, x: 0, y: 0 } } });
      });

      expect(StyleSheet.flatten(getByTestId('sync-progress-banner').props.style).height).toBe(75);
    });
  });
});
