import type { QueryClient } from '@tanstack/react-query';

import { endSession, switchToApiKeySignIn, type SessionEndDeps } from '@/features/auth/lib/signOut';
import { takeLoginEntrySection } from '@/shared/app/loginEntrySection';
import * as AuthStoreModule from '@/shared/app/AuthStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { clearAccountData, clearAuthOnly } from '@/shared/storage';

jest.mock('@/shared/storage', () => ({
  clearAccountData: jest.fn(),
  clearAuthOnly: jest.fn(),
}));

const clearAuthOnlyMock = jest.mocked(clearAuthOnly);
const clearAccountDataMock = jest.mocked(clearAccountData);

function deps(): SessionEndDeps {
  return {
    queryClient: {
      cancelQueries: jest.fn().mockResolvedValue(undefined),
    } as unknown as QueryClient,
    resetSyncDateRange: jest.fn(),
    resetUploadPermission: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  clearAuthOnlyMock.mockResolvedValue(undefined);
  takeLoginEntrySection();
});

describe('switching to an API key sign-in', () => {
  it('signs out keeping the library and opens the API key form on the login screen', async () => {
    const clearCredentials = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ clearCredentials });
    const sessionDeps = deps();

    await switchToApiKeySignIn(sessionDeps);

    expect(clearAuthOnlyMock).toHaveBeenCalledWith(sessionDeps.queryClient);
    expect(clearAccountDataMock).not.toHaveBeenCalled();
    expect(sessionDeps.resetSyncDateRange).toHaveBeenCalledTimes(1);
    expect(sessionDeps.resetUploadPermission).toHaveBeenCalledTimes(1);
    expect(clearCredentials).toHaveBeenCalledTimes(1);
    expect(takeLoginEntrySection()).toBe('apiKey');
  });

  it('keeps the session and drops the login section when the sign-out fails', async () => {
    const clearCredentials = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ clearCredentials });
    clearAuthOnlyMock.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(switchToApiKeySignIn(deps())).rejects.toThrow('storage unavailable');

    expect(clearCredentials).not.toHaveBeenCalled();
    expect(takeLoginEntrySection()).toBeNull();
  });
});

describe('ending a session', () => {
  it('signs out of the session source on a plain end and wipes through clearCredentials on a full one', async () => {
    const signOut = jest.fn().mockResolvedValue(undefined);
    const clearCredentials = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ signOut, clearCredentials });

    await endSession(deps(), false);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(clearCredentials).not.toHaveBeenCalled();

    await endSession(deps(), true);
    expect(clearCredentials).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('switching to an API key sign-in ends the session even when the library holds files', async () => {
    const signOut = jest.fn().mockResolvedValue(undefined);
    const clearCredentials = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ signOut, clearCredentials });

    await switchToApiKeySignIn(deps());

    expect(clearCredentials).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe('ordering of the engine credential and the sync range', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  function orderedDeps(order: string[]): SessionEndDeps {
    const base = deps();
    base.resetSyncDateRange = jest.fn(() => {
      order.push('resetRange');
    });
    return base;
  }

  it('drops the engine credential before the wipe and resets the range only after the credentials are cleared', async () => {
    const order: string[] = [];
    jest.spyOn(AuthStoreModule, 'dropEngineCredential').mockImplementation(() => {
      order.push('dropCredential');
    });
    clearAccountDataMock.mockImplementation(async () => {
      order.push('wipe');
    });
    let release!: () => void;
    const clearCredentials = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    useAuthStore.setState({ clearCredentials });

    const ending = endSession(orderedDeps(order), true);
    await flush();

    expect(order).toEqual(['dropCredential', 'wipe']);
    expect(clearCredentials).toHaveBeenCalledTimes(1);

    release();
    await ending;
    expect(order).toEqual(['dropCredential', 'wipe', 'resetRange']);
  });

  it('puts the credential back and rethrows when the wipe fails', async () => {
    const drop = jest.spyOn(AuthStoreModule, 'dropEngineCredential').mockImplementation(() => {});
    const push = jest
      .spyOn(AuthStoreModule, 'pushCredentialsToEngine')
      .mockImplementation(() => {});
    clearAccountDataMock.mockRejectedValueOnce(new Error('wipe failed'));
    const clearCredentials = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ clearCredentials });
    const sessionDeps = deps();

    await expect(endSession(sessionDeps, true)).rejects.toThrow('wipe failed');

    expect(drop).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
    expect(clearCredentials).not.toHaveBeenCalled();
    expect(sessionDeps.resetSyncDateRange).not.toHaveBeenCalled();
  });

  vaultIt('a plain end resets the range after signOut and drops no engine credential', async () => {
    const order: string[] = [];
    const drop = jest.spyOn(AuthStoreModule, 'dropEngineCredential').mockImplementation(() => {});
    let release!: () => void;
    const signOut = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    useAuthStore.setState({ signOut });

    const ending = endSession(orderedDeps(order), false);
    await flush();
    expect(order).toEqual([]);

    release();
    await ending;
    expect(order).toEqual(['resetRange']);
    expect(drop).not.toHaveBeenCalled();
  });
});
