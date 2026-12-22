/**
 * The stored server as a rendered screen reads it. The module's cache state is
 * shared across a test file, so this file holds the one case that needs the
 * module to start unread: a launch read that the keychain refused.
 */
import { renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import {
  initWebdavConfig,
  isWebdavConfigUnread,
  useWebdavConfigState,
} from '@/features/settings/lib/autobackup/webdavConfig';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

describe('useWebdavConfigState', () => {
  /**
   * Scenario: the launch read of the WebDAV server fails on a locked phone, and the
   * Backup screen is opened before the foreground read has run.
   * Expected behaviour: the screen reads the config again when it mounts and shows
   * the server once the read answers, rather than staying on "not set up".
   */
  it('reads the config again when a screen mounts while it is unread', async () => {
    await SecureStore.setItemAsync('veloq-webdav-url', 'https://cloud.example.com/dav');
    await SecureStore.setItemAsync('veloq-webdav-username', 'athlete');
    await SecureStore.setItemAsync('veloq-webdav-password', 'pw');
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
    await initWebdavConfig();
    expect(isWebdavConfigUnread()).toBe(true);

    const { result } = renderHook(() => useWebdavConfigState());

    await waitFor(() => expect(result.current.unread).toBe(false));
    expect(result.current.config?.username).toBe('athlete');
  });
});
