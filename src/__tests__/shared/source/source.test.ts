import { sourceFor, DEMO_ATHLETE_ID, type AuthMethod } from '@/shared/app/source';
import {
  resolveStoredSession,
  garminAthleteId,
  isGarminAthleteId,
} from '@/shared/app/storedSession';
import { completeLaunchIdentity, launchIdentityAction } from '@/features/auth/lib/launchIdentity';
import { accountChangeAction, getCachedAthleteId } from '@/features/auth/lib/accountChange';
import { resolveLoginLibrary } from '@/features/auth/lib/loginLibrary';
import { connectGarminKey } from '@/features/settings/lib/garmin/garminConnector';
import { GarminKeyStatus, type GarminAccount } from 'veloqrs';
import { confirmAction } from '@/shared/ui/dialog';
import { settleVariants, useVariant } from '../../__shared__/moduleVariants';
import { INTERVALS_URLS } from '@/shared/app/constants';
import * as supportLinks from '@/shared/app/supportLinks';

jest.mock('veloqrs', () =>
  require('../../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../../__shared__/veloqrsStub').withOverrides(),
    () =>
      require('../../__shared__/veloqrsStub').withOverrides(
        require('../../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getAthleteProfile: () => null,
        getSetting: (key: string) => mockEngineState.settings.get(key),
        setSetting: (key: string, value: string) => {
          mockEngineState.settings.set(key, value);
        },
        getStats: () => ({ activityCount: 0, libraryCount: 400 }),
      }),
    }),
  ])
);

jest.mock('@/shared/ui/dialog', () =>
  require('../../__shared__/moduleVariants').variants('@/shared/ui/dialog', [
    () => jest.requireActual('@/shared/ui/dialog'),
    () => ({
      confirmAction: jest.fn(),
      chooseAction: jest.fn(),
      inform: jest.fn(),
    }),
  ])
);

jest.mock('@react-native-async-storage/async-storage', () =>
  require('../../__shared__/moduleVariants').variants('@react-native-async-storage/async-storage', [
    () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
    () => ({
      setItem: jest.fn(async (k: string, v: string) => {
        mockStore.set(k, v);
      }),
      getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
      removeItem: jest.fn(async (k: string) => {
        mockStore.delete(k);
      }),
    }),
  ])
);

const none = { apiKey: null, accessToken: null, athleteId: null, garminKey: null };

const mockEngineState = { settings: new Map<string, string>() };

const mockStore = new Map<string, string>();

afterAll(settleVariants);

describe('source', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/ui/dialog', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
  });

  describe('filesSource', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/ui/dialog', 0);
      useVariant('@react-native-async-storage/async-storage', 0);
    });

    /**
     * Scenario: an athlete fills the library from activity files alone, with no
     * connector and no account. The keychain holds no credential, only the choice
     * to keep a files library.
     *
     * Expected behaviour: the device reads as a session through the files source,
     * which can neither push, scope, upload, record nor link anywhere, and which
     * any credential supersedes. A later sign-in over the library keeps it whole.
     */

    describe('the files source', () => {
      it('can do nothing that needs a connector', () => {
        const source = sourceFor({ authMethod: 'files' })!;
        expect(source.id).toBe('files');
        expect(source.scheme).toBe('files');
        expect(source.can).toEqual({
          remotePush: false,
          localNotify: false,
          scoped: false,
          uploads: false,
          records: true,
        });
        expect(source.links).toBeNull();
        expect(Object.isFrozen(source)).toBe(true);
        expect(Object.isFrozen(source.can)).toBe(true);
      });

      it('yields to demo, as every other source does', () => {
        expect(sourceFor({ authMethod: 'files', isDemoMode: true })?.id).toBe('demo');
        expect(sourceFor({ authMethod: 'files', athleteId: 'demo' })?.id).toBe('demo');
      });

      it('leaves recording to the sources that have somewhere to send a ride', () => {
        expect(sourceFor({ authMethod: 'oauth' })!.can.records).toBe(true);
        expect(sourceFor({ authMethod: 'apiKey' })!.can.records).toBe(true);
        expect(sourceFor({ authMethod: 'garmin' })!.can.records).toBe(true);
        expect(sourceFor({ authMethod: 'demo' })!.can.records).toBe(true);
      });
    });

    describe('resolveStoredSession with a files library', () => {
      it('signs the choice in with no credential and no athlete id', () => {
        const session = resolveStoredSession({ ...none, filesSource: true });
        expect(session).toEqual({ authMethod: 'files', isAuthenticated: true });
        expect(sourceFor({ authMethod: session.authMethod })?.id).toBe('files');
      });

      it('reads no choice as nobody signed in', () => {
        expect(resolveStoredSession({ ...none, filesSource: false })).toEqual({
          authMethod: null,
          isAuthenticated: false,
        });
        expect(resolveStoredSession(none)).toEqual({ authMethod: null, isAuthenticated: false });
      });

      it('yields to any credential beside it', () => {
        expect(
          resolveStoredSession({ ...none, athleteId: 'i1', apiKey: 'key', filesSource: true })
        ).toEqual({ authMethod: 'apiKey', isAuthenticated: true });
        expect(
          resolveStoredSession({ ...none, athleteId: 'i1', accessToken: 'tok', filesSource: true })
        ).toEqual({ authMethod: 'oauth', isAuthenticated: true });
        expect(
          resolveStoredSession({
            ...none,
            athleteId: 'garmin:8841',
            garminKey: 'key',
            filesSource: true,
          })
        ).toEqual({ authMethod: 'garmin', isAuthenticated: true });
      });
    });

    describe('a later sign-in over a files library', () => {
      it('proceeds, because the library names no athlete', () => {
        expect(launchIdentityAction(undefined, 'i1')).toBe('proceed');
        expect(launchIdentityAction(null, 'garmin:8841')).toBe('proceed');
      });

      it('wipes nothing and asks nothing', async () => {
        const steps = {
          wipe: jest.fn(async () => undefined),
          reopen: jest.fn(() => true),
          proceed: jest.fn(),
        };
        const settled = await completeLaunchIdentity(launchIdentityAction(undefined, 'i1'), steps);
        expect(settled).toBe(true);
        expect(steps.proceed).toHaveBeenCalledTimes(1);
        expect(steps.wipe).not.toHaveBeenCalled();
      });
    });
  });

  describe('garminSource', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/ui/dialog', 1);
      useVariant('@react-native-async-storage/async-storage', 1);
    });

    /**
     * Scenario: an athlete with no intervals.icu account signs in with a Garmin key
     * alone. The keychain holds that key, the library's identity `garmin:<id>` and
     * no intervals.icu credential.
     *
     * Expected behaviour: the device reads as signed in through the Garmin source,
     * with nothing it could push, scope, upload or link to on intervals.icu, and a
     * launch against the library already on disk keeps it. An intervals.icu
     * credential beside the key keeps the source intervals.icu.
     */

    describe('the Garmin source', () => {
      it('can notify locally but cannot push, scope, upload or link anywhere', () => {
        const source = sourceFor({ authMethod: 'garmin' })!;
        expect(source.id).toBe('garmin');
        expect(source.scheme).toBe('garmin');
        expect(source.can).toEqual({
          remotePush: false,
          localNotify: true,
          scoped: false,
          uploads: false,
          records: true,
        });
        expect(source.links).toBeNull();
        expect(Object.isFrozen(source)).toBe(true);
      });

      it('yields to demo, as every other source does', () => {
        expect(sourceFor({ authMethod: 'garmin', isDemoMode: true })?.id).toBe('demo');
        expect(sourceFor({ authMethod: 'garmin', athleteId: 'demo' })?.id).toBe('demo');
      });
    });

    describe('garminAthleteId', () => {
      it('names the library after the account Garmin keeps, and recognises its own', () => {
        expect(garminAthleteId('8841')).toBe('garmin:8841');
        expect(isGarminAthleteId('garmin:8841')).toBe(true);
        expect(isGarminAthleteId('garmin:')).toBe(false);
        expect(isGarminAthleteId('garmin: ')).toBe(false);
        expect(isGarminAthleteId('i8841')).toBe(false);
        expect(isGarminAthleteId(null)).toBe(false);
      });
    });

    describe('resolveStoredSession', () => {
      it('signs a Garmin key and its library identity in with no intervals.icu credential', () => {
        const session = resolveStoredSession({
          ...none,
          athleteId: 'garmin:8841',
          garminKey: 'pasted-key',
        });
        expect(session).toEqual({ authMethod: 'garmin', isAuthenticated: true });
        expect(sourceFor({ authMethod: session.authMethod })?.id).toBe('garmin');
      });

      it('keeps an OAuth token the intervals.icu source with a Garmin key beside it', () => {
        expect(
          resolveStoredSession({
            ...none,
            accessToken: 'token',
            athleteId: 'i77',
            garminKey: 'pasted-key',
          })
        ).toEqual({ authMethod: 'oauth', isAuthenticated: true });
      });

      it('keeps an API key the intervals.icu source with a Garmin key beside it', () => {
        expect(
          resolveStoredSession({
            ...none,
            apiKey: 'key',
            athleteId: 'i77',
            garminKey: 'pasted-key',
          })
        ).toEqual({ authMethod: 'apiKey', isAuthenticated: true });
      });

      it('does not sign anyone in on a key alone, which is what a sign-out from intervals.icu leaves', () => {
        expect(resolveStoredSession({ ...none, garminKey: 'pasted-key' })).toEqual({
          authMethod: null,
          isAuthenticated: false,
        });
      });

      it('does not take an intervals.icu athlete id for a Garmin identity', () => {
        expect(
          resolveStoredSession({ ...none, athleteId: 'i77', garminKey: 'pasted-key' })
        ).toEqual({
          authMethod: null,
          isAuthenticated: false,
        });
      });

      it('does not sign a Garmin identity in once its key is gone', () => {
        expect(
          resolveStoredSession({ ...none, athleteId: 'garmin:8841', garminKey: '  ' })
        ).toEqual({
          authMethod: null,
          isAuthenticated: false,
        });
        expect(resolveStoredSession({ ...none, athleteId: 'garmin:8841' })).toEqual({
          authMethod: null,
          isAuthenticated: false,
        });
      });

      it('signs nobody in on nothing', () => {
        expect(resolveStoredSession(none)).toEqual({ authMethod: null, isAuthenticated: false });
      });
    });

    describe('a Garmin library at launch', () => {
      it('is kept when the identity on disk is the Garmin identity signing in', () => {
        expect(launchIdentityAction('garmin:8841', 'garmin:8841')).toBe('proceed');
      });

      it('is kept, never wiped or asked about, when another account signs in over it', () => {
        expect(launchIdentityAction('garmin:8841', 'garmin:9000')).toBe('proceed');
        expect(launchIdentityAction('i77', 'garmin:8841')).toBe('proceed');
      });

      it('is kept, not asked about, when an intervals.icu athlete signs in over it', () => {
        expect(launchIdentityAction('garmin:8841', 'i77')).toBe('proceed');
      });

      it('is kept by a sign-in as the same Garmin account and as another', () => {
        expect(accountChangeAction('garmin:8841', 'garmin:8841', 400)).toBe('keep');
        expect(accountChangeAction('garmin:8841', 'garmin:9000', 400)).toBe('keep');
      });

      it('is kept, never wiped, by an intervals.icu sign-in', () => {
        expect(accountChangeAction('garmin:8841', 'i77', 400)).toBe('keep');
        expect(accountChangeAction('garmin:8841', 'i77', 0)).toBe('keep');
      });

      it('is kept when a Garmin key signs in over an intervals.icu library', () => {
        expect(accountChangeAction('i77', 'garmin:8841', 400)).toBe('keep');
      });

      it('is not returned to from demo mode or by an intervals.icu sign-in', () => {
        expect(accountChangeAction('demo', 'garmin:8841', 400)).toBe('wipe');
        expect(accountChangeAction('i77', 'i88', 400)).toBe('keep');
      });
    });

    describe('a Garmin key connected on an intervals.icu library', () => {
      beforeEach(() => {
        mockStore.clear();
        mockEngineState.settings.clear();
        (confirmAction as jest.Mock).mockReset();
      });

      it('leaves the library named for intervals.icu, so a Garmin sign-in by that account keeps it', async () => {
        mockEngineState.settings.set('__athlete_id', 'i77');
        const held = new Map<string, string>();
        const io = {
          read: jest.fn(async (key: string) => held.get(key) ?? null),
          write: jest.fn(async (key: string, value: string) => {
            held.set(key, value);
          }),
          remove: jest.fn(async (key: string) => {
            held.delete(key);
          }),
        };
        const engine = {
          connectGarmin: jest.fn(async () => GarminKeyStatus.Connected),
          garminAccount: jest.fn(async () => ({ accountId: '8841' }) as GarminAccount),
          holdGarminKey: jest.fn(),
          clearGarminKey: jest.fn(),
        };
        await connectGarminKey('abc', { io, engine, setEnabled: jest.fn() });

        expect(await getCachedAthleteId()).toBe('i77');
        expect(accountChangeAction('i77', 'garmin:8841', 400)).toBe('keep');
        await expect(resolveLoginLibrary('garmin:8841')).resolves.toBe('keep');
        expect(confirmAction).not.toHaveBeenCalled();
      });
    });
  });
});

vaultDescribe('sourceFor', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/ui/dialog', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
  });

  /**
   * Scenario: the auth state names a scheme, a demo flag and an athlete id, and
   * every gate asks what that source is and what it can do.
   *
   * Expected behaviour: one pure answer for every state, and every link the app
   * sends an athlete to is the literal it always was, so a moved URL cannot drift
   * by a character.
   */

  describe('sourceFor', () => {
    it.each<[AuthMethod, boolean, string | null, string | null]>([
      ['oauth', false, 'i1', 'oauth'],
      ['oauth', false, null, 'oauth'],
      ['apiKey', false, 'i1', 'apiKey'],
      ['apiKey', false, null, 'apiKey'],
      ['demo', true, 'demo', 'demo'],
      ['demo', false, null, 'demo'],
      [null, true, null, 'demo'],
      ['oauth', true, 'i1', 'demo'],
      ['apiKey', false, 'demo', 'demo'],
      [null, false, 'demo', 'demo'],
      [null, false, 'i1', null],
      [null, false, null, null],
    ])('reads %s, demo flag %s, athlete %s as %s', (authMethod, isDemoMode, athleteId, scheme) => {
      expect(sourceFor({ authMethod, isDemoMode, athleteId })?.scheme ?? null).toBe(scheme);
    });

    it('reads the scheme alone when the caller holds nothing else', () => {
      expect(sourceFor({ authMethod: 'oauth' })?.scheme).toBe('oauth');
      expect(sourceFor({ authMethod: null })).toBeNull();
    });

    it('gives push and the scope check to OAuth alone', () => {
      const oauth = sourceFor({ authMethod: 'oauth' })!;
      const apiKey = sourceFor({ authMethod: 'apiKey' })!;
      const demo = sourceFor({ authMethod: 'demo' })!;
      expect([oauth.id, oauth.can]).toEqual([
        'intervals',
        { remotePush: true, localNotify: true, scoped: true, uploads: true, records: true },
      ]);
      expect([apiKey.id, apiKey.can]).toEqual([
        'intervals',
        { remotePush: false, localNotify: false, scoped: false, uploads: true, records: true },
      ]);
      expect([demo.id, demo.can]).toEqual([
        'demo',
        { remotePush: false, localNotify: false, scoped: false, uploads: false, records: true },
      ]);
    });

    it('gives local notifications to a source that delivers rides in the background', () => {
      expect(sourceFor({ authMethod: 'garmin' })!.can).toMatchObject({
        remotePush: false,
        localNotify: true,
      });
      expect(sourceFor({ authMethod: 'files' })!.can.localNotify).toBe(false);
    });

    it('links a real account to intervals.icu and a demo account nowhere', () => {
      expect(sourceFor({ authMethod: 'oauth' })!.links).toBe(INTERVALS_URLS);
      expect(sourceFor({ authMethod: 'apiKey' })!.links).toBe(INTERVALS_URLS);
      expect(sourceFor({ authMethod: 'demo' })!.links).toBeNull();
    });

    it('is frozen, so no caller can rewrite another caller’s answer', () => {
      const oauth = sourceFor({ authMethod: 'oauth' })!;
      expect(Object.isFrozen(oauth)).toBe(true);
      expect(Object.isFrozen(oauth.can)).toBe(true);
    });

    it('names the demo athlete', () => {
      expect(DEMO_ATHLETE_ID).toBe('demo');
    });
  });

  describe('links', () => {
    it('keeps every intervals.icu page byte for byte', () => {
      expect(INTERVALS_URLS.signup).toBe('https://intervals.icu');
      expect(INTERVALS_URLS.privacyPolicy).toBe('https://intervals.icu/privacy-policy.html');
      expect(INTERVALS_URLS.termsOfService).toBe('https://forum.intervals.icu/tos');
      expect(INTERVALS_URLS.apiTerms).toBe(
        'https://forum.intervals.icu/t/intervals-icu-api-terms-and-conditions/114087'
      );
      expect(INTERVALS_URLS.settings).toBe('https://intervals.icu/settings');
      expect(INTERVALS_URLS.developerSettings).toBe('https://intervals.icu/settings#developer');
      expect(INTERVALS_URLS.fitnessPage).toBe('https://intervals.icu/fitness');
      expect(INTERVALS_URLS.subscription).toBe('https://intervals.icu/settings/subscription');
      expect(INTERVALS_URLS.athletePage('i42')).toBe(
        'https://intervals.icu/athlete/i42/activities'
      );
      expect(INTERVALS_URLS.athletePage('')).toBe('https://intervals.icu/athlete//activities');
      expect(INTERVALS_URLS.activityPage('i9001')).toBe('https://intervals.icu/activities/i9001');
    });

    it('keeps every Veloq page byte for byte', () => {
      expect(supportLinks.FORUM_URL).toBe(
        'https://forum.intervals.icu/t/veloq-route-and-section-matching-mapping-app/120283'
      );
      expect(supportLinks.GITHUB_ISSUES_URL).toBe('https://github.com/evanjt/veloq/issues/new');
      expect(supportLinks.GITHUB_SPONSORS_URL).toBe('https://github.com/sponsors/evanjt');
      expect(supportLinks.VELOQ_PRIVACY_URL).toBe('https://veloq.fit/privacy');
      expect(supportLinks.REPOSITORY_URL).toBe('https://github.com/evanjt/veloq');
      expect(supportLinks.LICENCE_URL).toBe('https://github.com/evanjt/veloq/blob/main/LICENSE');
      expect(supportLinks.TRACEMATCH_URL).toBe('https://github.com/evanjt/tracematch');
    });
  });
});
