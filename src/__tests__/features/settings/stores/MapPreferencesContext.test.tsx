import React from 'react';
import {
  act,
  fireEvent,
  render,
  waitFor,
  type RenderAPI,
  renderHook,
} from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { MapOverridesSection } from '@/features/settings/components/MapOverridesSection';
import { MapOverrideChoices } from '@/features/settings/components/MapOverrideChoices';
import { ExploreMapStyleChoices } from '@/features/settings/components/ExploreMapStyleChoices';
import { SPORT_FAMILY_MEMBERS } from '@/shared/activity/sportCategories';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import {
  MapPreferencesProvider,
  useMapPreferences,
  MapPreferencesProvider as MapPreferencesProviderSmartSatelliteSetting,
  useMapPreferences as useMapPreferencesSmartSatelliteSetting,
  MapPreferencesProvider as MapPreferencesProviderDemoMapStyle,
  useMapPreferences as useMapPreferencesDemoMapStyle,
  MapPreferencesProvider as MapPreferencesProviderMapPreferenceActions,
  useMapPreferenceActions,
  useMapPreferences as useMapPreferencesMapPreferenceActions,
  MapPreferencesProvider as MapPreferencesProviderMapPreferencesWrite,
  useMapPreferences as useMapPreferencesMapPreferencesWrite,
} from '@/features/settings/stores/MapPreferencesContext';
import { MapsSection } from '@/features/settings/components/MapsSection';
import { anyChoiceIsSmart } from '@/features/settings/lib/mapOverrides';
import { SUPPORTED_LOCALES } from '@/i18n';
import { getSetting, setSetting } from '@/shared/storage';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, values?: { mode?: string; style?: string }) =>
          key === 'settings.terrain3DMode'
            ? `Relief: ${values?.mode}`
            : key === 'settings.mapOverrideSummary'
              ? `${values?.style}|${values?.mode}`
              : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, values?: unknown) =>
          typeof values === 'object' && values !== null && 'fallback' in values
            ? `[${key}|${String((values as { fallback: unknown }).fallback)}]`
            : `[${key}]`,
      }),
    }),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async (key: string) => mockStore.get(key) ?? null),
      setSetting: jest.fn(async (key: string, value: string) => {
        mockStore.set(key, value);
      }),
      removeSetting: jest.fn(async (key: string) => {
        mockStore.delete(key);
      }),
    }),
    () => ({
      getSetting: jest.fn(async (key: string) => mockStore.get(key) ?? null),
      setSetting: (key: string, value: string) => mockSetSetting(key, value),
      removeSetting: jest.fn(async (key: string) => {
        mockStore.delete(key);
      }),
    }),
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => undefined),
      removeSetting: jest.fn(async () => undefined),
    }),
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => {}),
      removeSetting: jest.fn(async () => {}),
    }),
    () => ({
      getSetting: jest.fn(),
      setSetting: jest.fn(async () => {}),
      removeSetting: jest.fn(async () => {}),
    }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/features/settings/components/MapStylePreviewPicker', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/MapStylePreviewPicker',
    [
      () => jest.requireActual('@/features/settings/components/MapStylePreviewPicker'),
      () => ({
        MapStylePreviewPicker: () => null,
      }),
    ],
    1
  )
);

const mockStore = new Map<string, string>();

const mockNavigate = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (path: unknown) => mockNavigate(path),
}));

const mockClearTerrainPreviews = jest.fn(async () => {});
jest.mock('@/features/maps', () => ({
  ...jest.requireActual('@/features/maps'),
  clearTerrainPreviews: () => mockClearTerrainPreviews(),
}));

const PREFS_KEY = 'veloq-map-preferences';

function seed(prefs: Record<string, unknown>) {
  mockStore.set(
    PREFS_KEY,
    JSON.stringify({
      defaultStyle: 'dark',
      activityTypeStyles: {},
      terrain3DMode: 'smart',
      terrain3DModeByType: {},
      ...prefs,
    })
  );
}

function saved() {
  return JSON.parse(mockStore.get(PREFS_KEY)!);
}

function ExploreStyleProbe() {
  const { getGlobalMapStyle, setDefaultStyle } = useMapPreferences();
  return (
    <>
      <Text testID="explore-style">{getGlobalMapStyle()}</Text>
      <Pressable testID="default-to-satellite" onPress={() => setDefaultStyle('satellite')} />
    </>
  );
}

function Gate() {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? (
    <>
      <MapOverridesSection />
      <ExploreStyleProbe />
    </>
  ) : null;
}

const screen = () => (
  <PaperProvider>
    <MapPreferencesProvider>
      <Gate />
    </MapPreferencesProvider>
  </PaperProvider>
);

const mockSetSetting = jest.fn(async (key: string, value: string) => {
  mockStore.set(key, value);
});

function seedMapOverridesMixedRows(prefs: Record<string, unknown>) {
  mockStore.set(
    PREFS_KEY,
    JSON.stringify({
      defaultStyle: 'light',
      activityTypeStyles: {},
      terrain3DMode: 'smart',
      terrain3DModeByType: {},
      ...prefs,
    })
  );
}

function GateMapOverridesMixedRows() {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? <MapOverridesSection /> : null;
}

const screenMapOverridesMixedRows = () => (
  <PaperProvider>
    <MapPreferencesProvider>
      <GateMapOverridesMixedRows />
    </MapPreferencesProvider>
  </PaperProvider>
);

function GateMapOverrideChoices({ family }: { family: string }) {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? <MapOverrideChoices family={family} /> : null;
}

const screenMapOverrideChoices = (family: string) => (
  <PaperProvider>
    <MapPreferencesProvider>
      <GateMapOverrideChoices family={family} />
    </MapPreferencesProvider>
  </PaperProvider>
);

function GateExploreMapStyleChoices() {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? (
    <>
      <ExploreMapStyleChoices />
      <ExploreStyleProbe />
    </>
  ) : null;
}

const screenExploreMapStyleChoices = () => (
  <PaperProvider>
    <MapPreferencesProvider>
      <GateExploreMapStyleChoices />
    </MapPreferencesProvider>
  </PaperProvider>
);

async function pressTestId(view: RenderAPI, testID: string) {
  await act(async () => {
    await fireEvent.press(view.getByTestId(testID));
  });
}

const STRENGTH_SATELLITE = {
  Workout: 'satellite',
  WeightTraining: 'satellite',
  Yoga: 'satellite',
  Other: 'satellite',
};

function GateSmartSatelliteSetting({ children }: { children: React.ReactNode }) {
  const { isLoaded } = useMapPreferencesSmartSatelliteSetting();
  return isLoaded ? <>{children}</> : null;
}

function store(prefs: Record<string, unknown>) {
  (getSetting as jest.Mock).mockImplementation(async (key: string) =>
    key === 'veloq-map-preferences' ? JSON.stringify(prefs) : null
  );
}

function surface() {
  return render(
    <MapPreferencesProviderSmartSatelliteSetting>
      <GateSmartSatelliteSetting>
        <MapsSection />
      </GateSmartSatelliteSetting>
    </MapPreferencesProviderSmartSatelliteSetting>
  );
}

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <MapPreferencesProviderDemoMapStyle>{children}</MapPreferencesProviderDemoMapStyle>
);

async function styleFor(id: string, type: 'Ride' | 'Run' = 'Ride') {
  const { result } = await renderHook(() => useMapPreferencesDemoMapStyle(), { wrapper });
  await waitFor(() => expect(result.current.isLoaded).toBe(true));
  return result.current.getStyleForActivity(type, id);
}

// Read through the selected variant of the storage stand-in on every use.
const mockGet = new Proxy(function () {} as unknown as jest.Mock, {
  get: (_target, member) => (getSetting as unknown as Record<PropertyKey, unknown>)[member],
});

// Read through the selected variant of the storage stand-in on every use.
const mockSet = new Proxy(function () {} as unknown as jest.Mock, {
  get: (_target, member) => (setSetting as unknown as Record<PropertyKey, unknown>)[member],
});

async function mountProvider() {
  const onProbe = jest.fn();
  function Probe() {
    onProbe({
      actions: useMapPreferenceActions(),
      loaded: useMapPreferencesMapPreferencesWrite().isLoaded,
    });
    return null;
  }
  await render(
    <MapPreferencesProviderMapPreferencesWrite>
      <Probe />
    </MapPreferencesProviderMapPreferencesWrite>
  );
  await waitFor(() => expect(onProbe.mock.lastCall?.[0].loaded).toBe(true));
  return () => onProbe.mock.lastCall![0].actions;
}

afterAll(settleVariants);

describe('MapPreferencesContext', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/storage', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 0);
  });

  describe('mapOverridesExploreDefault', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/shared/storage', 0);
    });

    /**
     * Scenario: the map's own style button saved satellite as the Explore Map style,
     * and the athlete wants the map to follow their default style again.
     *
     * Expected behaviour: the Explore Map control offers Default beside every
     * style, Default clears the saved choice so the map follows the default style,
     * and the screen does not repeat its own title as a section label.
     */

    beforeEach(() => {
      mockStore.clear();
      mockNavigate.mockClear();
    });

    describe('the Explore Map style override', () => {
      vaultIt(
        'names the style on its row, Default when the map has none, and draws no dropdown',
        async () => {
          seed({});
          const view = render(screen());
          await waitFor(() => expect(view.getByTestId('map-override-row-explore')).toBeTruthy());

          expect(view.getByTestId('map-override-value-explore')).toHaveTextContent(
            'settings.default'
          );
          expect(view.queryByTestId('map-style-pill-explore')).toBeNull();
          expect(view.getByTestId('explore-style')).toHaveTextContent('dark');
        }
      );

      it('opens the Explore map style sheet from the row, which shows the saved style', async () => {
        seed({ globalMapStyle: 'satellite' });
        const view = render(screen());
        await waitFor(() => expect(view.getByTestId('map-override-row-explore')).toBeTruthy());
        expect(view.getByTestId('map-override-value-explore')).toHaveTextContent(
          'settings.satellite'
        );
        expect(view.getByTestId('explore-style')).toHaveTextContent('satellite');

        await pressTestId(view, 'map-override-row-explore');

        expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/sheets/explore-map-style' });
      });

      it('chooses Default on the sheet over satellite, which clears the override and follows the default style', async () => {
        seed({ globalMapStyle: 'satellite' });
        const view = await render(screenExploreMapStyleChoices());
        await waitFor(() => expect(view.getByTestId('explore-map-style-default')).toBeTruthy());
        expect(view.getByTestId('explore-style')).toHaveTextContent('satellite');

        await pressTestId(view, 'explore-map-style-default');

        expect(saved()).not.toHaveProperty('globalMapStyle');
        expect(view.getByTestId('explore-style')).toHaveTextContent('dark');

        await act(async () => {
          await fireEvent.press(view.getByTestId('default-to-satellite'));
        });
        expect(view.getByTestId('explore-style')).toHaveTextContent('satellite');
      });

      it('sets an override again when a style is chosen on the sheet over Default', async () => {
        seed({});
        const view = await render(screenExploreMapStyleChoices());
        await waitFor(() => expect(view.getByTestId('explore-map-style-light')).toBeTruthy());

        await pressTestId(view, 'explore-map-style-light');

        expect(saved().globalMapStyle).toBe('light');
        expect(view.getByTestId('explore-style')).toHaveTextContent('light');
      });

      vaultIt('keeps the override the map writes after a reload', async () => {
        seed({ globalMapStyle: 'light' });
        const view = render(screen());
        await waitFor(() => expect(view.getByTestId('map-override-row-explore')).toBeTruthy());

        expect(view.getByTestId('map-override-value-explore')).toHaveTextContent('settings.light');
        expect(view.getByTestId('explore-style')).toHaveTextContent('light');
      });
    });
  });

  describe('mapOverridesMixedRows', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@/shared/storage', 1);
    });

    /**
     * Scenario: per-type map choices saved before families grouped the rows put Walk
     * and Hike in one row with different terrain modes, and Strength's members on
     * different styles.
     *
     * Expected behaviour: the row says Mixed for each column that disagrees, opening
     * the screen writes nothing, and only an explicit tap or choice applies one
     * value to every member.
     */

    /** Opens a style control and chooses one of its options by label. */

    beforeEach(() => {
      mockStore.clear();
      mockSetSetting.mockClear();
    });

    describe('map style rows over split saved values', () => {
      it('writes nothing on mount, rerender or remount and keeps Hike on always', async () => {
        seedMapOverridesMixedRows({ terrain3DModeByType: { Walk: 'off', Hike: 'always' } });
        const before = mockStore.get(PREFS_KEY);

        const first = await render(screenMapOverridesMixedRows());
        await waitFor(() => expect(first.getByTestId('map-override-row-Foot')).toBeTruthy());
        await first.rerender(screenMapOverridesMixedRows());
        await first.unmount();
        const second = await render(screenMapOverridesMixedRows());
        await waitFor(() => expect(second.getByTestId('map-override-row-Foot')).toBeTruthy());
        await act(async () => {});

        expect(mockSetSetting).not.toHaveBeenCalled();
        expect(mockStore.get(PREFS_KEY)).toBe(before);
        expect(saved().terrain3DModeByType.Hike).toBe('always');
      });

      it('names Mixed on the row and applies one choice per group from the sheet', async () => {
        seedMapOverridesMixedRows({
          activityTypeStyles: STRENGTH_SATELLITE,
          terrain3DModeByType: { Walk: 'off', Hike: 'always' },
        });
        const rows = await render(screenMapOverridesMixedRows());
        await waitFor(() => expect(rows.getByTestId('map-override-row-Foot')).toBeTruthy());
        expect(rows.getByTestId('map-override-row-Foot')).toHaveTextContent(
          /settings.sameAsExploreMap\|settings.mixed/
        );
        expect(rows.getByTestId('map-override-row-Strength')).toHaveTextContent(
          /settings.mixed\|settings.terrain3DSmart/
        );
        rows.unmount();

        const foot = await render(screenMapOverrideChoices('Foot'));
        await waitFor(() => expect(foot.getByTestId('map-override-terrain-smart')).toBeTruthy());
        await pressTestId(foot, 'map-override-terrain-smart');
        const afterTerrain = saved();
        expect(afterTerrain.terrain3DModeByType).toEqual({});
        expect(afterTerrain.activityTypeStyles).toEqual(STRENGTH_SATELLITE);
        foot.unmount();

        const strength = await render(screenMapOverrideChoices('Strength'));
        await waitFor(() => expect(strength.getByTestId('map-override-style-light')).toBeTruthy());
        await pressTestId(strength, 'map-override-style-light');
        const afterStyle = saved();
        const strengthStyles = Object.keys(STRENGTH_SATELLITE).filter((tp) => tp !== 'Other');
        const styles = new Set(strengthStyles.map((tp) => afterStyle.activityTypeStyles[tp]));
        expect([...styles]).toEqual(['light']);
        expect(afterStyle.terrain3DModeByType).toEqual(afterTerrain.terrain3DModeByType);
        expect(afterStyle.activityTypeStyles.Other).toBe('satellite');
      });
    });
  });
});

describe('mapOverrideSportRows', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: each sport's style and 3D choice used to be two dropdowns in its row.
   *
   * Expected behaviour: a sport is one row that names its settings, pressing it opens one
   * choose sheet, and a choice there writes the whole group and clears terrain previews.
   */

  beforeEach(() => {
    mockStore.clear();
    mockNavigate.mockClear();
    mockClearTerrainPreviews.mockClear();
  });

  it('opens the sport row on its own choose sheet', async () => {
    seed({});
    const view = await render(screenMapOverridesMixedRows());
    await waitFor(() => expect(view.getByTestId('map-override-row-Ride')).toBeTruthy());
    expect(view.getByTestId('map-override-row-Ride')).toHaveTextContent(
      /settings.sameAsExploreMap\|settings.terrain3DSmart/
    );

    await pressTestId(view, 'map-override-row-Ride');

    expect(mockNavigate).toHaveBeenCalledWith({
      pathname: '/sheets/map-override',
      params: { family: 'Ride' },
    });
  });

  it('writes 3D Always to every cycling type and clears terrain previews', async () => {
    seed({});
    const view = await render(screenMapOverrideChoices('Ride'));
    await waitFor(() => expect(view.getByTestId('map-override-terrain-always')).toBeTruthy());

    await pressTestId(view, 'map-override-terrain-always');

    const byType = saved().terrain3DModeByType;
    for (const type of SPORT_FAMILY_MEMBERS.Ride) expect(byType[type]).toBe('always');
    expect(mockClearTerrainPreviews).toHaveBeenCalled();
  });

  it('clears the sport style when Same as explore map is chosen', async () => {
    seed({ activityTypeStyles: { Ride: 'dark' } });
    const view = await render(screenMapOverrideChoices('Ride'));
    await waitFor(() => expect(view.getByTestId('map-override-style-default')).toBeTruthy());

    await pressTestId(view, 'map-override-style-default');

    expect(saved().activityTypeStyles.Ride).toBeUndefined();
    expect(view.getByText('settings.sameAsExploreMap')).toBeTruthy();
    expect(mockClearTerrainPreviews).toHaveBeenCalled();
  });
});

vaultDescribe('smartSatelliteSetting', () => {
  beforeAll(() => {
    useVariant('react-i18next', 2);
    useVariant('@/shared/storage', 2);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 1);
  });

  /**
   * Scenario: an athlete wants the smart satellite style, and the basemap it
   * falls back to, from the Maps settings.
   *
   * Expected behaviour: the fallback row and the hint appear only while some
   * choice is smart, the hint names the basemap that stands in, and every locale
   * carries the words.
   */

  describe('the smart satellite setting', () => {
    it('shows no fallback row while no choice is smart', async () => {
      store({ defaultStyle: 'light' });
      const tree = surface();
      expect(await tree.findByTestId('terrain-3d-mode')).toBeTruthy();
      expect(tree.queryByTestId('smart-fallback')).toBeNull();
      expect(tree.queryByText(/smartSatelliteHint/)).toBeNull();
    });

    it('shows the row and a hint naming the chosen fallback while the default is smart', async () => {
      store({ defaultStyle: 'smart', smartFallback: 'dark' });
      const tree = surface();
      expect(await tree.findByTestId('smart-fallback')).toBeTruthy();
      expect(tree.getByText('[settings.smartSatelliteHint|[settings.dark]]')).toBeTruthy();
    });

    it('follows a changed fallback in the hint', async () => {
      store({ defaultStyle: 'smart', smartFallback: 'dark' });
      const tree = surface();
      fireEvent.press(await tree.findByTestId('smart-fallback-light'));
      await waitFor(() =>
        expect(tree.getByText('[settings.smartSatelliteHint|[settings.light]]')).toBeTruthy()
      );
    });

    it.each([
      ['a sport', { activityTypeStyles: { Ride: 'smart' } }],
      ['the Explore Map', { globalMapStyle: 'smart' }],
    ])('shows the row when only %s is smart', async (_name, extra) => {
      store({ defaultStyle: 'light', ...extra });
      const tree = surface();
      expect(await tree.findByTestId('smart-fallback')).toBeTruthy();
    });
  });

  describe('anyChoiceIsSmart', () => {
    const base = { defaultStyle: 'light', activityTypeStyles: {} } as const;

    it('is false when nothing is smart', () => {
      expect(anyChoiceIsSmart({ ...base, activityTypeStyles: { Ride: 'dark' } })).toBe(false);
    });

    it('is true for the default, a sport and the Explore Map', () => {
      expect(anyChoiceIsSmart({ ...base, defaultStyle: 'smart' })).toBe(true);
      expect(anyChoiceIsSmart({ ...base, activityTypeStyles: { Run: 'smart' } })).toBe(true);
      expect(anyChoiceIsSmart({ ...base, globalMapStyle: 'smart' })).toBe(true);
    });
  });

  describe('the smart satellite strings', () => {
    it.each(SUPPORTED_LOCALES.map((l) => [l]))('exist in %s', (locale) => {
      const settings = (resolvedLocale(locale) as unknown as Record<string, Record<string, string>>)
        .settings;
      expect(settings.smartSatellite).toBeTruthy();
      expect(settings.smartFallback).toBeTruthy();
      expect(settings.smartFallbackTheme).toBeTruthy();
      expect(settings.smartSatelliteHint).toContain('{{fallback}}');
    });
  });
});

vaultDescribe('demoMapStyle', () => {
  beforeAll(() => {
    useVariant('react-i18next', 3);
    useVariant('@/shared/storage', 3);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 0);
  });

  /**
   * Scenario: demo activities on Swiss routes open on satellite imagery, and the
   * choice is made from the activity's route rather than from a place field on
   * the activity.
   *
   * Expected behaviour: in demo mode an activity on a Swiss route returns
   * satellite, one elsewhere returns the type's default, and outside demo mode
   * every activity returns the default.
   */

  afterEach(() => {
    useAuthStore.setState({ isDemoMode: false });
  });

  describe('demo map style default', () => {
    it('is satellite for a demo activity on a Swiss route', async () => {
      useAuthStore.setState({ isDemoMode: true });
      expect(await styleFor('demo-test-0')).toBe('satellite');
    });

    it('is the type default for a demo activity on a route elsewhere', async () => {
      useAuthStore.setState({ isDemoMode: true });
      expect(await styleFor('demo-test-1', 'Run')).toBe('light');
    });

    it('is the type default for an id that is not a demo activity', async () => {
      useAuthStore.setState({ isDemoMode: true });
      expect(await styleFor('i12345')).toBe('light');
    });

    it('is the type default outside demo mode', async () => {
      useAuthStore.setState({ isDemoMode: false });
      expect(await styleFor('demo-test-0')).toBe('light');
    });
  });
});

vaultDescribe('mapPreferenceActions', () => {
  beforeAll(() => {
    useVariant('react-i18next', 3);
    useVariant('@/shared/storage', 3);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 0);
  });

  /**
   * Scenario: a component that only writes map preferences sits under the provider
   * while an activity override changes.
   *
   * Expected behaviour: the writer does not render again, and a reader of
   * `getStyleForActivity` sees the new style.
   */

  describe('map preference actions', () => {
    it('does not re-render a setter-only consumer when a preference changes', async () => {
      const onWriter = jest.fn();
      const onReader = jest.fn();

      function Writer() {
        onWriter(useMapPreferenceActions());
        return null;
      }
      function Reader() {
        const prefs = useMapPreferencesMapPreferenceActions();
        onReader({ loaded: prefs.isLoaded, style: prefs.getStyleForActivity('Ride', 'a1') });
        return null;
      }

      await render(
        <MapPreferencesProviderMapPreferenceActions>
          <Writer />
          <Reader />
        </MapPreferencesProviderMapPreferenceActions>
      );
      await waitFor(() => expect(onReader.mock.lastCall?.[0].loaded).toBe(true));
      const rendersBefore = onWriter.mock.calls.length;
      const actionsBefore = onWriter.mock.lastCall![0];
      const setterBefore = actionsBefore.setActivityOverride;
      expect(onReader.mock.lastCall![0].style).toBe('light');

      await act(async () => {
        await actionsBefore.setActivityOverride('a1', { style: 'satellite' });
      });

      await waitFor(() => expect(onReader.mock.lastCall![0].style).toBe('satellite'));
      expect(onWriter.mock.calls.length).toBe(rendersBefore);
      expect(onWriter.mock.lastCall![0].setActivityOverride).toBe(setterBefore);
    });
  });
});

describe('mapPreferencesWrite', () => {
  beforeAll(() => {
    useVariant('react-i18next', 3);
    useVariant('@/shared/storage', 4);
    useVariant('react-native-iap', 0);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 0);
  });

  /**
   * Scenario: the stored map preferences and activity overrides cannot be read
   * at launch, and the athlete changes a map setting before a read succeeds.
   *
   * Expected behaviour: nothing is written over the stored values until a read
   * has succeeded, and the next write retries the read.
   */

  beforeEach(() => {
    mockGet.mockReset();
    mockSet.mockClear();
  });

  describe('a write after a failed read', () => {
    it('writes neither overrides nor preferences until a read succeeds', async () => {
      mockGet.mockRejectedValue(new Error('storage unreadable'));
      const actions = await mountProvider();

      await act(async () => {
        await actions().setActivityOverride('a1', { style: 'dark' });
        await actions().setDefaultStyle('satellite');
      });

      expect(mockSet).not.toHaveBeenCalled();
    });

    it('retries the read on a write, then saves on top of what is stored', async () => {
      mockGet.mockRejectedValue(new Error('storage unreadable'));
      const actions = await mountProvider();
      await act(async () => {
        await actions().setActivityOverride('a1', { style: 'dark' });
      });
      expect(mockSet).not.toHaveBeenCalled();

      mockGet.mockImplementation(async (key: string) =>
        key === 'veloq-map-activity-overrides' ? JSON.stringify({ a2: { style: 'light' } }) : null
      );
      await act(async () => {
        await actions().setActivityOverride('a3', { style: 'satellite' });
      });
      expect(mockSet).not.toHaveBeenCalled();

      await act(async () => {
        await actions().setActivityOverride('a4', { style: 'dark' });
      });

      await waitFor(() => expect(mockSet).toHaveBeenCalled());
      const [, written] = mockSet.mock.calls.at(-1)!;
      expect(Object.keys(JSON.parse(written)).sort()).toEqual(['a2', 'a4']);
    });
  });
});
