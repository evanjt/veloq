/**
 * Scenario: a bulk export carries the athlete's door at full precision, and the
 * engine can already trim it. The trim is off until a home is set, and no
 * screen sets one, so the protection exists and never fires.
 *
 * Expected behaviour: a row that turns trimming on, offers the home the engine
 * guessed for confirmation, and writes all three settings. Until a home is
 * confirmed the switch cannot be turned on, because a radius with no home
 * trims nothing and would read as protection that is not there.
 */

import { render, fireEvent, waitFor, act } from '@testing-library/react-native';

import {
  ExportPrivacyRow,
  HomePrivacyRow,
  endpointSharePercent,
} from '@/features/settings/components/ExportPrivacyRow';
import { getEngine } from '@/shared/native/engine';
import type { HomeRadiusMapProps } from '@/features/maps';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
// The map is the maps feature's, tested there. Here the row is asked what it
// told the map to draw and what it did when the pin moved.
const mapProps: HomeRadiusMapProps[] = [];
jest.mock('@/features/maps', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    HomeRadiusMap: (props: HomeRadiusMapProps) => {
      mapProps.push(props);
      return <View testID={props.testID} />;
    },
  };
});
const mockUnits = { metric: true };
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => mockUnits.metric,
}));
// The interpolated values are the point of the count line, so the stub keeps
// them and drops only the fallback string.
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, vars?: unknown) => {
      if (typeof vars !== 'object' || vars === null) return key;
      const { defaultValue: _drop, ...rest } = vars as Record<string, unknown>;
      return Object.keys(rest).length === 0 ? key : `${key}:${JSON.stringify(rest)}`;
    },
  }),
}));

jest.mock('@/shared/app/sheetRequest', () => ({ useSheetOpener: () => jest.fn() }));

const mockOpenExplainer = jest.fn();
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));

/** The text the info button holds, which is where the row's description lives. */
async function describedRadius(tree: Awaited<ReturnType<typeof render>>): Promise<string> {
  await fireEvent.press(tree.getByTestId('export-privacy-info'));
  return String(mockOpenExplainer.mock.calls.at(-1)?.[0].body);
}

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const HOME = {
  latitude: 46.2333,
  longitude: 7.36,
  activityCount: 402,
  endpointShare: 0.24,
};

/** The count the engine reports rises with the radius, as a real library does. */
const previewFor = (radius: number) => ({
  withTrack: 402,
  touched: radius === 0 ? 0 : Math.round(radius / 10),
  dropped: radius >= 500 ? 3 : 0,
  zoneLat: 46.2337,
  zoneLng: 7.3604,
  zoneRadiusM: radius * 1.4,
});

function engineWith(over: Record<string, unknown> = {}) {
  const settings = new Map<string, string>();
  const engine = {
    exportPrivacyPreview: jest.fn((_lat: number, _lng: number, radius: number) =>
      previewFor(radius)
    ),
    getSetting: jest.fn((key: string) => settings.get(key)),
    setSetting: jest.fn((key: string, value: string) => settings.set(key, value)),
    setSettings: jest.fn((pairs: { key: string; value: string }[]) =>
      pairs.forEach((pair) => engine.setSetting(pair.key, pair.value))
    ),
    getBackupScreenData: jest.fn(),
    // The engine's answer, as `PrivacyTrim::for_activity` gives it from the same rows.
    getExportTrimState: jest.fn(() => {
      const radius = settings.get('__export_privacy_radius_m');
      const home = Boolean(settings.get('__export_home_lat') && settings.get('__export_home_lng'));
      const chosen = settings.has('__export_home_chosen');
      if (radius == null) return { trims: true, aroundHome: false, radiusM: 250, answered: false };
      const radiusM = Number(radius);
      if (!(radiusM > 0) || !(home || chosen)) {
        return { trims: false, aroundHome: false, radiusM: 0, answered: true };
      }
      return { trims: true, aroundHome: home, radiusM, answered: true };
    }),
    getExportHomeSuggestion: jest.fn(() => (settings.get('__export_home_lat') ? null : HOME)),
    subscribe: jest.fn(() => () => undefined),
    ...over,
  };
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  return { engine, settings };
}

afterEach(() => {
  jest.clearAllMocks();
  mapProps.length = 0;
  mockUnits.metric = true;
});

const lastMap = () => mapProps[mapProps.length - 1];

describe('the export privacy row', () => {
  it('reads the home from its own settings, never the whole backup screen', async () => {
    const { engine } = engineWith();
    await render(<ExportPrivacyRow />);
    expect(engine.getBackupScreenData).not.toHaveBeenCalled();
    expect(engine.getExportHomeSuggestion).toHaveBeenCalledTimes(1);
  });

  it('works out no suggestion once a home is stored', async () => {
    const { engine, settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    await render(<ExportPrivacyRow />);
    expect(engine.getExportHomeSuggestion).not.toHaveBeenCalled();
  });

  it('shows the default cut as on before any answer, and turning it off writes a zero', async () => {
    const { settings } = engineWith();
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-switch')).toBeTruthy());
    expect(tree.getByTestId('export-privacy-switch').props.accessibilityState).toMatchObject({
      checked: true,
    });

    await fireEvent.press(tree.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
  });

  it('writes all three settings once the home is confirmed', async () => {
    const { settings } = engineWith();
    settings.set('__export_privacy_radius_m', '0');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-confirm')).toBeTruthy());

    await fireEvent.press(tree.getByTestId('export-privacy-confirm'));
    await fireEvent.press(tree.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('100'));
    expect(Number(settings.get('__export_home_lat'))).toBeCloseTo(HOME.latitude, 4);
    expect(Number(settings.get('__export_home_lng'))).toBeCloseTo(HOME.longitude, 4);
  });

  it('turns the trim off by writing a zero radius, which is the engine off switch', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-switch')).toBeTruthy());

    await fireEvent.press(tree.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
    // The home stays, so turning it back on does not ask again.
    expect(settings.get('__export_home_lat')).toBe(String(HOME.latitude));
  });

  it('names how many rides the radius reaches, not just the metres', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');

    const tree = await render(<ExportPrivacyRow />);

    const count = await waitFor(() => tree.getByTestId('export-privacy-count'));
    expect(count.props.children).toContain('10');
    expect(count.props.children).toContain('402');
  });

  it('changes the count when the radius changes', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-radius-500')).toBeTruthy());

    await fireEvent.press(tree.getByTestId('export-privacy-radius-500'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('500'));
    expect(tree.getByTestId('export-privacy-count').props.children).toContain('50');
  });

  it('offers, counts and describes the radius in feet for an imperial athlete', async () => {
    mockUnits.metric = false;
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-radius-500')).toBeTruthy());

    expect(tree.getByTestId('export-privacy-radius-100-label')).toHaveTextContent('328 ft');
    expect(tree.getByTestId('export-privacy-radius-250-label')).toHaveTextContent('820 ft');
    expect(tree.getByTestId('export-privacy-radius-500-label')).toHaveTextContent('1,640 ft');
    expect(tree.getByTestId('export-privacy-count').props.children).toContain('"radius":"328 ft"');
    expect(await describedRadius(tree)).toContain('"radius":"328 ft"');
    // What is stored stays in metres: the unit is how it reads, not what it is.
    await fireEvent.press(tree.getByTestId('export-privacy-radius-250'));
    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('250'));
  });

  it('describes the radius a switch back on applies after a pick and a switch off', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-radius-500')).toBeTruthy());
    await fireEvent.press(tree.getByTestId('export-privacy-radius-500'));

    await fireEvent.press(tree.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
    expect(await describedRadius(tree)).toContain('"radius":"500 m"');
    await fireEvent.press(tree.getByTestId('export-privacy-switch'));
    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('500'));
  });

  it('keeps a 500 m radius through a switch off and back on', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '500');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-switch')).toBeTruthy());

    await fireEvent.press(tree.getByTestId('export-privacy-switch'));
    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
    await fireEvent.press(tree.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('500'));
  });

  it('keeps the last radius after the sheet is closed and opened again', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '500');
    const first = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(first.getByTestId('export-privacy-switch')).toBeTruthy());
    await fireEvent.press(first.getByTestId('export-privacy-switch'));
    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
    first.unmount();

    const second = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(second.getByTestId('export-privacy-switch')).toBeTruthy());
    await fireEvent.press(second.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('500'));
  });

  describe('after choosing to leave the start and end out with no home', () => {
    const chosenWithNoHome = () => {
      const stub = engineWith();
      stub.settings.set('__export_privacy_radius_m', '250');
      stub.settings.set('__export_home_chosen', '1');
      return stub;
    };

    it('reads the trim on the nav row rather than Not set', async () => {
      chosenWithNoHome();
      const tree = await render(<HomePrivacyRow />);
      expect(await tree.findByText(/settings\.exportPrivacyEndsLeftOut/)).toBeTruthy();
      expect(tree.queryByText('settings.exportPrivacyNotSet')).toBeNull();
    });

    it('leaves the switch on and free to turn the trim off', async () => {
      const { settings } = chosenWithNoHome();
      const tree = await render(<ExportPrivacyRow />);
      await waitFor(() => expect(tree.getByTestId('export-privacy-switch')).toBeTruthy());
      expect(tree.getByTestId('export-privacy-switch').props.accessibilityState).toMatchObject({
        checked: true,
        disabled: false,
      });

      await fireEvent.press(tree.getByTestId('export-privacy-switch'));

      await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
    });
  });

  describe('on a phone that was never asked, which the engine cuts at 250 m around each end', () => {
    it('reads the trim on the nav row rather than Not set', async () => {
      engineWith();
      const tree = await render(<HomePrivacyRow />);
      expect(await tree.findByText(/settings\.exportPrivacyEndsLeftOut.*250 m/)).toBeTruthy();
      expect(tree.queryByText('settings.exportPrivacyNotSet')).toBeNull();
    });

    it('shows the switch on and turns it on from off with no home, as a chosen radius', async () => {
      const { settings } = engineWith();
      settings.set('__export_privacy_radius_m', '0');
      settings.set('__export_privacy_last_radius_m', '250');
      const tree = await render(<ExportPrivacyRow />);
      await waitFor(() => expect(tree.getByTestId('export-privacy-switch')).toBeTruthy());

      await fireEvent.press(tree.getByTestId('export-privacy-switch'));

      await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('250'));
      expect(settings.get('__export_home_chosen')).toBe('1');
    });

    it('shows the switch on in the sheet, since the engine is cutting', async () => {
      engineWith();
      const tree = await render(<ExportPrivacyRow />);
      await waitFor(() => expect(tree.getByTestId('export-privacy-switch')).toBeTruthy());
      expect(tree.getByTestId('export-privacy-switch').props.accessibilityState).toMatchObject({
        checked: true,
      });
    });
  });

  it('does not say nothing is trimmed when a home is set and no radius was ever chosen', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-count')).toBeTruthy());

    expect(JSON.stringify(tree.getByTestId('export-privacy-count').props.children)).not.toContain(
      'exportPrivacyNothingTrimmed'
    );
  });

  it('reads a home placed with no radius answered as the default cut, not as nothing trimmed', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    const row = await render(<HomePrivacyRow />);
    expect(await row.findByText(/250/)).toBeTruthy();
    expect(row.queryByText('settings.exportPrivacyNotSet')).toBeNull();
  });

  it('reads a library never asked as the start and end cut at the default', async () => {
    engineWith();
    const row = await render(<HomePrivacyRow />);
    expect(await row.findByText(/settings\.exportPrivacyEndsLeftOut/)).toBeTruthy();
  });

  it('never rounds a non-zero share down to zero', () => {
    expect(endpointSharePercent(0.004)).toBe(1);
    expect(endpointSharePercent(0)).toBe(0);
    expect(endpointSharePercent(1)).toBe(100);
    expect(endpointSharePercent(0.245)).toBe(25);
  });

  it('writes both settings when the pin is moved, and draws it there', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-map')).toBeTruthy());

    await act(() => lastMap().onMove([7.3612, 46.2341]));

    await waitFor(() => expect(Number(settings.get('__export_home_lng'))).toBeCloseTo(7.3612, 4));
    expect(Number(settings.get('__export_home_lat'))).toBeCloseTo(46.2341, 4);
    expect(lastMap().home).toEqual([7.3612, 46.2341]);
    // The radius is untouched: moving the home is not turning the trim off.
    expect(settings.get('__export_privacy_radius_m')).toBe('100');
  });

  it('draws the zone the engine cuts, and the zone the switch would apply while off', async () => {
    const { settings } = engineWith();
    settings.set('__export_home_lat', String(HOME.latitude));
    settings.set('__export_home_lng', String(HOME.longitude));
    settings.set('__export_privacy_radius_m', '100');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-map')).toBeTruthy());

    expect(lastMap().zone).toEqual({ centre: [7.3604, 46.2337], radiusM: 140 });

    await fireEvent.press(tree.getByTestId('export-privacy-switch'));
    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('0'));
    expect(lastMap().zone?.radiusM).toBeGreaterThan(0);
  });

  it('takes a moved pin as the confirmed home, so the switch can then turn on', async () => {
    const { settings } = engineWith();
    settings.set('__export_privacy_radius_m', '0');
    const tree = await render(<ExportPrivacyRow />);
    await waitFor(() => expect(tree.getByTestId('export-privacy-map')).toBeTruthy());

    await act(() => lastMap().onMove([7.3612, 46.2341]));
    await fireEvent.press(tree.getByTestId('export-privacy-switch'));

    await waitFor(() => expect(settings.get('__export_privacy_radius_m')).toBe('100'));
    expect(Number(settings.get('__export_home_lat'))).toBeCloseTo(46.2341, 4);
    expect(tree.queryByTestId('export-privacy-confirm')).toBeNull();
  });
});
