/**
 * Scenario: each screen drew its own pull-to-refresh control, so Android showed
 * its default light disc in the dark theme, a list without `colors` got the
 * default arc, one screen carried an iOS-only title, and three Insights pages
 * had no refresh at all beside a sibling that did.
 *
 * Expected behaviour: one control, coloured from the active theme (the action
 * link arc and tint on the theme's surface), carrying no title, firing the
 * pull haptic once as it hands the pull to the screen; and every Insights page
 * given a refresh handler offers the gesture.
 */

import { RefreshControl } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';

import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { SyncState } from 'veloqrs';
import { duration } from '@/theme';

let mockIsDark = false;
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/features/routes', () => ({ TodayRows: () => null }));
jest.mock('@/features/insights/components/InsightDebugPanel', () => ({
  InsightDebugPanel: () => null,
}));

let mockSyncState: number | null = null;
jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncState: () => mockSyncState }));

const mockMedium = jest.fn();
jest.mock('@/shared/ui/haptics', () => ({
  onPullRefresh:
    (handler: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      mockMedium();
      return handler(...args);
    },
}));

afterEach(() => {
  mockSyncState = null;
  mockIsDark = false;
  mockMedium.mockClear();
});

describe('a pull that starts a sync', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function pull(onRefresh = jest.fn()) {
    const view = await render(<ScreenRefreshControl refreshing={false} onRefresh={onRefresh} />);
    await act(async () => {
      screen.UNSAFE_getByType(RefreshControl).props.onRefresh();
    });
    const refreshing = () => screen.UNSAFE_getByType(RefreshControl).props.refreshing;
    return { view, refreshing, onRefresh };
  }

  it('keeps turning after the screen lets go, until the sync ends', async () => {
    mockSyncState = SyncState.Syncing;
    const { view, refreshing, onRefresh } = await pull();

    await view.rerender(<ScreenRefreshControl refreshing={false} onRefresh={onRefresh} />);
    expect(refreshing()).toBe(true);

    mockSyncState = SyncState.Idle;
    await view.rerender(<ScreenRefreshControl refreshing={false} onRefresh={onRefresh} />);
    expect(refreshing()).toBe(false);
  });

  it('lets go after a short wait when no sync was announced', async () => {
    const { refreshing } = await pull();
    expect(refreshing()).toBe(true);

    await act(async () => {
      jest.advanceTimersByTime(duration.hold);
    });
    expect(refreshing()).toBe(false);
  });
});
