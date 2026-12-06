/**
 * Scenario: a fetch run ends with three tracks still missing.
 *
 * Expected behaviour: the athlete sees a line saying so, and closing it takes
 * it down. Nothing else on screen reports this: the tracks are fetched outside
 * the sync service, so sync health stays clean and both other banners stay
 * silent.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';

import { initialiseI18n } from '@/i18n';
import { TrackFetchPill } from '@/shared/ui/TrackFetchPill';
import { useTrackFetchNotice } from '@/features/routes/lib/trackFetchNotice';
import { elevation, FfiHoldCause } from 'veloqrs';

const retryDownloadsNow = elevation.retryDownloadsNow as jest.Mock;

// The notice reads the engine on mount; a closed engine leaves the held list as the test set it.
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 20, bottom: 0, left: 0, right: 0 }),
}));

describe('the missing-tracks notice', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    useTrackFetchNotice.setState({
      failedIds: [],
      failedNames: [],
      failedCount: 0,
      dismissed: false,
    });
  });

  vaultIt('says nothing while every track landed', async () => {
    const { queryByTestId } = await render(<TrackFetchPill />);

    expect(queryByTestId('track-fetch-pill')).toBeNull();
  });

  it('names how many routes did not download', async () => {
    useTrackFetchNotice.setState({ failedCount: 3, dismissed: false });

    const { getByTestId, getByText } = await render(<TrackFetchPill />);

    expect(getByTestId('track-fetch-pill')).toBeTruthy();
    expect(getByText("3 routes didn't come down")).toBeTruthy();
  });

  it('says what happened and what to do, with no talk of the map or sections', async () => {
    useTrackFetchNotice.setState({ failedCount: 3, dismissed: false });

    const { getByTestId } = await render(<TrackFetchPill />);
    const text = JSON.stringify(getByTestId('track-fetch-pill').props.accessibilityLabel ?? '');

    expect(text).toMatch(/tried several times/);
    expect(text).toMatch(/Retry/);
    expect(text).not.toMatch(/map|section|refresh/i);
  });

  vaultIt('counts one route in the singular', async () => {
    useTrackFetchNotice.setState({ failedCount: 1, dismissed: false });

    const { getByText } = await render(<TrackFetchPill />);

    expect(getByText("1 route didn't come down")).toBeTruthy();
  });

  vaultIt('comes down when the athlete closes it', async () => {
    useTrackFetchNotice.setState({ failedCount: 2, dismissed: false });

    const { getByTestId, queryByTestId } = await render(<TrackFetchPill />);
    await fireEvent.press(getByTestId('track-fetch-pill-dismiss'));

    expect(queryByTestId('track-fetch-pill')).toBeNull();
  });

  it('opens the activity on a long press when exactly one route failed', async () => {
    useTrackFetchNotice.setState({ failedIds: ['i42'], failedCount: 1, dismissed: false });

    const { getByTestId } = await render(<TrackFetchPill />);
    await fireEvent(getByTestId('track-fetch-pill-body'), 'longPress');

    expect(router.push).toHaveBeenCalledWith('/activity/i42');
  });

  vaultIt('offers no activity to open when several routes failed', async () => {
    useTrackFetchNotice.setState({ failedIds: ['a', 'b'], failedCount: 2, dismissed: false });

    const { getByTestId } = await render(<TrackFetchPill />);
    await fireEvent(getByTestId('track-fetch-pill-body'), 'longPress');

    expect(router.push).not.toHaveBeenCalled();
  });

  describe('Retry', () => {
    const twoFailed = () =>
      useTrackFetchNotice.setState({
        failedIds: ['a', 'b'],
        failedNames: ['Lunch loop', 'Hill repeats'],
        failedCount: 2,
        dismissed: false,
      });

    it('asks the engine again and says so', async () => {
      twoFailed();
      retryDownloadsNow.mockReturnValue({ started: true });

      const { getByTestId } = await render(<TrackFetchPill />);
      await fireEvent.press(getByTestId('track-fetch-pill-retry'));

      expect(retryDownloadsNow).toHaveBeenCalledTimes(1);
      expect(getByTestId('track-fetch-pill-detail').props.children).toMatch(/Asking again/);
    });

    it('leaves the button while asking, so a second press reaches the engine', async () => {
      twoFailed();
      retryDownloadsNow.mockReturnValue({ started: true });

      const { getByTestId } = await render(<TrackFetchPill />);
      await fireEvent.press(getByTestId('track-fetch-pill-retry'));
      await fireEvent.press(getByTestId('track-fetch-pill-retry'));

      expect(retryDownloadsNow).toHaveBeenCalledTimes(2);
    });

    it('names when a hold lifts, intervals.icu only when it asked, and keeps the button', async () => {
      twoFailed();
      const heldUntilMs = new Date(2030, 0, 2, 13, 45).getTime();
      retryDownloadsNow.mockReturnValue({
        started: false,
        heldUntilMs,
        heldCause: FfiHoldCause.Upstream,
      });

      const { getByTestId } = await render(<TrackFetchPill />);
      await fireEvent.press(getByTestId('track-fetch-pill-retry'));

      const detail = getByTestId('track-fetch-pill-detail').props.children as string;
      expect(detail).toMatch(/intervals\.icu/);
      expect(detail).toMatch(/2 Jan|Jan 2/);
      expect(getByTestId('track-fetch-pill-retry')).toBeTruthy();
    });

    it('does not name intervals.icu when the pool asked for the wait', async () => {
      twoFailed();
      retryDownloadsNow.mockReturnValue({
        started: false,
        heldUntilMs: new Date(2030, 0, 2, 13, 45).getTime(),
        heldCause: FfiHoldCause.Pool,
      });

      const { getByTestId } = await render(<TrackFetchPill />);
      await fireEvent.press(getByTestId('track-fetch-pill-retry'));

      const detail = getByTestId('track-fetch-pill-detail').props.children as string;
      expect(detail).not.toMatch(/intervals\.icu/);
    });

    it('survives an engine that throws', async () => {
      twoFailed();
      retryDownloadsNow.mockImplementation(() => {
        throw new Error('closed');
      });

      const { getByTestId } = await render(<TrackFetchPill />);
      await fireEvent.press(getByTestId('track-fetch-pill-retry'));

      expect(getByTestId('track-fetch-pill-retry')).toBeTruthy();
    });

    it('names both activities when two failed', async () => {
      twoFailed();

      const { getByTestId } = await render(<TrackFetchPill />);

      const detail = getByTestId('track-fetch-pill-detail').props.children as string;
      expect(detail).toMatch(/Lunch loop/);
      expect(detail).toMatch(/Hill repeats/);
    });

    it('names two and counts the rest past two', async () => {
      useTrackFetchNotice.setState({
        failedIds: ['a', 'b', 'c', 'd'],
        failedNames: ['One', 'Two', 'Three', 'Four'],
        failedCount: 4,
        dismissed: false,
      });

      const { getByTestId } = await render(<TrackFetchPill />);

      const detail = getByTestId('track-fetch-pill-detail').props.children as string;
      expect(detail).toMatch(/One/);
      expect(detail).toMatch(/Two/);
      expect(detail).not.toMatch(/Three|Four/);
      expect(detail).toMatch(/and 2 more/);
    });
  });
});
