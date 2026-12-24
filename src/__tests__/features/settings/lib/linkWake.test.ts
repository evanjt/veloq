import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { router } from 'expo-router';
import { remote } from 'veloqrs';
import {
  askForWakeNotifications,
  handleLinkWake,
  openLibraryForWake,
  wakeAction,
  type LinkWakeDeps,
  type WakeLibraryDeps,
} from '@/features/settings/lib/deviceLink/linkWake';
import { WAKE_WINDOW_MS } from '@/features/settings/lib/deviceLink/remoteLink';
import { WAKE_SERVE_MS } from '@/shared/native/engineSuspension';
import { remoteLink } from '@/features/settings/lib/deviceLink/remoteLinkSession';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import * as nativeEngine from '@/shared/native/engine';
import * as routeDbLocation from '@/shared/storage/routeDbLocation';
import * as FileSystem from 'expo-file-system/legacy';
import {
  __resetHandledResponseIds,
  dismissLinkWakeNotifications,
  initialiseNotifications,
  presentLinkWakeNotification,
  routeFromNotificationData,
} from '@/features/settings/lib/notifications/notificationService';
import { runLinkWake } from '@/features/settings/lib/deviceLink/linkWakeRuntime';
import { useAuthStore } from '@/shared/app/AuthStore';
import { initialLockState, useAppLock } from '@/shared/app/appLock';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-notifications', [
    () => ({
      ...jest.requireActual('expo-notifications'),
      scheduleNotificationAsync: jest.fn().mockResolvedValue('id'),
      dismissNotificationAsync: jest.fn().mockResolvedValue(undefined),
      getPresentedNotificationsAsync: jest.fn().mockResolvedValue([]),
      setNotificationHandler: jest.fn(),
      setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
      deleteNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
      AndroidImportance: { DEFAULT: 3, LOW: 2 },
      getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      addNotificationResponseReceivedListener: jest.fn().mockReturnValue({ remove: jest.fn() }),
    }),
    () => jest.requireActual('expo-notifications'),
  ])
);

jest.mock('@/features/insights', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/insights', [
    () => jest.requireActual('@/features/insights/lib/pushPayload'),
    () => jest.requireActual('@/features/insights'),
  ])
);

jest.mock('@/features/settings/lib/deviceLink/linkWakeRuntime', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/deviceLink/linkWakeRuntime',
    [
      () => ({ runLinkWake: jest.fn() }),
      () => jest.requireActual('@/features/settings/lib/deviceLink/linkWakeRuntime'),
    ]
  )
);

jest.mock('@/theme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/theme', [
    () => ({
      ...jest.requireActual('@/theme'),
      nativeColours: { notificationAccent: '#2F6699' },
    }),
    () => jest.requireActual('@/theme'),
  ])
);

jest.mock('@/features/settings/lib/deviceLink/remoteLinkSession', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/deviceLink/remoteLinkSession',
    [
      () => ({
        remoteLink: {
          wake: jest.fn(),
          serveWake: jest.fn(async () => true),
          closeWakes: jest.fn(),
        },
      }),
      () => jest.requireActual('@/features/settings/lib/deviceLink/remoteLinkSession'),
    ]
  )
);

jest.mock('expo-modules-core', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-modules-core', [
    () => {
      const actual = jest.requireActual('expo-modules-core');
      return {
        ...actual,
        requireOptionalNativeModule: (name: string) =>
          name === 'VeloqAppGroup' ? mockAppGroup : actual.requireOptionalNativeModule(name),
      };
    },
    () => jest.requireActual('expo-modules-core'),
  ])
);

jest.mock('@/features/settings/lib/experimental', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/experimental',
    [
      () => jest.requireActual('@/features/settings/lib/experimental'),
      () => ({ experimentalOn: () => true }),
    ],
    1
  )
);

jest.mock('@/shared/native/engineSuspension', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engineSuspension',
    [
      () => jest.requireActual('@/shared/native/engineSuspension'),
      () => ({
        withEngineForWake: (serve: (deadline: number) => Promise<unknown>) =>
          serve(Date.now() + 25_000),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/notifications/notificationService', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/notificationService',
    [
      () => jest.requireActual('@/features/settings/lib/notifications/notificationService'),
      () => ({
        presentLinkWakeNotification: jest.fn(async () => undefined),
        dismissLinkWakeNotifications: jest.fn(async () => undefined),
      }),
    ],
    1
  )
);

const mockAppGroupCalls: string[] = [];

const mockExpiryListeners = new Set<(event: { id: number }) => void>();

const mockAppGroup = {
  containerPath: jest.fn(() => '/group/'),
  beginBackgroundTask: jest.fn((_name: string): number | null => {
    mockAppGroupCalls.push('begin');
    return 7;
  }),
  endBackgroundTask: jest.fn((_id: number) => {
    mockAppGroupCalls.push('end');
  }),
  resumeEngineForWake: jest.fn((): boolean => {
    mockAppGroupCalls.push('resume');
    return true;
  }),
  prepareEngineForSuspension: jest.fn(async (_deadlineMs: number) => true),
  releaseEngineWake: jest.fn(async (_deadlineMs: number, _stopNow: boolean) => {
    mockAppGroupCalls.push('stop');
    return true;
  }),
  addListener: jest.fn((_event: string, listener: (event: { id: number }) => void) => {
    mockExpiryListeners.add(listener);
    return { remove: () => mockExpiryListeners.delete(listener) };
  }),
};

const ROOM = 'room-aaaaaaaaaaaaaaaaaaaaaa';

const ROOMS: Record<string, string> = { 'first-id': 'room-one', 'second-id': 'room-two' };

const NAMES: Record<string, string> = { 'first-id': 'Studio', 'second-id': 'Laptop' };

afterAll(settleVariants);

describe('linkWake', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 0);
    useVariant('@/features/insights', 0);
    useVariant('@/features/settings/lib/deviceLink/linkWakeRuntime', 0);
    useVariant('@/theme', 0);
    useVariant('@/features/settings/lib/deviceLink/remoteLinkSession', 0);
    useVariant('expo-modules-core', 0);
    useVariant('@/features/settings/lib/experimental', 0);
    useVariant('@/shared/native/engineSuspension', 0);
    useVariant('@/features/settings/lib/notifications/notificationService', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a linked browser asks this phone to wake, by a push that names a
   * wake id and a kind and no athlete. The phone derives the link's room from
   * the id and decides, from whether Veloq is in front, whether to rejoin the
   * room, sync, post the fallback notification or do nothing.
   *
   * Expected behaviour: an id no live link derives changes nothing; in front a
   * wake rejoins whatever its kind; out of front a
   * quiet wake syncs and posts nothing, and a visible one posts one notification
   * per link, replaced by a repeat.
   */

  /** What the iPhone's App Group module was asked, in order. */

  describe('wakeAction', () => {
    const live = { room: ROOM };

    it('ignores a wake no live link derives, whatever else holds', () => {
      for (const inFront of [true, false]) {
        for (const kind of ['quiet', 'visible'] as const) {
          expect(wakeAction({ room: null, inFront, kind })).toBe('ignore');
        }
      }
    });

    it('acts on a live link wake in front or out, whatever the kind', () => {
      for (const inFront of [true, false]) {
        for (const kind of ['quiet', 'visible'] as const) {
          expect(wakeAction({ room: ROOM, inFront, kind })).not.toBe('ignore');
        }
      }
    });

    it('rejoins in front, whatever the kind', () => {
      expect(wakeAction({ ...live, inFront: true, kind: 'quiet' })).toBe('rejoin');
      expect(wakeAction({ ...live, inFront: true, kind: 'visible' })).toBe('rejoin');
    });

    it('syncs a quiet wake and notifies for a visible one, out of front', () => {
      expect(wakeAction({ ...live, inFront: false, kind: 'quiet' })).toBe('sync');
      expect(wakeAction({ ...live, inFront: false, kind: 'visible' })).toBe('notify');
    });
  });

  describe('handleLinkWake', () => {
    function deps(overrides: Partial<LinkWakeDeps> = {}): LinkWakeDeps {
      return {
        wakeRoom: jest.fn((id: string) => (id === 'live-id' ? ROOM : null)),
        inFront: jest.fn(() => false),
        rejoin: jest.fn(),
        sync: jest.fn(async () => false),
        notify: jest.fn(async () => undefined),
        dismiss: jest.fn(async () => undefined),
        keepNotices: jest.fn(async () => undefined),
        ...overrides,
      };
    }

    it('posts exactly one notification for a visible wake out of front, and nothing else', async () => {
      const d = deps();
      await handleLinkWake({ id: 'live-id', kind: 'visible' }, d);
      expect(d.notify).toHaveBeenCalledTimes(1);
      expect(d.notify).toHaveBeenCalledWith(ROOM);
      expect(d.rejoin).not.toHaveBeenCalled();
      expect(d.sync).not.toHaveBeenCalled();
    });

    it('reconciles the link notices on every wake, including one no link derives', async () => {
      const known = deps();
      await handleLinkWake({ id: 'live-id', kind: 'visible' }, known);
      expect(known.keepNotices).toHaveBeenCalledTimes(1);

      const stranger = deps();
      await handleLinkWake({ id: 'stranger', kind: 'quiet' }, stranger);
      expect(stranger.keepNotices).toHaveBeenCalledTimes(1);

      const broken = deps({ keepNotices: jest.fn(async () => Promise.reject(new Error('x'))) });
      await expect(
        handleLinkWake({ id: 'live-id', kind: 'visible' }, broken)
      ).resolves.toBeUndefined();
      expect(broken.notify).toHaveBeenCalledTimes(1);
    });

    it('syncs a quiet wake out of front and posts nothing', async () => {
      const d = deps();
      await handleLinkWake({ id: 'live-id', kind: 'quiet' }, d);
      expect(d.sync).toHaveBeenCalledWith(ROOM);
      expect(d.notify).not.toHaveBeenCalled();
    });

    it('takes down the fallback notification once a quiet wake has synced, not before', async () => {
      const failed = deps({ sync: jest.fn(async () => false) });
      await handleLinkWake({ id: 'live-id', kind: 'quiet' }, failed);
      expect(failed.dismiss).not.toHaveBeenCalled();

      const synced = deps({ sync: jest.fn(async () => true) });
      await handleLinkWake({ id: 'live-id', kind: 'quiet' }, synced);
      expect(synced.dismiss).toHaveBeenCalledWith(ROOM);
    });

    it('rejoins the room in front and posts nothing', async () => {
      const d = deps({ inFront: jest.fn(() => true) });
      await handleLinkWake({ id: 'live-id', kind: 'visible' }, d);
      expect(d.rejoin).toHaveBeenCalledWith(ROOM);
      expect(d.notify).not.toHaveBeenCalled();
      expect(d.sync).not.toHaveBeenCalled();
    });

    it('joins and posts nothing for an id no link derives', async () => {
      const d = deps();
      await handleLinkWake({ id: 'stranger', kind: 'visible' }, d);
      expect(d.rejoin).not.toHaveBeenCalled();
      expect(d.notify).not.toHaveBeenCalled();
      expect(d.sync).not.toHaveBeenCalled();
    });

    it('does nothing when the engine cannot answer which link the id belongs to', async () => {
      const d = deps({
        wakeRoom: jest.fn(() => {
          throw new Error('engine not initialised');
        }),
      });
      await expect(handleLinkWake({ id: 'live-id', kind: 'visible' }, d)).resolves.toBeUndefined();
      expect(d.notify).not.toHaveBeenCalled();
    });
  });

  describe('askForWakeNotifications', () => {
    const asked = (outcome: 'granted' | 'askable' | 'blocked', agrees = true) => {
      const deps = {
        read: jest.fn(async () => outcome),
        confirm: jest.fn(async () => agrees),
        request: jest.fn(async () => undefined),
      };
      return { deps, run: () => askForWakeNotifications(deps) };
    };

    it('says its sentence, then raises the system dialog, while the system will still ask', async () => {
      const { deps, run } = asked('askable');
      await run();
      expect(deps.confirm).toHaveBeenCalledTimes(1);
      expect(deps.request).toHaveBeenCalledTimes(1);
    });

    it('raises nothing when the athlete declines the sentence', async () => {
      const { deps, run } = asked('askable', false);
      await run();
      expect(deps.request).not.toHaveBeenCalled();
    });

    it('asks nothing when notifications are allowed or the system has stopped asking', async () => {
      for (const outcome of ['granted', 'blocked'] as const) {
        const { deps, run } = asked(outcome);
        await run();
        expect(deps.confirm).not.toHaveBeenCalled();
        expect(deps.request).not.toHaveBeenCalled();
      }
    });
  });

  describe('the link wake notification', () => {
    const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
    const WORDS = { title: 'Open Veloq to update Laptop', body: 'It could not update for a day.' };
    const DATA = { event_type: 'LINK_WAKE', wake: 'live-id', kind: 'visible' };

    async function onPlatform(os: string, run: () => Promise<void>) {
      const original = Platform.OS;
      (Platform as { OS: string }).OS = os;
      try {
        await run();
      } finally {
        (Platform as { OS: string }).OS = original;
      }
    }

    beforeEach(() => {
      jest.clearAllMocks();
      (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
      __resetHandledResponseIds();
    });

    it('is posted under one identifier per link, so a repeat replaces it', async () => {
      await presentLinkWakeNotification(ROOM, WORDS, DATA);
      await presentLinkWakeNotification(ROOM, WORDS, DATA);
      await presentLinkWakeNotification('room-bbbbbbbbbbbbbbbbbbbbbb', WORDS, DATA);

      const identifiers = schedule.mock.calls.map(([request]) => request.identifier);
      expect(identifiers[0]).toBe(identifiers[1]);
      expect(identifiers[2]).not.toBe(identifiers[0]);
      expect(schedule.mock.calls[0][0].content).toMatchObject({
        title: WORDS.title,
        body: WORDS.body,
        data: DATA,
      });
    });

    it('names its own Android channel in the trigger and none on iOS', async () => {
      await onPlatform('android', () => presentLinkWakeNotification(ROOM, WORDS, DATA));
      expect(schedule.mock.calls[0][0].trigger).toEqual({ channelId: 'veloq-link' });

      await onPlatform('ios', () => presentLinkWakeNotification(ROOM, WORDS, DATA));
      expect(schedule.mock.calls[1][0].trigger).toBeNull();
    });

    it('posts nothing when notifications are not allowed', async () => {
      (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({
        status: 'denied',
        canAskAgain: false,
      });
      await presentLinkWakeNotification(ROOM, WORDS, DATA);
      expect(schedule).not.toHaveBeenCalled();
    });

    it('is taken out of the tray, and only link wake entries are', async () => {
      (Notifications.getPresentedNotificationsAsync as jest.Mock).mockResolvedValue([
        { request: { identifier: `link-wake-${ROOM}`, content: { data: DATA } } },
        { request: { identifier: 'activity-a1', content: { data: { activityId: 'a1' } } } },
      ]);
      await dismissLinkWakeNotifications();
      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledTimes(1);
      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(`link-wake-${ROOM}`);
    });

    it('shows no banner for a wake delivered while Veloq is in front, and shows any other', async () => {
      initialiseNotifications();
      const { handleNotification } = (Notifications.setNotificationHandler as jest.Mock).mock
        .calls[0][0];
      const entry = (data: unknown) => ({ request: { identifier: 'x', content: { data } } });

      expect(await handleNotification(entry(DATA))).toMatchObject({
        shouldShowBanner: false,
        shouldShowList: false,
      });
      expect(runLinkWake).toHaveBeenCalledWith({ id: 'live-id', kind: 'visible' });
      expect(runLinkWake).toHaveBeenCalledTimes(1);
      expect(await handleNotification(entry({ activityId: 'a1' }))).toMatchObject({
        shouldShowBanner: true,
      });
    });

    it('opens Linked devices on a tap, with no athlete signed in', () => {
      useAuthStore.setState({ athleteId: null, isAuthenticated: false, isLoading: false });
      const navigate = jest.spyOn(router, 'navigate').mockImplementation(() => undefined);
      routeFromNotificationData({ body: JSON.stringify(DATA) });
      expect(navigate).toHaveBeenCalledWith('/linked-devices');
      navigate.mockRestore();
    });
  });

  describe('a quiet wake out of front, carried out on the phone', () => {
    const { runLinkWake: run } = jest.requireActual(
      '@/features/settings/lib/deviceLink/linkWakeRuntime'
    ) as typeof import('@/features/settings/lib/deviceLink/linkWakeRuntime');
    const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
    const serveWake = remoteLink.serveWake as jest.Mock;
    const originalOS = Platform.OS;
    const originalState: string = AppState.currentState ?? 'active';
    const originalInitialise = useDebugStore.getState().initialise;

    beforeEach(() => {
      jest.clearAllMocks();
      (remote.wakeRoom as jest.Mock).mockImplementation((id: string) =>
        id === 'live-id' ? ROOM : undefined
      );
      jest.spyOn(nativeEngine, 'isEngineReady').mockReturnValue(true);
      useDebugStore.setState({ isLoaded: true });
      (AppState as { currentState: string }).currentState = 'background';
    });

    afterEach(() => {
      (Platform as { OS: string }).OS = originalOS;
      (AppState as { currentState: string }).currentState = originalState;
      (remote.wakeRoom as jest.Mock).mockImplementation(() => undefined);
      useDebugStore.setState({
        isLoaded: false,
        experimentalFeatures: {},
        initialise: originalInitialise,
      });
      jest.restoreAllMocks();
    });

    it('on Android serves the room until the push window closes and posts no notification', async () => {
      (Platform as { OS: string }).OS = 'android';
      const handedAt = Date.now() - 1_000;

      await run({ id: 'live-id', kind: 'quiet' }, handedAt);

      expect(serveWake).toHaveBeenCalledTimes(1);
      expect(serveWake).toHaveBeenCalledWith(ROOM, handedAt + WAKE_WINDOW_MS);
      expect(schedule).not.toHaveBeenCalled();
      // A wake that served a browser takes the fallback entry down.
      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith(`link-wake-${ROOM}`);
    });

    it('on Android opens the library a cold start left closed, before it looks up the room', async () => {
      (Platform as { OS: string }).OS = 'android';
      const order: string[] = [];
      jest.spyOn(nativeEngine, 'isEngineReady').mockReturnValue(false);
      jest.spyOn(nativeEngine, 'resolveRouteDbPath').mockResolvedValue('/data/files/routes.db');
      jest.spyOn(routeDbLocation, 'libraryOpenCount').mockReturnValue(0);
      jest.spyOn(FileSystem, 'getInfoAsync').mockResolvedValue({
        exists: true,
      } as Awaited<ReturnType<typeof FileSystem.getInfoAsync>>);
      const open = jest.spyOn(routeDbLocation, 'openLibraryAsync').mockImplementation(async () => {
        order.push('open');
        return true;
      });
      useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, isLoading: false });
      (remote.wakeRoom as jest.Mock).mockImplementation(() => {
        order.push('room');
        return ROOM;
      });

      await run({ id: 'live-id', kind: 'quiet' }, Date.now());

      expect(open).toHaveBeenCalledWith(expect.anything(), '/data/files/routes.db');
      expect(order).toEqual(['open', 'room']);
      expect(serveWake).toHaveBeenCalledTimes(1);
    });

    it('on Android serves nothing for a visible wake and posts its one notification', async () => {
      (Platform as { OS: string }).OS = 'android';
      await run({ id: 'live-id', kind: 'visible' }, Date.now());
      expect(serveWake).not.toHaveBeenCalled();
      expect(schedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('a quiet wake with Veloq active on Android', () => {
    const { runLinkWake: run } = jest.requireActual(
      '@/features/settings/lib/deviceLink/linkWakeRuntime'
    ) as typeof import('@/features/settings/lib/deviceLink/linkWakeRuntime');
    const serveWake = remoteLink.serveWake as jest.Mock;
    const originalOS = Platform.OS;
    const originalState: string = AppState.currentState ?? 'active';

    beforeEach(() => {
      jest.clearAllMocks();
      (Platform as { OS: string }).OS = 'android';
      (AppState as { currentState: string }).currentState = 'active';
      (remote.wakeRoom as jest.Mock).mockImplementation((id: string) =>
        id === 'live-id' ? ROOM : undefined
      );
      jest.spyOn(nativeEngine, 'isEngineReady').mockReturnValue(true);
    });

    afterEach(() => {
      (Platform as { OS: string }).OS = originalOS;
      (AppState as { currentState: string }).currentState = originalState;
      useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);
      (remote.wakeRoom as jest.Mock).mockImplementation(() => undefined);
      jest.restoreAllMocks();
    });

    it('joins the room once unlocked, and serves nothing', async () => {
      useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);

      await run({ id: 'live-id', kind: 'quiet' }, Date.now());

      expect(remoteLink.wake).toHaveBeenCalledWith(ROOM);
      expect(serveWake).not.toHaveBeenCalled();
    });

    it('serves the room read-only and never rejoins it while locked', async () => {
      useAppLock.setState({ ...initialLockState({ on: true, askAfterMs: 0 }), locked: true }, true);
      const handedAt = Date.now() - 1_000;

      await run({ id: 'live-id', kind: 'quiet' }, handedAt);

      expect(remoteLink.wake).not.toHaveBeenCalled();
      expect(serveWake).toHaveBeenCalledWith(ROOM, handedAt + WAKE_WINDOW_MS);
    });
  });

  describe('a quiet wake out of front on iPhone', () => {
    const { runLinkWake: run } = jest.requireActual(
      '@/features/settings/lib/deviceLink/linkWakeRuntime'
    ) as typeof import('@/features/settings/lib/deviceLink/linkWakeRuntime');
    const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
    const serveWake = remoteLink.serveWake as jest.Mock;
    const closeWakes = remoteLink.closeWakes as jest.Mock;
    const originalOS = Platform.OS;
    const originalState: string = AppState.currentState ?? 'active';
    const NOW = 1_800_000_000_000;

    /** Let every pending promise callback run. */
    async function settle(): Promise<void> {
      for (let i = 0; i < 20; i++) await Promise.resolve();
    }

    beforeEach(() => {
      jest.clearAllMocks();
      mockAppGroupCalls.length = 0;
      (Platform as { OS: string }).OS = 'ios';
      (AppState as { currentState: string }).currentState = 'background';
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
      // The library answers only once the engine is open for the wake.
      jest
        .spyOn(nativeEngine, 'isEngineReady')
        .mockImplementation(() => mockAppGroupCalls.includes('resume'));
      (remote.wakeRoom as jest.Mock).mockImplementation((id: string) => {
        if (!mockAppGroupCalls.includes('resume')) throw new Error('the engine is suspended');
        return id === 'live-id' ? ROOM : undefined;
      });
      useDebugStore.setState({ isLoaded: true });
      serveWake.mockImplementation(async () => {
        mockAppGroupCalls.push('serve');
        return true;
      });
    });

    afterEach(() => {
      (Platform as { OS: string }).OS = originalOS;
      (AppState as { currentState: string }).currentState = originalState;
      (remote.wakeRoom as jest.Mock).mockImplementation(() => undefined);
      useDebugStore.setState({ isLoaded: false, experimentalFeatures: {} });
      jest.restoreAllMocks();
    });

    it('serves the room inside a background task, opening the engine first and stopping it after', async () => {
      await run({ id: 'live-id', kind: 'quiet' }, NOW - 5_000);

      expect(mockAppGroupCalls).toEqual(['begin', 'resume', 'serve', 'stop', 'end']);
      expect(serveWake).toHaveBeenCalledWith(ROOM, NOW + WAKE_SERVE_MS);
      expect(mockAppGroup.endBackgroundTask).toHaveBeenCalledWith(7);
      expect(schedule).not.toHaveBeenCalled();
    });

    it('joins nothing and ends the task when the engine cannot be opened', async () => {
      mockAppGroup.resumeEngineForWake.mockImplementationOnce(() => {
        mockAppGroupCalls.push('refused');
        return false;
      });

      await run({ id: 'live-id', kind: 'quiet' }, NOW);

      expect(serveWake).not.toHaveBeenCalled();
      expect(mockAppGroupCalls).toEqual(['begin', 'refused', 'end']);
      expect(schedule).not.toHaveBeenCalled();
    });

    it('joins nothing when the system grants no background task', async () => {
      mockAppGroup.beginBackgroundTask.mockReturnValueOnce(null);

      await run({ id: 'live-id', kind: 'quiet' }, NOW);

      expect(mockAppGroup.resumeEngineForWake).not.toHaveBeenCalled();
      expect(serveWake).not.toHaveBeenCalled();
      expect(mockAppGroupCalls).toEqual([]);
    });

    it('ends the connection and stops the engine before the task ends when the system closes the window early', async () => {
      serveWake.mockImplementation(() => {
        mockAppGroupCalls.push('serve');
        return new Promise<boolean>(() => undefined);
      });
      closeWakes.mockImplementation(() => mockAppGroupCalls.push('farewell'));

      const wake = run({ id: 'live-id', kind: 'quiet' }, NOW);
      await settle();
      expect(mockAppGroupCalls).toEqual(['begin', 'resume', 'serve']);

      for (const listener of mockExpiryListeners) listener({ id: 7 });
      await wake;

      expect(mockAppGroupCalls).toEqual(['begin', 'resume', 'serve', 'farewell', 'stop', 'end']);
      expect(schedule).not.toHaveBeenCalled();
    });

    it('leaves the engine running when Veloq came to the front during the wake', async () => {
      serveWake.mockImplementation(async () => {
        mockAppGroupCalls.push('serve');
        (AppState as { currentState: string }).currentState = 'active';
        return false;
      });

      await run({ id: 'live-id', kind: 'quiet' }, NOW);

      expect(mockAppGroupCalls).toEqual(['begin', 'resume', 'serve', 'end']);
    });

    describe('with Veloq active but locked', () => {
      beforeEach(() => {
        (AppState as { currentState: string }).currentState = 'active';
        useAppLock.setState(
          { ...initialLockState({ on: true, askAfterMs: 0 }), locked: true },
          true
        );
      });

      afterEach(() => {
        useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);
      });

      it('serves the room read-only and never rejoins it', async () => {
        await run({ id: 'live-id', kind: 'quiet' }, NOW - 5_000);

        expect(remoteLink.wake).not.toHaveBeenCalled();
        expect(serveWake).toHaveBeenCalledWith(ROOM, NOW + WAKE_SERVE_MS);
      });

      it('leaves the engine running, since it is open already', async () => {
        await run({ id: 'live-id', kind: 'quiet' }, NOW - 5_000);

        expect(mockAppGroupCalls).toEqual(['begin', 'resume', 'serve', 'end']);
      });
    });
  });

  describe('openLibraryForWake', () => {
    const PATH = '/data/files/routes.db';
    function deps(overrides: Partial<WakeLibraryDeps> = {}): WakeLibraryDeps {
      return {
        ready: jest.fn(() => false),
        openedHere: jest.fn(() => 0),
        signedIn: jest.fn(async () => true),
        path: jest.fn(async () => PATH),
        exists: jest.fn(async () => true),
        open: jest.fn(async () => true),
        ...overrides,
      };
    }

    it('opens the library a cold start left closed, for a signed-in athlete', async () => {
      const d = deps();
      await expect(openLibraryForWake(d)).resolves.toBe(true);
      expect(d.open).toHaveBeenCalledWith(PATH);
    });

    it('opens nothing when the library is already open', async () => {
      const d = deps({ ready: jest.fn(() => true) });
      await expect(openLibraryForWake(d)).resolves.toBe(true);
      expect(d.open).not.toHaveBeenCalled();
    });

    it('leaves closed a library this runtime opened before, which a restore or a sign-out closed', async () => {
      const d = deps({ openedHere: jest.fn(() => 1) });
      await expect(openLibraryForWake(d)).resolves.toBe(false);
      expect(d.open).not.toHaveBeenCalled();
    });

    it('opens nothing with nobody signed in, or where no library is on disk', async () => {
      const signedOut = deps({ signedIn: jest.fn(async () => false) });
      await expect(openLibraryForWake(signedOut)).resolves.toBe(false);
      expect(signedOut.open).not.toHaveBeenCalled();

      const none = deps({ exists: jest.fn(async () => false) });
      await expect(openLibraryForWake(none)).resolves.toBe(false);
      expect(none.open).not.toHaveBeenCalled();
    });

    it('answers false when the open fails or throws', async () => {
      await expect(openLibraryForWake(deps({ open: jest.fn(async () => false) }))).resolves.toBe(
        false
      );
      await expect(
        openLibraryForWake(
          deps({
            open: jest.fn(async () => {
              throw new Error('locked');
            }),
          })
        )
      ).resolves.toBe(false);
    });
  });
});

describe('linkWakeRuntime', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 1);
    useVariant('@/features/insights', 1);
    useVariant('@/features/settings/lib/deviceLink/linkWakeRuntime', 1);
    useVariant('@/theme', 1);
    useVariant('@/features/settings/lib/deviceLink/remoteLinkSession', 1);
    useVariant('expo-modules-core', 1);
    useVariant('@/features/settings/lib/experimental', 1);
    useVariant('@/shared/native/engineSuspension', 1);
    useVariant('@/features/settings/lib/notifications/notificationService', 1);
  });

  /**
   * Scenario: two browsers are linked and the second asks the phone to wake with
   * a visible push while Veloq is out of front.
   *
   * Expected behaviour: the notification's title names the second browser, and
   * the general wording is used only when the engine names no browser for the id.
   */

  // An iPhone wake out of front runs inside the engine's wake window; the title
  // does not depend on it, so the window only runs what it is given.

  describe('a visible link wake with several browsers linked', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      (remote.listLinkedDevices as jest.Mock).mockReturnValue([
        { name: 'Studio' },
        { name: 'Laptop' },
      ]);
      (remote.wakeRoom as jest.Mock).mockImplementation((id: string) => ROOMS[id]);
      (remote.wakeName as jest.Mock).mockImplementation((id: string) => NAMES[id]);
    });

    it('names the browser the wake id belongs to', async () => {
      await runLinkWake({ id: 'second-id', kind: 'visible' });
      expect(presentLinkWakeNotification).toHaveBeenCalledTimes(1);
      const [room, words] = (presentLinkWakeNotification as jest.Mock).mock.calls[0];
      expect(room).toBe('room-two');
      expect(words.title).toContain('Laptop');
      expect(words.title).not.toContain('Studio');
    });

    it('uses the general title when the engine names no browser', async () => {
      (remote.wakeName as jest.Mock).mockReturnValue(undefined);
      await runLinkWake({ id: 'second-id', kind: 'visible' });
      const [, words] = (presentLinkWakeNotification as jest.Mock).mock.calls[0];
      expect(words.title).not.toContain('Laptop');
      expect(words.title).not.toContain('Studio');
    });
  });
});
