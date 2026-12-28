import * as LocalAuthentication from 'expo-local-authentication';

import {
  createDeviceUnlock,
  createDeviceAuthenticator,
  readScreenLock,
  type LocalAuthenticator,
} from '@/shared/app/deviceAuthentication';

const { SecurityLevel } = LocalAuthentication;

function local(opts: {
  level?: LocalAuthentication.SecurityLevel;
  enrolledThrows?: boolean;
  result?: { success: boolean; error?: string };
  authThrows?: boolean;
}) {
  const calls: Record<string, unknown>[] = [];
  const authenticator: LocalAuthenticator = {
    getEnrolledLevelAsync: async () => {
      if (opts.enrolledThrows) throw new Error('boom');
      return opts.level ?? SecurityLevel.SECRET;
    },
    authenticateAsync: async (options) => {
      calls.push(options);
      if (opts.authThrows) throw new Error('boom');
      return opts.result ?? { success: true };
    },
  };
  return { authenticator, calls };
}

/**
 * Scenario: the recovery key and the app lock both ask the phone's own lock.
 * Expected behaviour: the recovery key is refused on a phone with no screen lock and never prompts;
 * the app lock hears the reason, and treats anything but an explicit "no lock" answer as a failure.
 */
describe('device unlock', () => {
  it('refuses the recovery key on a phone with no screen lock, without a prompt', async () => {
    const { authenticator, calls } = local({ level: SecurityLevel.NONE });
    expect(await createDeviceAuthenticator(authenticator, () => 'p')()).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('reads the screen lock as set, none, or unknown when the probe errors', async () => {
    expect(await readScreenLock(local({ level: SecurityLevel.NONE }).authenticator)).toBe('none');
    expect(await readScreenLock(local({}).authenticator)).toBe('set');
    expect(await readScreenLock(local({ enrolledThrows: true }).authenticator)).toBe('unknown');
  });

  it('refuses the recovery key when the lock cannot be read', async () => {
    const { authenticator } = local({ enrolledThrows: true });
    expect(await createDeviceAuthenticator(authenticator, () => 'p')()).toBe(false);
  });

  it('refuses the recovery key on a cancelled prompt and on an error', async () => {
    const refused = local({ result: { success: false, error: 'user_cancel' } });
    expect(await createDeviceAuthenticator(refused.authenticator, () => 'p')()).toBe(false);
    const thrown = local({ authThrows: true });
    expect(await createDeviceAuthenticator(thrown.authenticator, () => 'p')()).toBe(false);
  });

  it('answers each reason separately', async () => {
    const unlock = (o: Parameters<typeof local>[0]) =>
      createDeviceUnlock(local(o).authenticator, () => 'p')();
    expect(await unlock({})).toBe('unlocked');
    expect(await unlock({ result: { success: false, error: 'user_cancel' } })).toBe('cancelled');
    expect(await unlock({ result: { success: false, error: 'app_cancel' } })).toBe('cancelled');
    expect(await unlock({ result: { success: false, error: 'authentication_failed' } })).toBe(
      'failed'
    );
    expect(await unlock({ authThrows: true })).toBe('failed');
  });

  it('reports no screen lock only for an explicit answer', async () => {
    const unlock = (o: Parameters<typeof local>[0]) =>
      createDeviceUnlock(local(o).authenticator, () => 'p')();
    expect(await unlock({ result: { success: false, error: 'passcode_not_set' } })).toBe(
      'noScreenLock'
    );
    expect(await unlock({ result: { success: false, error: 'not_enrolled' } })).toBe(
      'noScreenLock'
    );
    // A level of NONE alone can be a failed capability probe, so it is not an answer.
    expect(
      await unlock({
        level: SecurityLevel.NONE,
        result: { success: false, error: 'authentication_failed' },
      })
    ).toBe('failed');
  });

  it('asks without a confirmation tap and keeps the passcode fallback', async () => {
    const { authenticator, calls } = local({});
    await createDeviceUnlock(authenticator, () => 'Unlock Veloq', { requireConfirmation: false })();
    expect(calls[0]).toMatchObject({
      promptMessage: 'Unlock Veloq',
      disableDeviceFallback: false,
      requireConfirmation: false,
    });
  });
});
