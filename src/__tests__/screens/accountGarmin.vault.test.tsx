/**
 * Scenario: the Garmin connector sat in a Data sources row apart from the
 * athlete's account.
 *
 * Expected behaviour: while Garmin's experimental switch is on, the account
 * screen holds a Garmin row under the intervals.icu sign-in that opens the
 * connector, and a demo account finds the demo banner switch there.
 */

import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { FfiProviderState, FfiSourceKind, settings, type FfiProvider } from 'veloqrs';
import { spacing } from '@/theme';
import { accountScreen, provider } from '../__shared__/accountScreen';

import AccountScreen from '@/app/account';
import { providerOf, useAccountScreen } from '@/features/settings/hooks/useAccountScreen';
import { restoreGarminKey } from '@/features/settings/lib/garmin/garminConnector';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';

const mockNavigateTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (...a: unknown[]) => mockNavigateTo(...a),
}));

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock('@/features/auth', () => ({
  ...jest.requireActual('@/features/auth'),
  useOAuthLogin: () => ({ handleOAuthLogin: jest.fn(), isLoading: false }),
}));
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: null }) }));
jest.mock('@/features/settings/components/ProfileAccountSection', () => ({
  ProfileAccountSection: () => null,
}));

describe('the account screen', () => {
  beforeEach(() => {
    mockNavigateTo.mockClear();
    useAuthStore.setState({ isDemoMode: false, authMethod: 'oauth' });
    jest
      .mocked(settings.getAccountScreenData)
      .mockImplementation((offers) =>
        accountScreen(offers, [
          provider(FfiSourceKind.Garmin, { state: FfiProviderState.KeyNeeded.new() }),
        ])
      );
    useDebugStore.setState({
      experimentalFeatures: { garminUpdate: true },
    });
  });

  it('opens the Garmin connector from its Garmin row, showing that a key is needed', async () => {
    const screen = await render(<AccountScreen />);
    const row = screen.getByTestId('source-row-garmin');
    expect(screen.getByText(/^garmin\.keyNeeded/)).toBeTruthy();
    fireEvent.press(row);
    expect(mockNavigateTo).toHaveBeenCalledWith('/garmin-connector');
  });

  /**
   * Scenario: Garmin was reached from its own row and from the Sources screen, and a
   * files library added a third row for connecting it.
   *
   * Expected behaviour: the account screen lists each provider kind on exactly one row.
   */
  it.each([
    [
      'intervals.icu and Garmin',
      'oauth' as const,
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      ['source-row-intervals', 'source-row-garmin'],
    ],
    [
      'imported files with Garmin offered',
      'files' as const,
      [FfiSourceKind.Files],
      ['source-row-files'],
    ],
  ])('shows one row per provider for %s', async (_library, authMethod, held, rows) => {
    useAuthStore.setState({ authMethod });
    jest.mocked(settings.getAccountScreenData).mockImplementation((offers) =>
      accountScreen(
        offers,
        held.map((kind) => provider(kind))
      )
    );
    const screen = await render(<AccountScreen />);

    for (const kind of ['intervals', 'garmin', 'files']) {
      const own = rows.filter((id) => id.endsWith(`-${kind}`));
      const drawn = screen.queryAllByTestId(
        new RegExp(`^(source-(row|add)|settings-(nav|connect))-${kind}$`)
      );
      expect(drawn.map((node) => node.props.testID)).toEqual(own);
    }
    expect(screen.queryByTestId('settings-nav-sources')).toBeNull();

    expect(screen.getAllByTestId('sources-add')).toHaveLength(1);
    if (authMethod === 'files') return;
    fireEvent.press(screen.getByTestId('source-row-garmin'));
    expect(mockNavigateTo).toHaveBeenCalledWith('/garmin-connector');
  });

  it('shows the demo banner switch in demo mode only', async () => {
    const signedIn = await render(<AccountScreen />);
    expect(signedIn.queryByTestId('hide-demo-banner-switch')).toBeNull();
    signedIn.unmount();

    useAuthStore.setState({ isDemoMode: true });
    const demo = await render(<AccountScreen />);
    expect(demo.getByTestId('hide-demo-banner-switch')).toBeTruthy();
  });

  /**
   * Scenario: the account card sat flush under the header, because the account screen set no top
   * gap of its own.
   *
   * Expected behaviour: the first card sits 16 dp under the header, the gap every settings screen
   * shares.
   */
  vaultIt('starts its first card 16 dp under the header', async () => {
    const screen = await render(<AccountScreen />);

    const [scroll] = screen.UNSAFE_getAllByType(ScrollView);
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingTop).toBe(spacing.md);
  });
});

/**
 * Scenario: the Settings hub, the account page and Sources each show the library's providers.
 *
 * Expected behaviour: the read is asked with the kinds this session can connect, and is taken
 * again when the kept Garmin key reaches the engine after launch and while a Garmin pull runs.
 */
describe('the providers the account screen reads', () => {
  let held: FfiProvider[];
  const read = jest.mocked(settings.getAccountScreenData);

  beforeEach(() => {
    held = [];
    read.mockReset();
    read.mockImplementation((offers) => accountScreen(offers, held));
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false, athleteId: 'i4242' });
    useDebugStore.setState({ experimentalFeatures: {} });
  });

  const garminState = (result: { current: ReturnType<typeof useAccountScreen> }) =>
    providerOf(result.current.data, FfiSourceKind.Garmin)?.state.tag;

  it('offers intervals.icu, Garmin, files and the health store of this platform to a library', () => {
    const { result } = renderHook(() => useAccountScreen());
    expect(result.current.data?.addable.map((a) => a.kind)).toEqual([
      FfiSourceKind.Intervals,
      FfiSourceKind.Garmin,
      FfiSourceKind.Files,
      FfiSourceKind.AppleHealth,
    ]);
  });

  it('offers no Garmin in a demo until its switch is on', () => {
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
    const { result } = renderHook(() => useAccountScreen());
    const offersGarmin = () =>
      result.current.data?.addable.some((a) => a.kind === FfiSourceKind.Garmin);
    expect(offersGarmin()).toBe(false);

    act(() => useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } }));
    expect(offersGarmin()).toBe(true);
  });

  it('reads again once the launch has given the engine the kept Garmin key', async () => {
    held = [provider(FfiSourceKind.Garmin, { state: FfiProviderState.KeyNeeded.new() })];
    const { result } = renderHook(() => useAccountScreen());
    expect(garminState(result)).toBe('KeyNeeded');

    held = [provider(FfiSourceKind.Garmin)];
    await act(() =>
      restoreGarminKey({
        io: {
          read: async () => 'kept-key',
          write: async () => undefined,
          remove: async () => undefined,
        },
        engine: { holdGarminKey: jest.fn() } as never,
        setEnabled: () => undefined,
      })
    );
    expect(garminState(result)).toBe('Connected');
  });

  it('follows a Garmin pull until it ends, then stops reading', () => {
    jest.useFakeTimers();
    try {
      held = [provider(FfiSourceKind.Garmin, { state: FfiProviderState.Reading.new() })];
      const { result } = renderHook(() => useAccountScreen());
      expect(garminState(result)).toBe('Reading');

      held = [provider(FfiSourceKind.Garmin)];
      act(() => jest.advanceTimersByTime(5000));
      expect(garminState(result)).toBe('Connected');

      const reads = read.mock.calls.length;
      act(() => jest.advanceTimersByTime(30_000));
      expect(read.mock.calls.length).toBe(reads);
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers undefined, not an empty library, while the engine cannot read', () => {
    read.mockImplementation(() => {
      throw new Error('the engine is not open');
    });
    const { result } = renderHook(() => useAccountScreen());
    expect(result.current.data).toBeUndefined();
  });
});
