import * as ExpoLinking from 'expo-linking';
import { getLinkingConfig } from 'expo-router/build/getLinkingConfig';
import { Linking, Platform } from 'react-native';
import * as nativeIntent from '@/app/+native-intent';
import { redirectSystemPath } from '@/app/+native-intent';
import { FfiSourceKind, sync } from 'veloqrs';
import { useDebugStore } from '@/features/settings';
import { useAuthStore } from '@/shared/app/AuthStore';
import * as shareFile from '@/shared/native/shareFile';
import {
  forgetIntervalsLibraryMirror,
  rememberIntervalsLibrary,
} from '@/shared/storage/libraryMirror';
import { takePostEntryRoute } from '@/shared/app/postEntryRoute';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-constants', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-constants', [
    () => {
      const actual = jest.requireActual('expo-constants');
      return {
        ...actual,
        __esModule: true,
        default: {
          ...actual.default,
          executionEnvironment: actual.ExecutionEnvironment.Bare,
          expoConfig: { scheme: 'veloq' },
        },
      };
    },
    () => {
      const actual = jest.requireActual('expo-constants');
      return {
        ...actual,
        __esModule: true,
        default: {
          ...actual.default,
          expoConfig: {
            scheme: 'veloq',
            android: { package: 'com.veloq.app.dev' },
            ios: { bundleIdentifier: 'com.veloq.app.dev' },
          },
        },
      };
    },
  ])
);

const WIDGET_LINK = 'veloq://recording/Ride?from=quickstart';

function appContext() {
  const context = (key: string) => {
    if (key !== './+native-intent.ts') throw new Error(`unexpected route module ${key}`);
    return nativeIntent;
  };
  context.keys = () => ['./+native-intent.ts'];
  return context as unknown as Parameters<typeof getLinkingConfig>[1];
}

function launchUrl(): Promise<string | null | undefined> {
  const linking = getLinkingConfig(null as never, appContext(), {
    metaOnly: true,
    skipGenerated: true,
    sitemap: false,
    notFound: false,
  });
  return Promise.resolve(linking.getInitialURL?.());
}

function activityResumesAfter(ms: number, url: string | null) {
  let answer: Promise<string | null> | undefined;
  return jest.spyOn(Linking, 'getInitialURL').mockImplementation(() => {
    answer ??= new Promise((resolve) => setTimeout(() => resolve(url), ms));
    return answer as Promise<string>;
  });
}

afterAll(settleVariants);

describe('coldStartSystemLink', () => {
  beforeAll(() => {
    useVariant('expo-constants', 0);
  });

  /**
   * Scenario: the process is dead and a home-screen widget opens the app with a
   * deep link. On Android the router asks the system for the launch URL and gives
   * up after a fixed wait, so a cold start whose activity resumes late hands the
   * router its root URL, and the app opens on the Feed.
   * Expected behaviour: the launch link the router finally starts from is the
   * widget's link, armed as a quick start, however late the system answers; a
   * launch with no link still starts at the root.
   */

  /** The app directory as the router sees it: only the native intent hook matters here. */

  /** The URL the router starts from, read the way it reads it at launch. */

  /** The system answers every query for the launch intent once the activity resumes. */

  describe('the launch URL on an Android cold start', () => {
    const originalOS = Platform.OS;
    const globals = globalThis as { window?: unknown };

    beforeEach(() => {
      jest.useFakeTimers();
      Platform.OS = 'android';
      // The router reads no launch URL at all where there is no window.
      globals.window = globalThis;
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
      Platform.OS = originalOS;
      delete globals.window;
    });

    it('opens the widget link when the system answers within the router wait', async () => {
      activityResumesAfter(20, WIDGET_LINK);
      const url = launchUrl();
      await jest.advanceTimersByTimeAsync(20);
      await expect(url).resolves.toBe(WIDGET_LINK);
    });

    it('opens the widget link when the system answers after the router stopped waiting', async () => {
      activityResumesAfter(900, WIDGET_LINK);
      const url = launchUrl();
      await jest.advanceTimersByTimeAsync(900);
      await expect(url).resolves.toBe(WIDGET_LINK);
    });

    it('arms a late recording link that carried no quick-start mark', async () => {
      activityResumesAfter(900, 'veloq://recording/Run');
      const url = launchUrl();
      await jest.advanceTimersByTimeAsync(900);
      await expect(url).resolves.toBe('veloq://recording/Run?from=quickstart');
    });

    it('starts at the root when the launch carried no link', async () => {
      activityResumesAfter(20, null);
      const url = launchUrl();
      await jest.advanceTimersByTimeAsync(20);
      await expect(url).resolves.toBe(ExpoLinking.createURL('/'));
    });

    it('starts at the root, not stuck, when the system never answers', async () => {
      jest
        .spyOn(Linking, 'getInitialURL')
        .mockImplementation(() => new Promise<string>(() => undefined));
      const url = launchUrl();
      await jest.advanceTimersByTimeAsync(10_000);
      await expect(url).resolves.toBe(ExpoLinking.createURL('/'));
    });
  });
});

describe('healthPrivacyLink', () => {
  beforeAll(() => {
    useVariant('expo-constants', 0);
  });

  /**
   * Scenario: Health Connect's permission sheet and Android's permission usage
   * view open the app with an intent that carries no link. MainActivity gives
   * that intent the health data link, cold or warm, and the athlete may not be
   * signed in.
   * Expected behaviour: the link opens the health data page with nobody signed
   * in, rather than the Feed the router falls back to.
   */

  it.each([true, false])('opens the health data page from a link, initial %s', async (initial) => {
    await expect(redirectSystemPath({ path: 'veloq://health-data', initial })).resolves.toBe(
      'veloq://health-data'
    );
  });
});

describe('developerLinkDevBuild', () => {
  beforeAll(() => {
    useVariant('expo-constants', 1);
  });

  /**
   * Scenario: the test flows drive the development build from a fresh install
   * and open a developer screen by link, with the settings switch never
   * unlocked.
   * Expected behaviour: the development build opens a developer screen from a
   * link with the switch locked, and still refuses a sheet.
   */

  describe('redirectSystemPath in the development build', () => {
    beforeEach(() => useDebugStore.setState({ unlocked: false }));

    it.each(['veloq://debug', 'veloq://detection-preview'])(
      'opens %s with the switch locked',
      async (link) => {
        await expect(redirectSystemPath({ path: link, initial: false })).resolves.toBe(link);
      }
    );

    it('opens nothing from a link to a sheet', async () => {
      await expect(
        redirectSystemPath({ path: 'veloq://sheets/param-editor', initial: false })
      ).resolves.toBeNull();
    });
  });
});

describe('devSourcesLinks', () => {
  /**
   * Scenario: a flow opens the link that seeds a library of intervals.icu and
   * Garmin, then the link that rejects its session. On a release build the
   * same links arrive from anywhere, with the athlete's debug switch unlocked.
   * Expected behaviour: the development build runs each where the app is and
   * opens no screen. A release build runs neither, unlocked or not, and opens
   * nothing.
   */

  const SEED = 'veloq://dev-seed-sources?sources=intervals,garmin';
  const REJECT = 'veloq://dev-reject-session';
  const setCredentials = jest.fn(async (_apiKey: string, _athleteId: string) => undefined);

  /** The action is not awaited by the redirect, so its own steps settle here. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    jest.mocked(sync.debugSeedSources).mockClear();
    jest.mocked(sync.debugRejectSession).mockClear();
    setCredentials.mockClear();
    useAuthStore.setState({ isLoading: false, setCredentials } as never);
  });

  describe('in the development build', () => {
    beforeAll(() => {
      useVariant('expo-constants', 1);
    });
    beforeEach(() => useDebugStore.setState({ unlocked: false }));

    it('seeds both sources, signs in and opens no screen', async () => {
      await expect(redirectSystemPath({ path: SEED, initial: false })).resolves.toBeNull();
      await settle();

      expect(sync.debugSeedSources).toHaveBeenCalledWith(
        [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
        expect.any(String)
      );
      expect(setCredentials).toHaveBeenCalledTimes(1);
    });

    it('parks the session on the rejection link and opens no screen', async () => {
      await expect(redirectSystemPath({ path: REJECT, initial: false })).resolves.toBeNull();
      await settle();

      expect(sync.debugRejectSession).toHaveBeenCalledTimes(1);
      expect(sync.debugSeedSources).not.toHaveBeenCalled();
    });
  });

  describe('in a release build', () => {
    beforeAll(() => {
      useVariant('expo-constants', 0);
    });

    it.each([false, true])(
      'runs neither link and opens nothing, debug switch unlocked %s',
      async (unlocked) => {
        useDebugStore.setState({ unlocked });

        await expect(redirectSystemPath({ path: SEED, initial: false })).resolves.toBeNull();
        await expect(redirectSystemPath({ path: REJECT, initial: false })).resolves.toBeNull();
        await settle();

        expect(sync.debugSeedSources).not.toHaveBeenCalled();
        expect(sync.debugRejectSession).not.toHaveBeenCalled();
        expect(setCredentials).not.toHaveBeenCalled();
      }
    );
  });
});

describe('a file shared before any sign-in', () => {
  beforeAll(() => {
    useVariant('expo-constants', 0);
  });

  beforeEach(async () => {
    takePostEntryRoute();
    useAuthStore.setState({ isAuthenticated: false, authMethod: null, athleteId: null });
    await forgetIntervalsLibraryMirror();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const SHARE_LINK = 'veloq://expo-sharing';
  const waiting = (...uris: string[]) =>
    jest.spyOn(shareFile, 'waitingSharedFileUris').mockReturnValue(uris);

  /**
   * Scenario: a first-time athlete shares a ride file or an export archive to the app from a
   * file manager, with no account and no library.
   * Expected behaviour: the files source starts and the import screen is the destination, so the
   * share lands on its preview with no screen in between. A backup shared the same way, and any
   * share while signed in, change nothing.
   */
  it('starts the files source and opens the import screen for a ride file', async () => {
    await expect(
      redirectSystemPath({ path: 'file:///docs/Inbox/ride.fit', initial: false })
    ).resolves.toBeNull();

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'files' });
    expect(takePostEntryRoute()).toBe('/import-collection');
  });

  it('starts the files source for an archive', async () => {
    await redirectSystemPath({ path: 'file:///docs/Inbox/export.zip', initial: false });

    expect(useAuthStore.getState().authMethod).toBe('files');
  });

  it('leaves a signed-in athlete where they are', async () => {
    useAuthStore.setState({ isAuthenticated: true, authMethod: 'oauth', athleteId: 'i1' });

    await redirectSystemPath({ path: 'file:///docs/Inbox/ride.fit', initial: false });

    expect(useAuthStore.getState().authMethod).toBe('oauth');
    expect(takePostEntryRoute()).toBeNull();
  });

  it('leaves a backup file for the sign-in that restores it', async () => {
    await redirectSystemPath({ path: 'file:///docs/Inbox/library.veloq', initial: false });

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(takePostEntryRoute()).toBeNull();
  });

  it('leaves a share of one backup for the sign-in that restores it', async () => {
    waiting('file:///group/shared-into/a1/veloq.sealed');

    await redirectSystemPath({ path: SHARE_LINK, initial: false });

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(takePostEntryRoute()).toBeNull();
  });

  it('starts nothing for a share with no file waiting', async () => {
    waiting();

    await redirectSystemPath({ path: SHARE_LINK, initial: false });

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(takePostEntryRoute()).toBeNull();
  });

  it('starts nothing for a share whose waiting files cannot be read', async () => {
    jest.spyOn(shareFile, 'waitingSharedFileUris').mockReturnValue(null);

    await redirectSystemPath({ path: SHARE_LINK, initial: false });

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('still starts the files source for a share holding a ride file', async () => {
    waiting('file:///group/shared-into/a1/ride.fit');

    await redirectSystemPath({ path: SHARE_LINK, initial: false });

    expect(useAuthStore.getState().authMethod).toBe('files');
    expect(takePostEntryRoute()).toBe('/import-collection');
  });

  it('leaves a ride file for the sign-in when an intervals.icu library is kept on the device', async () => {
    await rememberIntervalsLibrary(true);

    await redirectSystemPath({ path: 'file:///docs/Inbox/ride.fit', initial: false });

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null });
    expect(takePostEntryRoute()).toBeNull();
  });
});
