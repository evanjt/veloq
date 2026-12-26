/**
 * Scenario: an athlete who never finds the hold on a live tile opens recording
 * settings to choose which field each tile shows.
 *
 * Expected behaviour: each mode lists its tiles in order, a tile opens the same
 * field picker the live screen opens, and the choice is stored exactly as the
 * live screen stores it: the field lands in that tile, a field already shown
 * elsewhere swaps places, and a dismissed picker changes nothing.
 */
import { StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ReactTestInstance } from 'react-test-renderer';
import { act, fireEvent, render, renderHook, waitFor, within } from '@testing-library/react-native';

import RecordingDataFieldsScreen from '@/app/recording-data-fields';
import { Card } from '@/shared/ui';
import { answerSheet } from '../__shared__/answerSheet';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useSensorStore } from '@/features/sensors';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';

const STORAGE_KEY = 'veloq-recording-preferences';
const mockPush = jest.fn();
const mockParams: Record<string, string | undefined> = {};
let mockFontScale: number | undefined;

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const actual = jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions');
  return {
    ...actual,
    __esModule: true,
    default: () => {
      const dimensions = actual.default();
      return mockFontScale === undefined ? dimensions : { ...dimensions, fontScale: mockFontScale };
    },
  };
});

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    back: jest.fn(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: { textSecondary: '#888' } }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: jest.fn(),
  goBack: jest.requireActual('@/shared/app/navigation').goBack,
}));

async function storedFields(mode: string): Promise<string[] | undefined> {
  await act(async () => {});
  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  return stored ? JSON.parse(stored).dataFields?.[mode] : undefined;
}

beforeEach(async () => {
  mockPush.mockClear();
  delete mockParams.request;
  await AsyncStorage.clear();
  // A strap is paired, so the defaults hold heart rate as they did before sensors were asked.
  useSensorStore.setState({
    knownSensors: [{ id: 'strap', name: 'Strap', kinds: ['heartRate'] }],
    suppliedKinds: {},
  });
  useRecordingPreferences.setState({
    recordedActivityTypes: [],
    dataFields: {
      gps: ['speed', 'distance', 'heartrate', 'power'],
      indoor: ['heartrate', 'power', 'cadence', 'timer'],
    },
  });
});

describe('recording settings tile order', () => {
  it('puts the chosen field in that tile and stores it', async () => {
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-tile-gps-2'));
    await answerSheet(mockPush, mockParams, 'cadence');
    await waitFor(() =>
      expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
        'speed',
        'distance',
        'cadence',
        'power',
      ])
    );
    expect(await storedFields('gps')).toEqual(['speed', 'distance', 'cadence', 'power']);
    expect(
      within(view.getByTestId('settings-tile-gps-2')).getByText('recording.fields.cadence')
    ).toBeTruthy();
  });

  it('swaps places with a field already shown in another tile', async () => {
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-tile-gps-2'));
    await answerSheet(mockPush, mockParams, 'speed');
    await waitFor(() =>
      expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
        'heartrate',
        'distance',
        'speed',
        'power',
      ])
    );
    expect(await storedFields('gps')).toEqual(['heartrate', 'distance', 'speed', 'power']);
  });

  it('leaves the other mode alone', async () => {
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-tile-indoor-0'));
    await answerSheet(mockPush, mockParams, 'calories');
    await waitFor(() =>
      expect(useRecordingPreferences.getState().dataFields.indoor).toEqual([
        'calories',
        'power',
        'cadence',
        'timer',
      ])
    );
    expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
      'speed',
      'distance',
      'heartrate',
      'power',
    ]);
  });

  it('changes nothing when the picker is dismissed', async () => {
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-tile-gps-2'));
    await answerSheet(mockPush, mockParams, null);
    await act(async () => {});
    expect(useRecordingPreferences.getState().dataFields.gps).toEqual([
      'speed',
      'distance',
      'heartrate',
      'power',
    ]);
    expect(await storedFields('gps')).toBeUndefined();
  });

  it('lists the tiles of the sport last recorded in a mode when no layout is stored', async () => {
    useRecordingPreferences.setState({
      dataFields: {},
      recordedActivityTypes: ['Run'],
    });
    const view = await render(<RecordingDataFieldsScreen />);
    ['pace', 'distance', 'heartrate', 'movingTime'].forEach((field, index) => {
      const row = view.getByTestId(`settings-tile-gps-${index}`);
      expect(within(row).getByText(`recording.fields.${field}`)).toBeTruthy();
    });
  });

  it("stores an edited tile on a runner's layout, not the ride default", async () => {
    useRecordingPreferences.setState({
      dataFields: {},
      recordedActivityTypes: ['Run'],
    });
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-tile-gps-3'));
    await answerSheet(mockPush, mockParams, 'cadence');
    const runLayout = ['pace', 'distance', 'heartrate', 'cadence'];
    await waitFor(() =>
      expect(useRecordingPreferences.getState().dataFields['gps:run']).toEqual(runLayout)
    );
    expect(await storedFields('gps:run')).toEqual(runLayout);
  });

  it('lists each field once, with no second chip grid', async () => {
    useRecordingPreferences.setState({
      dataFields: { gps: ['pace', 'distance', 'heartrate', 'movingTime'] },
      recordedActivityTypes: ['Run'],
    });
    const view = await render(<RecordingDataFieldsScreen />);
    expect(view.getAllByText('recording.fields.pace')).toHaveLength(1);
    expect(view.queryByTestId('settings-field-gps-pace')).toBeNull();
  });

  it("removes a field from a runner's layout and stores it", async () => {
    useRecordingPreferences.setState({ dataFields: {}, recordedActivityTypes: ['Run'] });
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-tile-remove-gps-1'));
    const layout = ['pace', 'heartrate', 'movingTime'];
    await waitFor(() =>
      expect(useRecordingPreferences.getState().dataFields['gps:run']).toEqual(layout)
    );
    expect(await storedFields('gps:run')).toEqual(layout);
  });

  it('offers no removal on the last field of a mode', async () => {
    useRecordingPreferences.setState({ dataFields: { gps: ['speed'] } });
    const view = await render(<RecordingDataFieldsScreen />);
    expect(view.queryByTestId('settings-tile-remove-gps-0')).toBeNull();
  });

  it('offers the picker only fields not already shown', async () => {
    useRecordingPreferences.setState({ dataFields: {}, recordedActivityTypes: ['Run'] });
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-add-gps'));
    mockParams.request = mockPush.mock.calls.at(-1)[0].params.request;
    const sheet = await renderHook(() => useSheetRequest<'sheets/field-picker'>());
    expect(sheet.result.current.input?.excludedFields).toEqual([
      'pace',
      'distance',
      'heartrate',
      'movingTime',
    ]);
    await sheet.unmount();
  });

  it("adds a picked field to a runner's layout and stores it", async () => {
    useRecordingPreferences.setState({ dataFields: {}, recordedActivityTypes: ['Run'] });
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-add-gps'));
    await answerSheet(mockPush, mockParams, 'cadence');
    const layout = ['pace', 'distance', 'heartrate', 'movingTime', 'cadence'];
    await waitFor(() =>
      expect(useRecordingPreferences.getState().dataFields['gps:run']).toEqual(layout)
    );
    expect(await storedFields('gps:run')).toEqual(layout);
  });

  it('adds nothing when the picker is dismissed', async () => {
    const view = await render(<RecordingDataFieldsScreen />);
    void fireEvent.press(view.getByTestId('settings-add-gps'));
    await answerSheet(mockPush, mockParams, null);
    await act(async () => {});
    expect(useRecordingPreferences.getState().dataFields.gps).toHaveLength(4);
    expect(await storedFields('gps')).toBeUndefined();
  });

  it('names the sport on the count line when one is recorded', async () => {
    useRecordingPreferences.setState({ dataFields: {}, recordedActivityTypes: ['Run'] });
    const view = await render(<RecordingDataFieldsScreen />);
    expect(view.getByTestId('settings-field-count-gps')).toHaveTextContent(
      'recording.fieldsSelectedFor'
    );
    expect(view.getByTestId('settings-field-count-indoor')).toHaveTextContent(
      'recording.fieldsSelected'
    );
    expect(view.getByTestId('settings-field-count-indoor')).not.toHaveTextContent(
      'recording.fieldsSelectedFor'
    );
  });

  it('at the cap hides Add and says why adding stops', async () => {
    useRecordingPreferences.setState({
      dataFields: { gps: ['speed', 'distance', 'heartrate', 'power', 'cadence', 'timer'] },
    });
    const view = await render(<RecordingDataFieldsScreen />);
    expect(view.queryByTestId('settings-add-gps')).toBeNull();
    expect(view.getByTestId('settings-cap-gps')).toBeTruthy();
    expect(view.getByTestId('settings-add-indoor')).toBeTruthy();
    expect(view.queryByTestId('settings-cap-indoor')).toBeNull();
  });

  /**
   * Scenario: an athlete fills a mode to its six-tile cap. The cap note is a line of copy about
   * the cap, not a tile, so it must not count toward the card's height.
   *
   * Expected behaviour: the note is drawn under the mode's card, outside it. The card holds the
   * heading and the tile grid only.
   */
  it('at the cap draws the note under the mode card, not inside it', async () => {
    useRecordingPreferences.setState({
      dataFields: { gps: ['speed', 'distance', 'heartrate', 'power', 'cadence', 'timer'] },
    });
    const view = await render(<RecordingDataFieldsScreen />);
    const gpsCard = view
      .UNSAFE_getAllByType(Card)
      .find((card) => within(card).queryByTestId('data-fields-grid-gps'));

    expect(gpsCard).toBeDefined();
    expect(within(gpsCard!).getByTestId('data-fields-header-gps')).toBeTruthy();
    expect(within(gpsCard!).queryByTestId('settings-cap-gps')).toBeNull();
    expect(view.getByTestId('settings-cap-gps')).toBeTruthy();
  });
});

describe('recording settings mode heading at large text', () => {
  function direction(node: ReactTestInstance): string {
    return StyleSheet.flatten(node.props.style)?.flexDirection ?? 'column';
  }

  afterEach(() => {
    mockFontScale = undefined;
  });

  /**
   * Scenario: at Android font scale 2 the mode heading and its field count sat in one row,
   * so the heading ran straight into the count with no gap and no wrap.
   *
   * Expected behaviour: at large text the count sits on its own line under the heading. At the
   * default size the heading and the count share a row.
   */
  it('stacks the count under the heading at large text', async () => {
    mockFontScale = 2;
    const view = await render(<RecordingDataFieldsScreen />);
    const header = view.getByTestId('data-fields-header-indoor');

    expect(within(header).getByText('recording.fieldModeIndoor')).toBeTruthy();
    expect(within(header).getByTestId('settings-field-count-indoor')).toBeTruthy();
    expect(direction(header)).toBe('column');
  });

  it('keeps the heading and the count on one row at the default size', async () => {
    mockFontScale = 1;
    const view = await render(<RecordingDataFieldsScreen />);
    const header = view.getByTestId('data-fields-header-indoor');

    expect(within(header).getByText('recording.fieldModeIndoor')).toBeTruthy();
    expect(within(header).getByTestId('settings-field-count-indoor')).toBeTruthy();
    expect(direction(header)).toBe('row');
  });
});
