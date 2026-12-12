/**
 * Scenario: the activity's header menu offers a link to the activity on intervals.icu, for a ride
 * intervals.icu has named and for one it has not (a demo ride, or a recording no upload has
 * answered).
 *
 * Expected behaviour: the link is offered only with the id the engine's detail read hands over,
 * and it opens that id's page, never the row key.
 */

import { renderHook, waitFor } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useOpenOnIntervals } from '@/features/activity/hooks/useOpenOnIntervals';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('expo-web-browser', () => ({
  ...jest.requireActual('expo-web-browser'),
  openBrowserAsync: jest.fn(() => Promise.resolve({ type: 'opened' })),
}));

const openBrowser = WebBrowser.openBrowserAsync as jest.MockedFunction<
  typeof WebBrowser.openBrowserAsync
>;

beforeEach(() => {
  openBrowser.mockClear();
  useAuthStore.setState({ authMethod: 'oauth' });
});

describe('useOpenOnIntervals', () => {
  it('offers no link when intervals.icu has not named the activity', async () => {
    const { result } = await renderHook(() => useOpenOnIntervals(null));
    expect(result.current).toBeUndefined();
  });

  vaultIt('offers no link before the detail read has answered', async () => {
    const { result } = await renderHook(() => useOpenOnIntervals(undefined));
    expect(result.current).toBeUndefined();
  });

  it('offers no link on a Garmin source even for an id', async () => {
    useAuthStore.setState({ authMethod: 'garmin' });
    const { result } = await renderHook(() => useOpenOnIntervals('i900'));
    expect(result.current).toBeUndefined();
  });

  it('opens the page of the id the detail read names, not the row key', async () => {
    const { result } = await renderHook(() => useOpenOnIntervals('i900'));
    result.current?.();
    await waitFor(() => expect(openBrowser).toHaveBeenCalledTimes(1));
    expect(openBrowser).toHaveBeenCalledWith('https://intervals.icu/activities/i900');
  });
});
