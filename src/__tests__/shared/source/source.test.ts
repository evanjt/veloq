import { sourceFor } from '@/shared/app/source';
import {
  resolveStoredSession,
  garminAthleteId,
  isGarminAthleteId,
} from '@/shared/app/storedSession';
import { completeLaunchIdentity, launchIdentityAction } from '@/features/auth/lib/launchIdentity';
import * as accountChange from '@/features/auth/lib/accountChange';
import { accountChangeAction } from '@/features/auth/lib/accountChange';
import { resolveLoginLibrary } from '@/features/auth/lib/loginLibrary';
import { connectGarminKey } from '@/features/settings/lib/garmin/garminConnector';
import { FfiSourceAdd, GarminKeyStatus, type GarminAccount } from 'veloqrs';
import { confirmAction } from '@/shared/ui/dialog';
import { settleVariants, useVariant } from '../../__shared__/moduleVariants';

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
     * which can neither push, scope nor link anywhere, and which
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
        });
        expect(source.links).toBeNull();
        expect(Object.isFrozen(source)).toBe(true);
        expect(Object.isFrozen(source.can)).toBe(true);
      });

      it('yields to demo, as every other source does', () => {
        expect(sourceFor({ authMethod: 'files', isDemoMode: true })?.id).toBe('demo');
        expect(sourceFor({ authMethod: 'files', athleteId: 'demo' })?.id).toBe('demo');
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
      it('proceeds, because the library is not demo', () => {
        expect(launchIdentityAction(false, 'i1')).toBe('proceed');
        expect(launchIdentityAction(false, 'garmin:8841')).toBe('proceed');
      });

      it('wipes nothing and asks nothing', async () => {
        const steps = {
          wipe: jest.fn(async () => undefined),
          reopen: jest.fn(async () => true),
          proceed: jest.fn(),
        };
        const settled = await completeLaunchIdentity(launchIdentityAction(false, 'i1'), steps);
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
      const garminLibrary = (storedActivityCount: number) => ({
        demo: false,
        libraryId: 'library-1',
        storedActivityCount,
      });

      it('is kept, never wiped or asked about, whichever account signs in over it', () => {
        expect(launchIdentityAction(false, 'garmin:8841')).toBe('proceed');
        expect(launchIdentityAction(false, 'garmin:9000')).toBe('proceed');
        expect(launchIdentityAction(false, 'i77')).toBe('proceed');
      });

      it('is adopted by a sign-in as a Garmin account and by an intervals.icu one', () => {
        expect(accountChangeAction(garminLibrary(400), 'garmin:8841')).toBe('adopt');
        expect(accountChangeAction(garminLibrary(400), 'i77')).toBe('adopt');
        expect(accountChangeAction(garminLibrary(0), 'i77')).toBe('adopt');
      });

      it('is not returned to from demo mode', () => {
        expect(
          accountChangeAction(
            { demo: true, libraryId: 'library-1', storedActivityCount: 400 },
            'garmin:8841'
          )
        ).toBe('wipe');
      });
    });

    describe('a Garmin key connected on an intervals.icu library', () => {
      beforeEach(() => {
        mockStore.clear();
        mockEngineState.settings.clear();
        (confirmAction as jest.Mock).mockReset();
      });

      it('says once, with the count, that another Garmin account stayed, and nothing for the same account', async () => {
        const { inform } = require('@/shared/ui/dialog');
        inform.mockClear();
        const translate = jest.spyOn(require('@/i18n').i18n, 't');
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
        const engineWith = (replaced: FfiSourceAdd | undefined) => ({
          connectGarmin: jest.fn(async () => GarminKeyStatus.Connected),
          garminAccount: jest.fn(async () => ({ accountId: '8841' }) as GarminAccount),
          takeGarminReplacement: jest.fn(() => replaced),
          holdGarminKey: jest.fn(),
          clearGarminKey: jest.fn(),
        });
        const deps = { io, setEnabled: jest.fn(), pull: jest.fn() };

        await connectGarminKey('abc', { ...deps, engine: engineWith(undefined) });
        expect(inform).not.toHaveBeenCalled();

        await connectGarminKey('abc', {
          ...deps,
          engine: engineWith(
            FfiSourceAdd.Replaced.new({ previousAccount: 'first', ridesKept: 7 }) as FfiSourceAdd
          ),
        });
        expect(inform).toHaveBeenCalledTimes(1);
        expect(translate).toHaveBeenCalledWith(
          'alerts.garminAccountReplacedMessage',
          expect.objectContaining({ count: 7 })
        );
        translate.mockRestore();
      });

      it('hands the count to a caller that shows the notice itself', async () => {
        const inform = require('@/shared/ui/dialog').inform as jest.Mock;
        inform.mockClear();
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
          takeGarminReplacement: jest.fn(() =>
            FfiSourceAdd.Replaced.new({ previousAccount: 'first', ridesKept: 7 })
          ),
          holdGarminKey: jest.fn(),
          clearGarminKey: jest.fn(),
        };
        const onReplaced = jest.fn();
        await connectGarminKey('abc', {
          io,
          engine: engine as never,
          setEnabled: jest.fn(),
          pull: jest.fn(),
          onReplaced,
        });
        expect(onReplaced).toHaveBeenCalledWith(7);
        expect(inform).not.toHaveBeenCalled();
      });

      it('keeps the library, so a Garmin sign-in by that account keeps it', async () => {
        mockEngineState.settings.set('__library_id', 'library-1');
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
        const pull = jest.fn();
        await connectGarminKey('abc', { io, engine, setEnabled: jest.fn(), pull });
        expect(pull).toHaveBeenCalledTimes(1);
        const settle = jest
          .spyOn(accountChange, 'settleBeforeNamingLibrary')
          .mockResolvedValue(undefined);

        await expect(resolveLoginLibrary('garmin:8841')).resolves.toBe('keep');
        expect(settle).toHaveBeenCalled();
        settle.mockRestore();
        expect(confirmAction).not.toHaveBeenCalled();
      });
    });
  });
});
