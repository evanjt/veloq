import * as ExpoLinking from 'expo-linking';
import { getLinkingConfig } from 'expo-router/build/getLinkingConfig';
import { Linking, Platform } from 'react-native';
import * as nativeIntent from '@/app/+native-intent';
import { redirectSystemPath } from '@/app/+native-intent';
import { useDebugStore } from '@/features/settings';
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
