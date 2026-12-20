import {
  extractPushPayload,
  linkWakeOf,
  tapTargetFromPushData,
} from '@/features/insights/lib/pushPayload';
import { isForSignedInAthlete, openableSystemPath } from '@/shared/app/entryRoutes';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import { waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { redirectSystemPath } from '@/app/+native-intent';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useDebugStore } from '@/features/settings';
import { fitnessEntryFromParams, fitnessPlaceOf } from '@/shared/app/fitnessEntry';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import {
  presentActivityNotification,
  routeFromNotificationData,
  setupNotificationResponseHandler,
  handleInitialNotificationResponse,
  __resetHandledResponseIds,
} from '@/features/settings/lib/notifications/notificationService';
import { armSystemRecordingPath } from '@/features/recording/lib/armCountdown';
import { SCREEN_HEADERS } from '@/shared/app/screenHeaders';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-notifications', [
    () => jest.requireActual('expo-notifications'),
    () => ({
      ...jest.requireActual('expo-notifications'),
      scheduleNotificationAsync: jest.fn().mockResolvedValue('id'),
      dismissNotificationAsync: jest.fn().mockResolvedValue(undefined),
      setNotificationHandler: jest.fn(),
      setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
      AndroidImportance: { DEFAULT: 3, LOW: 2 },
      getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      addNotificationResponseReceivedListener: jest.fn().mockReturnValue({ remove: jest.fn() }),
      getLastNotificationResponseAsync: jest.fn(),
    }),
  ])
);

jest.mock('@/features/insights', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/insights', [
    () => jest.requireActual('@/features/insights'),
    () => jest.requireActual('@/features/insights/lib/pushPayload'),
  ])
);

jest.mock('@/theme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/theme', [
    () => jest.requireActual('@/theme'),
    () => ({
      nativeColours: { notificationAccent: '#2F6699' },
    }),
  ])
);

const WORKER_PAYLOAD = {
  event_type: 'ACTIVITY_UPLOADED',
  athlete_id: 'i12345',
  activity_id: 'a99',
};

const ATHLETE = 'i12345';

function signIn(athleteId: string | null) {
  useAuthStore.setState({ athleteId, isAuthenticated: athleteId !== null, isLoading: false });
}

const TAP = {
  activityId: 'i999',
  route: '/activity/i999',
  event_type: 'activity',
  activity_id: 'i999',
  athlete_id: ATHLETE,
};

async function presented(present: () => Promise<void>): Promise<unknown> {
  const calls = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls;
  await present();
  return calls[calls.length - 1][0].content.data;
}

const SHAPES: [string, Record<string, unknown>][] = [
  ['flat', { ...TAP }],
  ['dataString', { dataString: JSON.stringify(TAP) }],
  ['body', { body: JSON.stringify(TAP) }],
  ['nested', { data: { ...TAP } }],
];

afterAll(settleVariants);

describe('pushPayload', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 0);
    useVariant('@/features/insights', 0);
    useVariant('@/theme', 0);
  });

  describe('extractPushPayload', () => {
    it('reads the dataString shape (iOS JSON string wrap)', () => {
      const result = extractPushPayload({ data: { dataString: JSON.stringify(WORKER_PAYLOAD) } });
      expect(result.eventType).toBe('ACTIVITY_UPLOADED');
      expect(result.activityId).toBe('a99');
      expect(result.athleteId).toBe('i12345');
      expect(result.sourceShape).toBe('dataString');
    });

    it('reads the body shape (Android FCM JSON string wrap)', () => {
      const result = extractPushPayload({ data: { body: JSON.stringify(WORKER_PAYLOAD) } });
      expect(result.eventType).toBe('ACTIVITY_UPLOADED');
      expect(result.activityId).toBe('a99');
      expect(result.athleteId).toBe('i12345');
      expect(result.sourceShape).toBe('body');
    });

    it('reads a flat data object (the shape the worker sends)', () => {
      const result = extractPushPayload({ data: WORKER_PAYLOAD });
      expect(result.eventType).toBe('ACTIVITY_UPLOADED');
      expect(result.activityId).toBe('a99');
      expect(result.athleteId).toBe('i12345');
      expect(result.sourceShape).toBe('flat');
    });

    it('reads a nested data.data object', () => {
      const result = extractPushPayload({ data: { data: WORKER_PAYLOAD } });
      expect(result.eventType).toBe('ACTIVITY_UPLOADED');
      expect(result.athleteId).toBe('i12345');
      expect(result.sourceShape).toBe('nested');
    });

    it('prefers dataString over other shapes when several are present', () => {
      const result = extractPushPayload({
        data: {
          dataString: JSON.stringify({ ...WORKER_PAYLOAD, activity_id: 'from-string' }),
          event_type: 'WELLNESS_UPDATED',
        },
      });
      expect(result.activityId).toBe('from-string');
      expect(result.sourceShape).toBe('dataString');
    });

    vaultIt('falls through garbage JSON in dataString to the flat shape', () => {
      const result = extractPushPayload({ data: { dataString: '{not json', ...WORKER_PAYLOAD } });
      expect(result.eventType).toBe('ACTIVITY_UPLOADED');
      expect(result.sourceShape).toBe('flat');
    });

    vaultIt('tolerates a null activity_id (non-activity events)', () => {
      const result = extractPushPayload({
        data: { event_type: 'WELLNESS_UPDATED', athlete_id: 'i1', activity_id: null },
      });
      expect(result.eventType).toBe('WELLNESS_UPDATED');
      expect(result.activityId).toBeUndefined();
      expect(result.sourceShape).toBe('flat');
    });

    it('stringifies a numeric activity_id', () => {
      const result = extractPushPayload({
        data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 123 },
      });
      expect(result.activityId).toBe('123');
    });

    // The shape a visible tray push arrives in, which reaches the task only
    // while the app is in the foreground.
    it('returns none when there is no event_type anywhere', () => {
      const result = extractPushPayload({ notification: { title: 'Activity Recorded' } });
      expect(result.eventType).toBeUndefined();
      expect(result.sourceShape).toBe('none');
      expect(result.rawKeys).toEqual(['notification']);
    });

    vaultIt('never throws on undefined, null, or primitive input', () => {
      for (const input of [undefined, null, 42, 'string', []]) {
        const result = extractPushPayload(input);
        expect(result.sourceShape).toBe('none');
        expect(result.eventType).toBeUndefined();
      }
    });
  });

  describe('a link wake push', () => {
    const WAKE = { event_type: 'LINK_WAKE', wake: 'wake-id-1', kind: 'visible' };

    it('reads the wake id and its kind in every wrapping, with no athlete', () => {
      for (const data of [
        { dataString: JSON.stringify(WAKE) },
        { body: JSON.stringify(WAKE) },
        WAKE,
        { data: WAKE },
      ]) {
        const result = extractPushPayload({ data });
        expect(result.eventType).toBe('LINK_WAKE');
        expect(result.athleteId).toBeUndefined();
        expect(result.wake).toEqual({ id: 'wake-id-1', kind: 'visible' });
      }
    });

    it('is quiet when it names no kind or one it does not know', () => {
      for (const kind of [undefined, 'loud', 3]) {
        const { wake } = extractPushPayload({ data: { ...WAKE, kind } });
        expect(wake).toEqual({ id: 'wake-id-1', kind: 'quiet' });
      }
    });

    vaultIt('carries no wake when the id is missing or the event is another', () => {
      expect(
        extractPushPayload({ data: { event_type: 'LINK_WAKE', kind: 'visible' } }).wake
      ).toBeUndefined();
      expect(
        extractPushPayload({ data: { event_type: 'LINK_WAKE', wake: '' } }).wake
      ).toBeUndefined();
      expect(
        extractPushPayload({ data: { event_type: 'WELLNESS_UPDATED', wake: 'x' } }).wake
      ).toBeUndefined();
    });

    it('is read from a notification response the same way, for the tap', () => {
      expect(linkWakeOf({ body: JSON.stringify(WAKE) })).toEqual({
        id: 'wake-id-1',
        kind: 'visible',
      });
      expect(linkWakeOf({ activityId: 'a1' })).toBeNull();
      expect(linkWakeOf(undefined)).toBeNull();
    });

    it('names no tap target of its own, so a tap is routed by the wake handler', () => {
      expect(tapTargetFromPushData(WAKE)).toBeNull();
    });
  });
});

describe('activityLinkAthlete', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 0);
    useVariant('@/features/insights', 0);
    useVariant('@/theme', 0);
  });

  /**
   * Scenario: the native Android poster opens an activity by deep link
   * rather than through the tap handler, so a tray entry of athlete A's that
   * survives a wipe (the dismissal is best-effort) would open A's activity in
   * athlete B's library.
   *
   * Expected behaviour: the link names its athlete, and the app opens it only
   * for the athlete signed in now, through the same check a tapped entry passes.
   * An activity link that names another athlete opens the app where it is. A link
   * naming no athlete is one the app or a widget made itself and passes. A link
   * to the retired summary route opens the same check against the activity, and
   * one to the retired health tab opens fitness with its query.
   * A link to a route the app publishes as an entry passes through untouched;
   * a link to a sheet, the recording review, the login screen or anything else
   * opens nothing, and the developer screens open only for a developer.
   */

  describe('isForSignedInAthlete', () => {
    it('holds only when the entry names the athlete signed in now', () => {
      expect(isForSignedInAthlete(ATHLETE, ATHLETE)).toBe(true);
      expect(isForSignedInAthlete(ATHLETE, 'i777')).toBe(false);
      expect(isForSignedInAthlete(undefined, ATHLETE)).toBe(false);
    });

    it('refuses every entry while signed out, whatever form the absence takes', () => {
      expect(isForSignedInAthlete(ATHLETE, null)).toBe(false);
      expect(isForSignedInAthlete(undefined, null)).toBe(false);
      expect(isForSignedInAthlete(undefined, undefined)).toBe(false);
      expect(isForSignedInAthlete(undefined, '')).toBe(false);
    });
  });

  describe('openableSystemPath', () => {
    it('opens a activity link that names the athlete signed in', () => {
      const link = `veloq://activity/i999?athlete=${ATHLETE}`;
      expect(openableSystemPath(link, ATHLETE)).toBe(link);
    });

    it.each([
      ['another athlete', 'veloq://activity/i999?athlete=i777'],
      ['an empty athlete', 'veloq://activity/i999?athlete='],
      ['three slashes', 'veloq:///activity/i999?athlete=i777'],
      ['a path alone', '/activity/i999?athlete=i777'],
      ['another parameter first', 'veloq://activity/i999?from=tray&athlete=i777'],
    ])('opens nothing from a activity link naming %s', (_name, link) => {
      expect(openableSystemPath(link, ATHLETE)).toBeNull();
    });

    it('opens nothing from an activity link naming an athlete while signed out', () => {
      expect(openableSystemPath(`veloq://activity/i999?athlete=${ATHLETE}`, null)).toBeNull();
    });

    it('opens a link to an activity that names no athlete, signed in or not', () => {
      expect(openableSystemPath('veloq://activity/i999', ATHLETE)).toBe('veloq://activity/i999');
      expect(openableSystemPath('veloq://activity/i999', null)).toBe('veloq://activity/i999');
    });

    vaultIt(
      'sends a link from the retired summary route to the activity, under the same check',
      () => {
        expect(openableSystemPath(`veloq://summary/i999?athlete=${ATHLETE}`, ATHLETE)).toBe(
          '/activity/i999'
        );
        expect(openableSystemPath('veloq://summary/i999?athlete=i777', ATHLETE)).toBeNull();
        expect(openableSystemPath('veloq://summary/i999', ATHLETE)).toBeNull();
      }
    );

    vaultIt('reads an athlete id the poster encoded', () => {
      expect(openableSystemPath('veloq://activity/i999?athlete=i%31%32', 'i12')).toBe(
        'veloq://activity/i999?athlete=i%31%32'
      );
    });

    vaultIt.each([
      ['veloq://training', '/fitness?tab=calendar'],
      ['veloq:///training/', '/fitness?tab=calendar'],
      ['veloq://training?chart=week', '/fitness?chart=week&tab=calendar'],
      ['veloq://training?chart=hrv#top', '/fitness?chart=hrv&tab=calendar'],
      ['/training?chart=weight', '/fitness?chart=weight&tab=calendar'],
      ['exp://192.0.2.1:8081/--/training?chart=rhr', '/fitness?chart=rhr&tab=calendar'],
    ])('sends %s from the retired health tab to fitness, query and all', (link, opened) => {
      expect(openableSystemPath(link, ATHLETE)).toBe(opened);
      expect(openableSystemPath(link, null)).toBe(opened);
    });

    vaultIt('lands a bare retired health link on the calendar place', () => {
      const opened = openableSystemPath('veloq://training', ATHLETE) ?? '';
      const entry = fitnessEntryFromParams(
        Object.fromEntries(new URLSearchParams(opened.split('?')[1] ?? ''))
      );

      expect(opened.split('?')[0]).toBe('/fitness');
      expect(fitnessPlaceOf(entry)).toBe('calendar');
    });

    vaultIt('lands a retired health link to a wellness chart on the place that draws it', () => {
      const opened = openableSystemPath('veloq://training?chart=hrv', ATHLETE) ?? '';
      const entry = fitnessEntryFromParams(
        Object.fromEntries(new URLSearchParams(opened.split('?')[1] ?? ''))
      );

      expect(entry.chart).toBe('hrv');
      expect(fitnessPlaceOf(entry)).toBe('fitness');
    });

    vaultIt('keeps a place the retired link already named', () => {
      expect(openableSystemPath('veloq://training?tab=trends', ATHLETE)).toBe(
        '/fitness?tab=trends'
      );
    });

    vaultIt('opens nothing below the retired health tab', () => {
      expect(openableSystemPath('veloq://training/extra', ATHLETE)).toBeNull();
    });

    /** Every link a widget, a notification, the app or a test flow opens from outside. */
    const PUBLISHED = [
      'veloq://',
      'veloq:///',
      'veloq://fitness',
      'veloq://insights',
      'veloq://insights?tab=strength&period=1m',
      'veloq://insights?tab=sections',
      'veloq://map',
      'veloq://map?activity=demo-test-0',
      'veloq://map?section=s_47075_-6084',
      'veloq://activity/demo-test-0',
      'veloq://activity/demo-test-0?tab=sections',
      'veloq://record',
      'veloq://recording/Ride?from=quickstart',
      'veloq://recordings',
      'veloq://recordings/r1',
      'veloq://route/r1',
      'veloq://routes',
      'veloq://section/s1',
      'veloq://section/history/s1',
      'veloq://section/laps/s1',
      'veloq://oauth/callback?code=c1&state=s1',
      'veloq://settings',
      'veloq:///settings',
      'veloq://account',
      'veloq://about',
      'veloq://display-settings',
      'veloq://cache-settings',
      'veloq://summary-card-settings',
      'veloq://notification-settings',
      'veloq://backup-settings',
      '/section/s1',
      'exp://192.0.2.1:8081/--/activity/demo-test-0',
    ];

    vaultIt.each(PUBLISHED)('passes %s through untouched, signed in or not', (link) => {
      expect(openableSystemPath(link, ATHLETE)).toBe(link);
      expect(openableSystemPath(link, null)).toBe(link);
    });

    vaultIt.each([
      'veloq://sheets/param-editor',
      'veloq://sheets/smoothing?x=1',
      'veloq:///sheets/insight',
      '/sheets/stat-detail',
      'veloq://recording/review',
      'veloq://recording/review?from=quickstart',
      'veloq://login',
      'veloq://debug',
      'veloq://debug/expire-session',
      'veloq://detection-preview',
      'veloq://route-grouping-preview',
      'veloq://no-such-screen',
      'veloq://settings/extra',
      'veloq://activity',
      'veloq://activity/a1/extra',
      'exp://192.0.2.1:8081/--/sheets/param-editor',
    ])('opens nothing from %s', (link) => {
      expect(openableSystemPath(link, ATHLETE)).toBeNull();
      expect(openableSystemPath(link, null)).toBeNull();
    });

    vaultIt.each(['veloq://debug', 'veloq://detection-preview', 'veloq://route-grouping-preview'])(
      'opens the developer screen %s only for a developer',
      (link) => {
        expect(openableSystemPath(link, ATHLETE, false)).toBeNull();
        expect(openableSystemPath(link, ATHLETE, true)).toBe(link);
        expect(openableSystemPath(link, null, true)).toBe(link);
      }
    );

    vaultIt('opens the linked-devices invitation link for every athlete', () => {
      const link = 'veloq://linked-devices?code=%7B%22k%22%3A1%7D';
      expect(openableSystemPath(link, ATHLETE, false)).toBe(link);
      expect(openableSystemPath(link, null, false)).toBe(link);
    });

    vaultIt('opens the dev gallery capture link only for a developer', () => {
      const link = 'veloq://dev-gallery?capture=1';
      expect(openableSystemPath(link, ATHLETE, false)).toBeNull();
      expect(openableSystemPath(link, ATHLETE, true)).toBe(link);
    });

    /**
     * Every route a screen header names, other than the sheets and the tab
     * groups, and the class it has as a link: an entry a link opens, a
     * developer screen, or reached only from inside the app. A route added to
     * SCREEN_HEADERS has to be placed here, so the allow list cannot miss it.
     */
    const ROUTE_LINK_CLASS: Record<string, 'entry' | 'developer' | 'in-app'> = {
      login: 'in-app',
      'oauth/callback': 'entry',
      'recording/[type]': 'entry',
      routes: 'entry',
      'activity/[id]': 'entry',
      'exercise/[category]': 'in-app',
      'route/[id]': 'entry',
      'section/[id]': 'entry',
      'activity/zones/[id]': 'in-app',
      'section/laps/[id]': 'entry',
      'section/history/[id]': 'entry',
      about: 'entry',
      account: 'entry',
      'athlete-thresholds': 'in-app',
      'background-jobs': 'in-app',
      'backup-destinations': 'in-app',
      'backup-export': 'in-app',
      'backup-history': 'in-app',
      'backup-restore': 'in-app',
      'backup-settings': 'entry',
      'best-efforts': 'in-app',
      'cache-settings': 'entry',
      debug: 'developer',
      'dev-gallery': 'developer',
      'detection-preview': 'developer',
      'detection-settings': 'in-app',
      'display-settings': 'entry',
      experimental: 'in-app',
      sources: 'in-app',
      'source/[kind]': 'in-app',
      'strength-equipment': 'in-app',
      'garmin-connector': 'in-app',
      'import-collection': 'in-app',
      licenses: 'in-app',
      'linked-devices': 'entry',
      'linked-devices/[id]': 'in-app',
      'map-settings': 'in-app',
      'map-overrides': 'in-app',
      'named-corridors': 'in-app',
      'notification-settings': 'entry',
      record: 'entry',
      'recovery-key': 'in-app',
      'recording-data-fields': 'entry',
      'recording-settings': 'in-app',
      'route-grouping-preview': 'developer',
      'recording/review': 'in-app',
      'recordings/[id]': 'entry',
      'recordings/index': 'entry',
      'sensor-settings': 'in-app',
      'summary-card-settings': 'entry',
    };

    vaultIt('classes every route the screen headers name', () => {
      const routes = Object.keys(SCREEN_HEADERS).filter(
        (name) => !name.startsWith('sheets/') && !/^\(.*\)$/.test(name)
      );
      expect(routes.filter((name) => !(name in ROUTE_LINK_CLASS))).toEqual([]);
      expect(Object.keys(ROUTE_LINK_CLASS).filter((name) => !routes.includes(name))).toEqual([]);
    });

    vaultIt.each(Object.entries(ROUTE_LINK_CLASS))(
      'opens the route %s as a link when it is classed %s',
      (name, linkClass) => {
        const link = `veloq://${name.replace(/\[[^\]]+\]/g, 'x1').replace(/\/index$/, '')}`;
        if (linkClass === 'entry') {
          expect(openableSystemPath(link, ATHLETE)).toBe(link);
          expect(openableSystemPath(link, null)).toBe(link);
        } else if (linkClass === 'developer') {
          expect(openableSystemPath(link, ATHLETE, false)).toBeNull();
          expect(openableSystemPath(link, ATHLETE, true)).toBe(link);
        } else {
          expect(openableSystemPath(link, ATHLETE, false)).toBeNull();
          expect(openableSystemPath(link, ATHLETE, true)).toBeNull();
        }
      }
    );

    vaultIt('refuses a sheet and the recording review to a developer too', () => {
      expect(openableSystemPath('veloq://sheets/param-editor', ATHLETE, true)).toBeNull();
      expect(openableSystemPath('veloq://recording/review', ATHLETE, true)).toBeNull();
    });
  });

  describe('redirectSystemPath', () => {
    afterEach(() => {
      signIn(null);
      jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    });

    /** A cold start whose credential is still in the keychain, not yet in memory. */
    function credentialNotYetRead() {
      useAuthStore.setState({ athleteId: null, isAuthenticated: false, isLoading: true });
      const keychain: Record<string, string> = {
        intervals_athlete_id: ATHLETE,
        intervals_access_token: 'oauth-token',
      };
      jest
        .mocked(SecureStore.getItemAsync)
        .mockImplementation(async (key: string) => keychain[key] ?? null);
    }

    it("opens the athlete's own native entry from a cold start before the credential is read", async () => {
      credentialNotYetRead();
      const link = `veloq://activity/i999?athlete=${ATHLETE}`;
      await expect(redirectSystemPath({ path: link, initial: true })).resolves.toBe(link);
    });

    it("opens nothing from another athlete's native entry before the credential is read", async () => {
      credentialNotYetRead();
      const link = 'veloq://activity/i999?athlete=i777';
      await expect(redirectSystemPath({ path: link, initial: true })).resolves.toBeNull();
    });

    it('opens the native entry for the athlete it was posted for', async () => {
      signIn(ATHLETE);
      const link = `veloq://activity/i999?athlete=${ATHLETE}`;
      await expect(redirectSystemPath({ path: link, initial: true })).resolves.toBe(link);
      await expect(redirectSystemPath({ path: link, initial: false })).resolves.toBe(link);
    });

    it("opens nothing from the previous athlete's native entry, cold or warm", async () => {
      signIn('i777');
      const link = `veloq://activity/i999?athlete=${ATHLETE}`;
      await expect(redirectSystemPath({ path: link, initial: true })).resolves.toBeNull();
      await expect(redirectSystemPath({ path: link, initial: false })).resolves.toBeNull();
    });

    vaultIt('leaves every other published deep link alone', async () => {
      signIn(null);
      await expect(
        redirectSystemPath({ path: 'veloq://activity/demo-test-0', initial: true })
      ).resolves.toBe('veloq://activity/demo-test-0');
    });

    vaultIt('opens nothing from a link to a sheet, cold or warm', async () => {
      signIn(ATHLETE);
      const link = 'veloq://sheets/param-editor';
      await expect(redirectSystemPath({ path: link, initial: true })).resolves.toBeNull();
      await expect(redirectSystemPath({ path: link, initial: false })).resolves.toBeNull();
    });

    vaultIt('opens the developer screen once the athlete unlocked it', async () => {
      signIn(ATHLETE);
      useDebugStore.setState({ unlocked: false });
      await expect(
        redirectSystemPath({ path: 'veloq://debug', initial: false })
      ).resolves.toBeNull();
      useDebugStore.setState({ unlocked: true });
      await expect(redirectSystemPath({ path: 'veloq://debug', initial: false })).resolves.toBe(
        'veloq://debug'
      );
      useDebugStore.setState({ unlocked: false });
    });
  });

  describe('a backup file opened into the app', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    it.each([
      'file:///docs/Inbox/backup.zip',
      'content://com.android.providers.downloads.documents/document/42',
    ])('opens no screen for %s, and copies it for the restore', async (link) => {
      // Signed out, nothing waits for the engine, so the restore starts at once.
      signIn(null);
      const copy = jest.spyOn(FileSystem, 'copyAsync').mockResolvedValue(undefined);
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
        buttons?.find((button) => button.style === 'cancel')?.onPress?.();
      });
      await expect(redirectSystemPath({ path: link, initial: false })).resolves.toBeNull();
      await waitFor(() =>
        expect(copy).toHaveBeenCalledWith(expect.objectContaining({ from: link }))
      );
    });
  });
});

describe('pushTapRouting', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 1);
    useVariant('@/features/insights', 1);
    useVariant('@/theme', 1);
  });

  /**
   * Scenario: the athlete taps a new-activity push. The routing data is on the
   * wire (`worker.ts` puts `activityId` and `route` on the visible push), but the
   * shape it arrives in varies by platform: iOS wraps it as a JSON string under
   * `dataString`, Android FCM data messages arrive under `body`, and some paths
   * deliver it flat or nested.
   *
   * Expected behaviour: the tap path reads all four, the same normalisation the
   * background task already uses, so a wrapped payload is not a dead tap
   *. Both entry points feed one function, so the cold-start and live
   * paths cannot disagree.
   *
   * A tray entry can outlive the library it came from: a wipe dismisses the
   * tray, but a dismissal can fail, and a push for the previous athlete can still
   * arrive before their token is unregistered. Every entry names its athlete,
   * the server's in `athlete_id` and the app's own stamped when it is presented,
   * and a tap routes only for the athlete signed in now.
   */

  /** The data the tray holds for a notification this build presents. */

  /** The same payload as each platform delivers it. */

  describe('tapTargetFromPushData', () => {
    it.each(SHAPES)('routes the %s shape to the activity detail', (_name, data) => {
      expect(tapTargetFromPushData(data)).toEqual({ path: '/activity/i999', mode: 'push' });
    });

    it('routes a section payload to the section', () => {
      expect(tapTargetFromPushData({ sectionId: 'sec_1' })).toEqual({
        path: '/section/sec_1',
        mode: 'push',
      });
    });

    /// A bare route navigates rather than pushes, so a route that targets a
    /// mounted tab switches to it instead of stacking a duplicate.
    it('navigates for a payload that carries only a route', () => {
      expect(tapTargetFromPushData({ route: '/insights' })).toEqual({
        path: '/insights',
        mode: 'navigate',
      });
    });

    vaultIt('finds a wrapped route with no id', () => {
      expect(tapTargetFromPushData({ dataString: JSON.stringify({ route: '/insights' }) })).toEqual(
        {
          path: '/insights',
          mode: 'navigate',
        }
      );
    });

    /// The push arrives under the server's id, and a ride an uploaded
    /// recording or a health session already held is stored under that row's
    /// key. The native handler writes the key beside the id, and a tap on the
    /// id alone would open a screen with nothing behind it.
    it('opens the library key the native handler wrote ahead of the push id', () => {
      const data = {
        activityId: 'i456',
        route: '/activity/i456',
        activity_id: 'i456',
        activityKey: 'local-recording-r1',
      };
      expect(tapTargetFromPushData(data)).toEqual({
        path: '/activity/local-recording-r1',
        mode: 'push',
      });
      expect(tapTargetFromPushData({ body: JSON.stringify(data) })).toEqual({
        path: '/activity/local-recording-r1',
        mode: 'push',
      });
    });

    it('reads the worker snake_case id as well as the tap camelCase one', () => {
      expect(tapTargetFromPushData({ activity_id: 'i7' })).toEqual({
        path: '/activity/i7',
        mode: 'push',
      });
    });

    it.each([
      ['nothing at all', undefined],
      ['an empty object', {}],
      ['a string', 'not a payload'],
      ['unparseable JSON', { dataString: '{' }],
      ['a payload with no routing fields', { title: 'hello' }],
    ])('goes nowhere for %s', (_name, data) => {
      expect(tapTargetFromPushData(data)).toBeNull();
    });
  });

  describe('routeFromNotificationData', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      signIn(ATHLETE);
    });

    it('opens an insight card through every notification payload shape', () => {
      const route = `/insights?tab=insights&insightId=${encodeURIComponent('hrv_trend-a&b')}`;
      const data = { route, insightId: 'hrv_trend-a&b', athleteId: ATHLETE };
      const shapes = [
        data,
        { dataString: JSON.stringify(data) },
        { body: JSON.stringify(data) },
        { data },
      ];

      for (const shape of shapes) {
        routeFromNotificationData(shape);
      }

      expect(router.navigate).toHaveBeenCalledTimes(shapes.length);
      expect(router.navigate).toHaveBeenCalledWith(route);
    });

    it('keeps section records linked to their section', () => {
      routeFromNotificationData({ route: '/insights', sectionId: 'sec_1', athleteId: ATHLETE });
      expect(router.push).toHaveBeenCalledWith('/section/sec_1');
    });

    it("opens the app's own activity entry for the athlete it was presented to", async () => {
      const data = await presented(() =>
        presentActivityNotification('i999', 'Morning Ride', 'A section PR', {
          route: '/activity/i999',
          activityId: 'i999',
        })
      );

      routeFromNotificationData(data);

      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('opens nothing from an entry presented to the athlete before a wipe', async () => {
      const activity = await presented(() =>
        presentActivityNotification('i999', 'Morning Ride', 'A section PR', {
          route: '/activity/i999',
          activityId: 'i999',
        })
      );
      const insight = { route: '/insights', sectionId: 's1', athleteId: ATHLETE };
      signIn('i777');

      for (const data of [activity, insight]) {
        routeFromNotificationData(data);
      }

      expect(router.push).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    });

    it.each(SHAPES)("opens nothing from another athlete's %s push", (_name, data) => {
      signIn('i777');
      routeFromNotificationData(data);
      expect(router.push).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    });

    it('opens nothing while signed out', () => {
      signIn(null);
      routeFromNotificationData({ ...TAP });
      expect(router.push).not.toHaveBeenCalled();
    });

    it('opens nothing from an entry that names no athlete', () => {
      const { athlete_id: _athlete, ...unnamed } = TAP;
      routeFromNotificationData(unnamed);
      routeFromNotificationData({ route: '/insights' });
      expect(router.push).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    vaultIt('opens nothing while signed out from an entry that names no athlete', () => {
      signIn(null);
      const { athlete_id: _athlete, ...unnamed } = TAP;
      routeFromNotificationData(unnamed);
      routeFromNotificationData({ route: '/insights' });
      expect(router.push).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    });

    vaultIt.each(SHAPES)('navigates on the %s shape', (_name, data) => {
      routeFromNotificationData(data);
      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('pushes over the stack it finds rather than replacing it', () => {
      routeFromNotificationData({ ...TAP });
      expect(router.replace).not.toHaveBeenCalled();
      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('does not throw or navigate on a payload it cannot read', () => {
      expect(() => routeFromNotificationData({ title: 'hello' })).not.toThrow();
      expect(router.push).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
    });
  });

  describe('the two tap entry points', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      __resetHandledResponseIds();
      signIn(ATHLETE);
    });

    const response = (identifier: string, data: unknown, date = 0) => ({
      notification: { date, request: { identifier, content: { data } } },
    });

    vaultIt('agree on a wrapped payload, whichever one sees it first', async () => {
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(
        response('n1', { dataString: JSON.stringify(TAP) })
      );
      await handleInitialNotificationResponse();

      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('pushes a cold-start tap over the tab group the root layout seats', async () => {
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(
        response('n9', { dataString: JSON.stringify(TAP) })
      );

      await handleInitialNotificationResponse();

      expect(router.replace).not.toHaveBeenCalled();
      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('routes once when the same tap reaches both paths', async () => {
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(
        response('n1', { dataString: JSON.stringify(TAP) })
      );
      await handleInitialNotificationResponse();

      setupNotificationResponseHandler();
      const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock
        .calls[0][0];
      listener(response('n1', { dataString: JSON.stringify(TAP) }));

      expect(router.push).toHaveBeenCalledTimes(1);
    });

    /** Lets the live listener's credential read settle before the assertion. */
    const settle = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };

    it('routes a live tap once the credential is read', async () => {
      setupNotificationResponseHandler();
      const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock
        .calls[0][0];
      listener(response('n3', { body: JSON.stringify(TAP) }));
      await settle();

      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('routes each tap on a notification re-posted under the same identifier', async () => {
      setupNotificationResponseHandler();
      const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock
        .calls[0][0];
      const data = { dataString: JSON.stringify(TAP) };

      listener(response('activity-i999', data, 1_000));
      await settle();
      listener(response('activity-i999', data, 2_000));
      await settle();

      expect(router.push).toHaveBeenCalledTimes(2);
    });

    it('routes a live tap on a re-posted notification after its cold-start tap', async () => {
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(
        response('activity-i999', { dataString: JSON.stringify(TAP) }, 1_000)
      );
      await handleInitialNotificationResponse();

      setupNotificationResponseHandler();
      const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock
        .calls[0][0];
      listener(response('activity-i999', { dataString: JSON.stringify(TAP) }, 2_000));
      await settle();

      expect(router.push).toHaveBeenCalledTimes(2);
    });

    /** A launch whose credential is still in the keychain, not yet in memory. */
    function credentialNotYetRead() {
      useAuthStore.setState({ athleteId: null, isAuthenticated: false, isLoading: true });
      const keychain: Record<string, string> = {
        intervals_athlete_id: ATHLETE,
        intervals_access_token: 'oauth-token',
      };
      jest
        .mocked(SecureStore.getItemAsync)
        .mockImplementation(async (key: string) => keychain[key] ?? null);
    }

    afterEach(() => {
      jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    });

    it('routes a cold tap that arrives before the credential is read', async () => {
      credentialNotYetRead();
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(
        response('n4', { dataString: JSON.stringify(TAP) })
      );

      await handleInitialNotificationResponse();

      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it('routes a live tap that arrives before the credential is read', async () => {
      credentialNotYetRead();
      setupNotificationResponseHandler();
      const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock
        .calls[0][0];

      listener(response('n5', { body: JSON.stringify(TAP) }));
      await useAuthStore.getState().initialise();
      await settle();

      expect(router.push).toHaveBeenCalledWith('/activity/i999');
    });

    it("route nowhere for another athlete's tap on either path", async () => {
      signIn('i777');
      (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(
        response('n1', { dataString: JSON.stringify(TAP) })
      );
      await handleInitialNotificationResponse();
      setupNotificationResponseHandler();
      const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock
        .calls[0][0];
      listener(response('n2', { body: JSON.stringify(TAP) }));
      await settle();

      expect(router.push).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    });
  });
});

describe('recordingSystemEntry', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 0);
    useVariant('@/features/insights', 0);
    useVariant('@/theme', 0);
  });

  /**
   * Scenario: another app or a web page opens a veloq://recording link.
   * Expected behaviour: every system arrival at the recording screen is armed
   * with the cancellable countdown, whatever `from` the link forged. Other
   * paths pass untouched.
   */

  describe('armSystemRecordingPath', () => {
    it.each([
      ['veloq://recording/Ride', 'veloq://recording/Ride?from=quickstart'],
      ['/recording/Ride', '/recording/Ride?from=quickstart'],
      ['veloq://recording/Ride?from=entry', 'veloq://recording/Ride?from=quickstart'],
      ['veloq://recording/Ride?from=', 'veloq://recording/Ride?from=quickstart'],
      ['veloq://recording/Ride?from=a&from=b', 'veloq://recording/Ride?from=quickstart'],
      [
        'veloq://recording/Run?pairedEventId=42&from=x',
        'veloq://recording/Run?pairedEventId=42&from=quickstart',
      ],
      ['veloq://recording/Ride?from=quickstart', 'veloq://recording/Ride?from=quickstart'],
      ['veloq:///recording/Ride', 'veloq:///recording/Ride?from=quickstart'],
      ['veloq://recording/Ride/', 'veloq://recording/Ride?from=quickstart'],
      ['veloq://recording/Ride/?x=1', 'veloq://recording/Ride?x=1&from=quickstart'],
      ['//recording/Ride', '//recording/Ride?from=quickstart'],
      ['veloq:////recording/Ride', 'veloq:////recording/Ride?from=quickstart'],
      [
        'exp://192.0.2.1:8081/--/recording/Ride',
        'exp://192.0.2.1:8081/--/recording/Ride?from=quickstart',
      ],
    ])('arms %s', (input, expected) => {
      expect(armSystemRecordingPath(input)).toBe(expected);
    });

    it.each([
      'veloq://activity/i1',
      '/map',
      'veloq://recordings/Ride',
      'veloq://recording',
      'veloq:///recording',
      'veloq://recording/Ride/extra',
      'veloq://recording/review?from=x',
      '/settings?from=x',
    ])('leaves %s alone', (path) => {
      expect(armSystemRecordingPath(path)).toBe(path);
    });

    /**
     * Every recording link the router opens is armed. The two checks read one
     * normalisation, so a shape the router accepts cannot start a ride unarmed.
     */
    it.each([
      'veloq://recording/Ride',
      'veloq:///recording/Ride',
      'veloq://recording/Ride/',
      'veloq:///recording/Ride/',
      '//recording/Ride',
      'recording/Ride',
      '/recording/Ride/?from=entry',
      'exp://192.0.2.1:8081/--/recording/Ride',
    ])('arms every recording link the router opens: %s', (link) => {
      expect(openableSystemPath(link, 'i1')).not.toBeNull();
      expect(armSystemRecordingPath(link)).toMatch(/[?&]from=quickstart$/);
    });
  });

  describe('redirectSystemPath', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(() => {
      jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue(null);
      useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, isLoading: false });
    });

    it.each([true, false])('arms a recording link, initial=%s', async (initial) => {
      await expect(redirectSystemPath({ path: '/recording/Ride', initial })).resolves.toBe(
        '/recording/Ride?from=quickstart'
      );
    });

    it.each([
      ['veloq:///recording/Ride', 'veloq:///recording/Ride?from=quickstart'],
      ['veloq://recording/Ride/', 'veloq://recording/Ride?from=quickstart'],
    ])('arms the system link %s before the recorder mounts', async (path, expected) => {
      await expect(redirectSystemPath({ path, initial: false })).resolves.toBe(expected);
    });

    it('passes other paths through', async () => {
      await expect(redirectSystemPath({ path: '/map', initial: true })).resolves.toBe('/map');
    });
  });
});
