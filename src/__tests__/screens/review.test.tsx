import '@/composition/lifecycleRegistrations';
import { Alert, ScrollView, Text, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import ReviewScreen from '@/app/recording/review';
import { resumeHeldRecordingForAthlete } from '@/features/recording/lib/holdRecordingOnSignOut';
import {
  clearRecordingBackup,
  loadRecordingBackup,
} from '@/features/recording/lib/storage/recordingBackup';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import type { RecordingStreams } from '@/features/recording/types';
import { useAuthStore } from '@/shared/app/AuthStore';
import * as haptics from '@/shared/ui/haptics';
import type { ActivityType } from '@/types';
import { StackActions } from 'expo-router/react-navigation';
import { answerSheet } from '../__shared__/answerSheet';
import {
  idleReviewSave,
  resetReviewScreen,
  reviewHero,
  reviewNav,
  reviewScreen,
} from '../__shared__/reviewScreenHarness';
import { inStack, testStack } from '../__shared__/testStack';

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('expo-router', () => require('../__shared__/reviewScreenHarness').expoRouterMock());
jest.mock('expo-router/react-navigation', () =>
  require('../__shared__/reviewScreenHarness').reactNavigationMock()
);
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('react-native-safe-area-context', () =>
  require('../__shared__/reviewScreenHarness').safeAreaMock()
);
jest.mock('expo-file-system/legacy', () =>
  require('../__shared__/reviewScreenHarness').fileSystemMock()
);
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/reviewScreenHarness').navigationMock()
);
jest.mock('@/shared/app/sheetRequest', () =>
  require('../__shared__/reviewScreenHarness').sheetRequestMock()
);
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('@/shared/ui/haptics', () => require('../__shared__/reviewScreenHarness').hapticsMock());
jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () => ({
  registerPushToken: jest.fn(async () => true),
  unregisterPushToken: jest.fn(async () => true),
}));
jest.mock('@/features/recording', () =>
  require('../__shared__/reviewScreenHarness').recordingBarrelMock()
);
jest.mock('@/features/recording/lib/storage/recordingBackup', () =>
  require('../__shared__/reviewScreenHarness').recordingBackupMock()
);
jest.mock('@/features/recording/lib/storage/recordingLibrary', () =>
  require('../__shared__/reviewScreenHarness').recordingLibraryMock()
);
jest.mock('@/features/recording/components/RecordingMap', () => ({ RecordingMap: () => null }));
jest.mock('@/features/recording/components/ReviewMapHero', () =>
  require('../__shared__/reviewScreenHarness').reviewMapHeroMock()
);
jest.mock('@/features/recording/hooks/useReviewSave', () =>
  require('../__shared__/reviewScreenHarness').reviewSaveMock()
);

const signedOut = useAuthStore.getState();

beforeEach(() => {
  jest.clearAllMocks();
  resetReviewScreen();
  useAuthStore.setState(signedOut, true);
});

/**
 * Scenario: a stopped GPS ride opens on review. Its form is long enough to scroll on a phone.
 *
 * Expected behaviour: Save, Resume and Discard sit in a footer beside the scroll view, never inside
 * it, so the form scrolls and the actions stay in view above the keyboard.
 */
describe('review actions', () => {
  beforeEach(() => {
    reviewScreen.segments = ['recording', 'review'];
    reviewScreen.insets = { top: 47, bottom: 34, left: 0, right: 0 };
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1' });
  });

  it.each(['review-save-button', 'review-resume-button', 'review-discard-button'])(
    'keeps %s out of the scroll view',
    (testId) => {
      const { UNSAFE_getAllByType } = render(inStack(<ReviewScreen />));

      const scroll = UNSAFE_getAllByType(ScrollView)[0];
      expect(screen.getByTestId(testId)).toBeTruthy();
      expect(within(scroll).queryByTestId(testId)).toBeNull();
    }
  );
});

/**
 * Scenario: a stopped GPS ride opens review. Either the athlete has not trimmed it, or the draft
 * already holds a trim from an earlier visit.
 *
 * Expected behaviour: the map shows the whole route with a Trim button in its corner, and the
 * trim panel stays shut until the button is pressed. A draft that holds a trim opens the panel at
 * once, so a shortened ride is never hidden.
 */
describe('review trim behind a Trim button', () => {
  const track: RecordingStreams = {
    time: [0, 1, 2, 3, 4],
    latlng: [
      [45.0, 10.0],
      [45.001, 10.001],
      [45.002, 10.002],
      [45.003, 10.003],
      [45.004, 10.004],
    ],
    altitude: [100, 101, 102, 103, 104],
    heartrate: [120, 130, 140, 150, 160],
    power: [0, 0, 0, 0, 0],
    cadence: [0, 0, 0, 0, 0],
    speed: [8, 8, 8, 8, 8],
    distance: [0, 8, 16, 24, 32],
  };

  beforeEach(() => {
    reviewScreen.segments = ['recording', 'review'];
    reviewScreen.hero = 'actual';
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1', streams: track });
  });

  vaultIt.each([
    ['no trim in the draft', { name: 'Hill repeats' }, false],
    ['a trim in the draft', { name: 'Hill repeats', trimStart: 1, trimEnd: 3 }, true],
  ])(
    '%s: the trim panel waits behind the Trim button unless the draft has a trim',
    async (_label, review, open) => {
      useRecordingStore.setState({ review });
      const view = await render(inStack(<ReviewScreen />));

      if (open) {
        expect(view.getByTestId('review-trim')).toBeTruthy();
        return;
      }
      expect(view.queryByTestId('review-trim')).toBeNull();
      await fireEvent.press(view.getByTestId('review-trim-open'));
      expect(view.getByTestId('review-trim')).toBeTruthy();
    }
  );
});

/**
 * Scenario: an athlete on the review screen presses Discard, with a tap, a
 * screen reader's double tap or a switch, none of which holds a touch down.
 *
 * Expected behaviour: Discard is a button that raises a confirmation with a
 * destructive accept. Cancel leaves the ride as it was. The accept fires one
 * medium impact, drops the ride from the store, deletes its backup and goes
 * home.
 */
describe('review screen discard', () => {
  const mockClearBackup = clearRecordingBackup as jest.Mock;
  const mockMedium = haptics.medium as jest.Mock;
  let mockUploading = false;
  let alertSpy: jest.SpyInstance;

  function manualEntry() {
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('WeightTraining', 'manual');
    useRecordingStore.setState({ athleteId: 'i1' });
    reviewScreen.params = { manual: 'true', durationSeconds: '3600' };
  }

  function stoppedRide() {
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1' });
  }

  /** Press Discard and return the buttons of the alert it raised. */
  async function pressDiscard(review: Awaited<ReturnType<typeof render>>): Promise<AlertButton[]> {
    await fireEvent.press(review.getByTestId('review-discard-button'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    return alertSpy.mock.calls[0][2] as AlertButton[];
  }

  beforeEach(() => {
    mockUploading = false;
    reviewScreen.haptics = 'stub';
    reviewScreen.clearBackup = 'stub';
    reviewScreen.save = () => ({
      isUploading: mockUploading,
      errorMessage: null,
      leaving: false,
      showPermissionFix: false,
      isOAuthLoading: false,
      handleUpgradeToOAuth: jest.fn(),
      canRetry: false,
      handleSave: jest.fn(),
    });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    stoppedRide();
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  it('raises a confirmation with a cancel and a destructive accept, and acts on neither yet', async () => {
    const review = await render(inStack(<ReviewScreen />));
    const buttons = await pressDiscard(review);

    expect(alertSpy.mock.calls[0][0]).toBe('recording.discardConfirmTitle');
    expect(alertSpy.mock.calls[0][1]).toBe('recording.discardConfirmMessage');
    expect(buttons.map((b) => b.style)).toEqual(['cancel', 'destructive']);
    expect(useRecordingStore.getState().status).toBe('stopped');
    expect(mockClearBackup).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();
  });

  it('leaves the ride untouched on cancel', async () => {
    const review = await render(inStack(<ReviewScreen />));
    const before = useRecordingStore.getState();
    const cancel = (await pressDiscard(review)).find((b) => b.style === 'cancel');

    cancel?.onPress?.();

    const after = useRecordingStore.getState();
    expect(after.status).toBe('stopped');
    expect(after.startTime).toBe(before.startTime);
    expect(after.athleteId).toBe('i1');
    expect(mockClearBackup).not.toHaveBeenCalled();
    expect(reviewNav.replace).not.toHaveBeenCalled();
    expect(reviewNav.returnTo).not.toHaveBeenCalled();
    expect(mockMedium).not.toHaveBeenCalled();
  });

  it('drops the ride, deletes its backup and goes home on the accept, with one medium impact', async () => {
    const review = await render(inStack(<ReviewScreen />));
    const accept = (await pressDiscard(review)).find((b) => b.style === 'destructive');

    accept?.onPress?.();

    expect(useRecordingStore.getState().status).toBe('idle');
    expect(mockClearBackup).toHaveBeenCalledTimes(1);
    // Home pops the review and the live screen beneath it, so back cannot land on either.
    expect(reviewNav.returnTo).toHaveBeenCalledWith('/');
    expect(reviewNav.replace).not.toHaveBeenCalled();
    expect(mockMedium).toHaveBeenCalledTimes(1);
    expect(haptics.success).not.toHaveBeenCalled();
  });

  // The accept empties the store, which leaves the screen holding no ride of its own. The
  // screen sends a review with no ride to the record screen, and that must not race the
  // accept's own way home: on iOS the replace lands after the pop and the athlete is left
  // on Start Activity rather than the feed.
  it.each([
    ['a stopped ride', stoppedRide],
    ['a manual entry', manualEntry],
  ])('goes home and only home on the accept for %s', async (_kind, session) => {
    session();
    const review = await render(inStack(<ReviewScreen />));
    const accept = (await pressDiscard(review)).find((b) => b.style === 'destructive');

    await act(async () => {
      accept?.onPress?.();
    });

    expect(useRecordingStore.getState().status).toBe('idle');
    expect(reviewNav.returnTo).toHaveBeenCalledWith('/');
    expect(reviewNav.replace).not.toHaveBeenCalled();
  });

  it('still sends a review whose ride goes some other way to the record screen', async () => {
    await render(inStack(<ReviewScreen />));

    await act(async () => {
      useRecordingStore.getState().reset();
    });

    expect(reviewNav.replace).toHaveBeenCalledWith('/record');
  });

  it('does nothing on an accept that lands after the ride has already gone', async () => {
    const review = await render(inStack(<ReviewScreen />));
    const accept = (await pressDiscard(review)).find((b) => b.style === 'destructive');

    useRecordingStore.getState().reset();
    stoppedRide();
    useRecordingStore.setState({ startTime: (useRecordingStore.getState().startTime ?? 0) + 1 });
    accept?.onPress?.();

    expect(useRecordingStore.getState().status).toBe('stopped');
    expect(mockClearBackup).not.toHaveBeenCalled();
    expect(reviewNav.replace).not.toHaveBeenCalled();
    expect(reviewNav.returnTo).not.toHaveBeenCalled();
  });

  it('refuses the press while a save is in flight', async () => {
    mockUploading = true;
    const review = await render(inStack(<ReviewScreen />));
    const discard = review.getByTestId('review-discard-button');

    expect(discard.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(discard);
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: the athlete edits a review, its name or notes, and goes back
 * before saving.
 *
 * Expected behaviour: a manual entry's review asks before the edits go, and
 * goes once Discard is pressed. A stopped GPS ride's review leaves with no
 * prompt because its edits wait in the store and come back when it reopens,
 * but an edit made after its save landed is asked about. An untouched review
 * and one mid-upload leave with no prompt, and so does the return to the root
 * that Save and Discard make.
 */
describe('review discard guard', () => {
  const mockSave = { isUploading: false, leaving: false };
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    reviewScreen.navigation = 'actual';
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSave.isUploading = false;
    mockSave.leaving = false;
    reviewScreen.save = () => ({
      isUploading: mockSave.isUploading,
      leaving: mockSave.leaving,
      errorMessage: null,
      handleSave: jest.fn(),
      canRetry: false,
    });
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    useRecordingStore.getState().reset();
  });

  function stoppedRide() {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1' });
  }

  function manualEntry() {
    useRecordingStore.getState().startRecording('Yoga', 'manual');
    useRecordingStore.setState({ athleteId: 'i1' });
    reviewScreen.params = { manual: 'true', durationSeconds: '1800' };
  }

  afterEach(() => alertSpy.mockRestore());

  function Root() {
    return <Text>root</Text>;
  }

  async function openReview() {
    const { element, ref } = testStack({ root: Root, review: ReviewScreen });
    const view = await render(element);
    await act(() => ref.current?.navigate('review'));
    const route = () => ref.current?.getCurrentRoute()?.name;
    const back = () => act(() => ref.current?.goBack());
    return { view, ref, route, back };
  }

  async function press(label: string) {
    const buttons = (alertSpy.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
    const button = buttons.find((b) => b.text === label);
    if (!button) throw new Error(`no ${label} button`);
    await act(() => button.onPress?.());
  }

  describe('a manual entry review with unsaved edits', () => {
    beforeEach(manualEntry);

    it('asks before an edited name goes, and leaves on Discard', async () => {
      const { view, route, back } = await openReview();
      await fireEvent.changeText(
        view.getByTestId('review-activity-name'),
        'Hill repeats on the ridge'
      );

      await back();

      expect(route()).toBe('review');
      expect(alertSpy).toHaveBeenCalledTimes(1);
      await press('common.keepEditing');
      expect(view.getByTestId('review-activity-name').props.value).toBe(
        'Hill repeats on the ridge'
      );

      await back();
      await press('common.discard');
      expect(route()).toBe('root');
    });

    it('leaves an untouched review with no prompt', async () => {
      const { route, back } = await openReview();

      await back();

      expect(route()).toBe('root');
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('lets through the return to the root a Save or Discard makes', async () => {
      const { view, ref, route } = await openReview();
      await fireEvent.changeText(view.getByTestId('review-notes'), 'Headwind the whole way out');

      await act(() => ref.current?.dispatch(StackActions.popTo('root')));

      expect(route()).toBe('root');
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('asks nothing once the save has settled and the review is leaving', async () => {
      const { view, route, back } = await openReview();
      mockSave.leaving = true;
      await fireEvent.changeText(view.getByTestId('review-notes'), 'Headwind the whole way out');

      await back();

      expect(route()).toBe('root');
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('raises no discard prompt while the upload is in flight', async () => {
      const { view, back } = await openReview();
      mockSave.isUploading = true;
      await fireEvent.changeText(view.getByTestId('review-notes'), 'Headwind the whole way out');

      await back();

      expect(alertSpy).not.toHaveBeenCalled();
    });
  });

  describe('a stopped GPS ride review with unsaved edits', () => {
    beforeEach(stoppedRide);

    it('leaves with no prompt and reopens with the edits', async () => {
      const { view, ref, route, back } = await openReview();
      await fireEvent.changeText(view.getByTestId('review-notes'), 'Headwind the whole way out');

      await back();

      expect(route()).toBe('root');
      expect(alertSpy).not.toHaveBeenCalled();
      await act(() => ref.current?.navigate('review'));
      expect(view.getByTestId('review-notes').props.value).toBe('Headwind the whole way out');
    });

    it('leaves with no prompt once a save put the edits in the library', async () => {
      const { view, route, back } = await openReview();
      await fireEvent.changeText(view.getByTestId('review-notes'), 'Headwind the whole way out');
      const { athleteId, sessionId } = useRecordingStore.getState();
      await act(() => useRecordingStore.getState().markSavedToLibrary(athleteId!, sessionId!));

      await back();

      expect(route()).toBe('root');
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('asks for an edit made after the save landed', async () => {
      const { view, route, back } = await openReview();
      const { athleteId, sessionId } = useRecordingStore.getState();
      await act(() => useRecordingStore.getState().markSavedToLibrary(athleteId!, sessionId!));
      await fireEvent.changeText(view.getByTestId('review-notes'), 'Tailwind home');

      await back();

      expect(route()).toBe('review');
      expect(alertSpy).toHaveBeenCalledTimes(1);
    });
  });
});

/**
 * Scenario: an athlete on the review screen renames the ride, writes notes,
 * changes the sport and trims the ends, and a rejected credential signs them
 * out before they save. The ride is held, and they sign in again as themselves.
 *
 * Expected behaviour: the reopened review carries the name, notes, sport and
 * trim they left, and an app kill on review keeps them too.
 */
describe('review edits held through a forced sign-out', () => {
  const START = 1_700_000_000_000;
  const STREAMS: RecordingStreams = {
    time: [0, 1, 2, 3, 4],
    latlng: [
      [45.0, 10.0],
      [45.001, 10.001],
      [45.002, 10.002],
      [45.003, 10.003],
      [45.004, 10.004],
    ],
    altitude: [100, 101, 102, 103, 104],
    heartrate: [120, 130, 140, 150, 160],
    power: [0, 0, 0, 0, 0],
    cadence: [0, 0, 0, 0, 0],
    speed: [8, 8, 8, 8, 8],
    distance: [0, 8, 16, 24, 32],
  };

  function signIn() {
    useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, authMethod: 'oauth' });
  }

  async function editReview() {
    const view = await render(inStack(<ReviewScreen />));
    await fireEvent.changeText(view.getByTestId('review-activity-name'), 'Hill repeats');
    await fireEvent.changeText(view.getByTestId('review-notes'), 'Legs heavy on the third climb');
    await act(async () => {
      await fireEvent.press(view.getByTestId('review-activity-type'));
    });
    await act(() => {
      (reviewHero.props!.onTrimChange as (a: number, b: number) => void)(1, 3);
      (reviewHero.props!.onTrimCommit as (a: number, b: number) => void)(1, 3);
    });
    return view;
  }

  function expectEdits(view: Awaited<ReturnType<typeof render>>) {
    expect(view.getByTestId('review-activity-name').props.value).toBe('Hill repeats');
    expect(view.getByTestId('review-notes').props.value).toBe('Legs heavy on the third climb');
    expect(view.getByText('activityTypes.Run')).toBeTruthy();
    expect(reviewHero.props).toEqual(
      expect.objectContaining({ trimStart: 1, trimEnd: 3, mapTrimStart: 1, mapTrimEnd: 3 })
    );
  }

  beforeEach(() => {
    jest.useRealTimers();
    reviewScreen.segments = ['recording', 'review'];
    reviewScreen.files = 'memory';
    reviewScreen.library = 'stub';
    reviewScreen.uploadPermission = 'actual';
    reviewScreen.sheetAnswer = { kind: 'selected', value: 'Run' };
    reviewScreen.save = () => ({
      isUploading: false,
      leaving: false,
      errorMessage: null,
      handleSave: jest.fn(),
      canRetry: false,
    });
    signIn();
    useRecordingStore.getState().reset();
    useRecordingStore.setState({
      status: 'stopped',
      athleteId: 'i1',
      activityType: 'Ride',
      mode: 'gps',
      sessionId: START,
      startTime: START,
      stopTime: START + 5_000,
      pausedDuration: 0,
      pauseIntervals: [],
      streams: STREAMS,
      laps: [],
      savedToLibrary: false,
    });
  });

  it('reopens review with the edits a forced sign-out interrupted', async () => {
    const first = await editReview();

    await act(async () => {
      await useAuthStore.getState().handleSessionExpired();
    });
    expect(useRecordingStore.getState().status).toBe('idle');
    await first.unmount();

    signIn();
    let route: string | null = null;
    await act(async () => {
      route = await resumeHeldRecordingForAthlete('i1');
    });
    expect(route).toBe('/recording/review');

    expectEdits(await render(inStack(<ReviewScreen />)));
  });

  it('writes the edits to the backup while review is open, so a kill keeps them', async () => {
    jest.useFakeTimers();
    await editReview();
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    jest.useRealTimers();

    const backup = await loadRecordingBackup();
    expect(backup).toEqual(
      expect.objectContaining({
        status: 'stopped',
        review: {
          name: 'Hill repeats',
          notes: 'Legs heavy on the third climb',
          reviewedType: 'Run',
          trimStart: 1,
          trimEnd: 3,
        },
      })
    );
  });

  it('drops a trim the reopened ride no longer has room for', async () => {
    useRecordingStore.setState({
      review: { name: 'Hill repeats', trimStart: 2, trimEnd: 40 },
    });
    const view = await render(inStack(<ReviewScreen />));
    expect(view.getByTestId('review-activity-name').props.value).toBe('Hill repeats');
    expect(reviewHero.props).toEqual(expect.objectContaining({ trimStart: 0, trimEnd: 4 }));
  });
});

/**
 * Scenario: a GPS ride opens review on a full-bleed map hero, like the activity, route and section
 * detail screens.
 *
 * Expected behaviour: the platform's header floats transparent over the hero and is the only back
 * control, hidden with the swipe while an upload is in flight. The hero draws no back arrow.
 */
describe('GPS review header', () => {
  let mockUploading = false;

  function lastOptions(): Record<string, unknown> {
    expect(reviewNav.stackScreen).toHaveBeenCalled();
    return reviewNav.stackScreen.mock.calls[reviewNav.stackScreen.mock.calls.length - 1][0];
  }

  function stopRide(points: number) {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    const start = useRecordingStore.getState().startTime!;
    for (let i = 0; i < points; i++) {
      useRecordingStore.getState().addGpsPoint({
        latitude: 46.5 + i * 0.00005,
        longitude: 6.6,
        altitude: 400,
        accuracy: 5,
        speed: 5,
        heading: 0,
        timestamp: start + i * 1000,
      });
    }
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1' });
  }

  beforeEach(() => {
    mockUploading = false;
    reviewScreen.hero = 'actual';
    reviewScreen.insets = { top: 47, bottom: 34, left: 0, right: 0 };
    reviewScreen.save = () => ({
      ...idleReviewSave(),
      isUploading: mockUploading,
      isProcessing: mockUploading,
    });
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    useRecordingStore.getState().reset();
  });

  afterEach(() => {
    useRecordingStore.getState().reset();
  });

  it('hides the header back and the swipe while uploading', async () => {
    mockUploading = true;
    stopRide(3);
    await render(<ReviewScreen />);

    expect(lastOptions()).toMatchObject({
      headerTransparent: true,
      headerBackVisible: false,
      gestureEnabled: false,
    });
  });

  it('leaves the header back to the platform, with no second chip floating over the map', async () => {
    stopRide(3);
    await render(<ReviewScreen />);

    expect(lastOptions().headerLeft).toBeUndefined();
  });
});

/**
 * Scenario: a GPS ride reaches the review screen, and a manual or strength entry reaches it
 * carrying the effort the athlete chose on the screen before. A manual entry is named and
 * annotated on the review, not on the form before it.
 *
 * Expected behaviour: the screen offers no effort slider, an effort carried in hands its value
 * to the save rather than dropping it, a manual entry saves with the name and notes typed on the
 * review, and the name and notes fields are named by their labels once the athlete has typed in
 * them.
 */
describe('review screen effort and fields', () => {
  const mockSaveArgs = jest.fn();

  function stoppedRide() {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1' });
  }

  function manualEntry() {
    useRecordingStore.getState().startRecording('WeightTraining', 'manual');
    useRecordingStore.setState({ athleteId: 'i1' });
  }

  function savedEffort() {
    return mockSaveArgs.mock.calls.at(-1)?.[0].rpe;
  }

  beforeEach(() => {
    reviewScreen.save = (args) => {
      mockSaveArgs(args);
      return idleReviewSave();
    };
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    useRecordingStore.getState().reset();
  });

  describe('save request: no effort handed to the save by the review screen', () => {
    it('saves no effort for a GPS ride', async () => {
      stoppedRide();
      await render(inStack(<ReviewScreen />));
      expect(savedEffort()).toBeUndefined();
    });

    it('saves no effort for a manual entry, even one carrying an effort', async () => {
      manualEntry();
      reviewScreen.params = { manual: 'true', durationSeconds: '1800', rpe: '7' };
      await render(inStack(<ReviewScreen />));
      expect(savedEffort()).toBeUndefined();
    });
  });

  describe('save request: name and notes handed to the save by the review screen', () => {
    it('saves a manual entry with the name and notes typed on the review', async () => {
      manualEntry();
      reviewScreen.params = { manual: 'true', durationSeconds: '1800' };
      const review = await render(inStack(<ReviewScreen />));
      await fireEvent.changeText(review.getByTestId('review-activity-name'), 'Lunchtime erg');
      await fireEvent.changeText(review.getByTestId('review-notes'), 'Steady rate 22');

      const saved = mockSaveArgs.mock.calls.at(-1)?.[0];
      expect(saved.isManual).toBe(true);
      expect(saved.name).toBe('Lunchtime erg');
      expect(saved.notes).toBe('Steady rate 22');
    });
  });
});

/**
 * Scenario: the review screen opens the activity type sheet and applies the answer to its draft.
 *
 * Expected behaviour: a selection changes the draft's type and leaves the recording store's
 * type alone, and a cancelled sheet changes nothing.
 */
describe('review activity type sheet', () => {
  const mockSave = { isUploading: false };

  beforeEach(() => {
    mockSave.isUploading = false;
    reviewScreen.goBack = 'actual';
    reviewScreen.save = () => ({
      ...idleReviewSave(),
      isUploading: mockSave.isUploading,
      isProcessing: mockSave.isUploading,
    });
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.setState({ athleteId: 'i1' });
  });

  it('applies the selection to the draft and leaves the recording store alone', async () => {
    const review = await render(inStack(<ReviewScreen />));
    const draftType = () => review.getByTestId('review-activity-type');
    void fireEvent.press(draftType());
    expect(reviewNav.push.mock.calls[0][0].pathname).toBe('sheets/activity-type');
    await answerSheet(reviewNav.push, reviewScreen.params, 'Run' as ActivityType);
    await waitFor(() => expect(within(draftType()).getByText('activityTypes.Run')).toBeTruthy());
    expect(useRecordingStore.getState().activityType).toBe('Ride');
  });

  it('keeps the draft when the sheet is dismissed', async () => {
    const review = await render(inStack(<ReviewScreen />));
    const draftType = () => review.getByTestId('review-activity-type');
    void fireEvent.press(draftType());
    await answerSheet(reviewNav.push, reviewScreen.params, null);
    await act(async () => {});
    expect(within(draftType()).getByText('activityTypes.Ride')).toBeTruthy();
  });

  it('is disabled and does not open the sheet while the save is in flight', async () => {
    mockSave.isUploading = true;
    const review = await render(inStack(<ReviewScreen />));

    const draftType = review.getByTestId('review-activity-type');
    expect(draftType.props.accessibilityState.disabled).toBe(true);
    void fireEvent.press(draftType);
    expect(reviewNav.push).not.toHaveBeenCalled();
  });
});
