import type { QueryClient } from '@tanstack/react-query';

import { endSession, switchToApiKeySignIn, type SessionEndDeps } from '@/features/auth/lib/signOut';
import { takeLoginEntrySection } from '@/shared/app/loginEntrySection';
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
