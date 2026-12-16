import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Pressable } from 'react-native';
import { useSyncRefreshNotice } from '@/shared/native/useSyncRefreshNotice';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { NoticeHost } from '@/shared/ui/Notice';

jest.mock('@/shared/native/syncRefresh', () => ({ requestSyncRefresh: jest.fn() }));

const request = jest.mocked(requestSyncRefresh);

function PulledScreen() {
  const { requestRefresh } = useSyncRefreshNotice();
  return (
    <>
      <Pressable testID="pull" onPress={requestRefresh} />
      <NoticeHost />
    </>
  );
}

async function pull() {
  await fireEvent.press(screen.getByTestId('pull'));
}

async function runOut() {
  await act(() => jest.advanceTimersByTime(3000));
  await act(() => jest.advanceTimersByTime(300));
}

async function renderScreen() {
  await render(<PulledScreen />);
}

async function advance(ms: number) {
  await act(() => jest.advanceTimersByTime(ms));
}

async function finishHiding() {
  await advance(300);
}

// Past the notice's time and the fade that follows it.

describe('pull to refresh notice', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('shows and announces a source that needs signing in to, then clears it', async () => {
    request.mockReturnValue(true);
    await render(<PulledScreen />);

    await pull();

    expect(screen.getByText('refresh.notConfigured')).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      'refresh.notConfigured'
    );
    expect(request).toHaveBeenCalledWith({ askForRoutes: true });
    await runOut();
    expect(screen.queryByText('refresh.notConfigured')).toBeNull();
  });

  it('clears an earlier refusal when the next pull starts', async () => {
    request.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await render(<PulledScreen />);

    await pull();
    expect(screen.getByText('refresh.notConfigured')).toBeTruthy();
    await pull();
    await act(() => jest.advanceTimersByTime(300));
    expect(screen.queryByText('refresh.notConfigured')).toBeNull();
  });
});

// The snackbar fades out over a further animation once its time is up.

describe('pull to refresh snackbar', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('shows the refusal in the snackbar for three seconds', async () => {
    request.mockReturnValue(true);
    await renderScreen();

    await pull();
    await advance(2900);
    expect(screen.getByTestId('notice-snackbar')).toHaveTextContent('refresh.notConfigured');

    await advance(100);
    await finishHiding();
    expect(screen.queryByTestId('notice-snackbar')).toBeNull();
    expect(screen.queryByText('refresh.notConfigured')).toBeNull();
  });

  it('restarts its time on a second pull rather than stacking', async () => {
    request.mockReturnValue(true);
    await renderScreen();

    await pull();
    await advance(2000);
    await pull();
    await advance(2000);
    expect(screen.getAllByTestId('notice-snackbar')).toHaveLength(1);
    expect(screen.getAllByText('refresh.notConfigured')).toHaveLength(1);

    await advance(1000);
    await finishHiding();
    expect(screen.queryByTestId('notice-snackbar')).toBeNull();
  });

  it('shows nothing when no source needs signing in to', async () => {
    request.mockReturnValue(false);
    await renderScreen();

    await pull();
    expect(screen.queryByTestId('notice-snackbar')).toBeNull();
  });
});
