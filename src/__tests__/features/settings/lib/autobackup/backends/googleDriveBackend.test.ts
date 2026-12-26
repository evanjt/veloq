/**
 * Scenario: the app was killed after Drive created a backup's file and before its bytes went up,
 * so a later run, in a fresh process, holds no Drive id for that name.
 *
 * Expected behaviour: deleting the backup by name looks the id up in Drive and deletes that file.
 * A name Drive does not hold sends no delete and does not fail.
 */

import { googleDriveBackend } from '@/features/settings/lib/autobackup/backends/googleDriveBackend';

jest.mock('@/shared/native/googleDrive', () => ({
  GOOGLE_SIGN_IN_CANCELLED: 'cancelled',
  GOOGLE_SIGN_IN_NEEDED: 'needed',
  authorizeGoogleDrive: jest.fn(async () => 'token'),
  clearGoogleDriveToken: jest.fn(async () => {}),
  googleAuthorizationCode: jest.fn(() => null),
  isGoogleDriveSupported: jest.fn(() => true),
}));

function response(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

jest.mock('expo-secure-store', () => ({
  ...jest.requireActual('expo-secure-store'),
  getItemAsync: jest.fn(async () => {
    throw new Error('keychain locked');
  }),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

const NAME = 'veloq-backup-2026-03-13-073005.sealed';

describe('deleteBackup in a fresh process', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('finds the file by name and deletes it', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return response(204);
      return response(200, JSON.stringify({ files: [{ id: 'drive-id-1', name: NAME }] }));
    });

    await googleDriveBackend.deleteBackup?.(NAME);

    const deletes = fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0][0]).toContain('/files/drive-id-1');
  });

  it('sends no delete when Drive holds no file of that name', async () => {
    fetchMock.mockImplementation(async () => response(200, JSON.stringify({ files: [] })));

    await expect(
      googleDriveBackend.deleteBackup?.('veloq-backup-gone.sealed')
    ).resolves.toBeUndefined();

    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(0);
  });
});

describe('a Drive account that could not be read', () => {
  it('reports the carrier unread, not absent, so a run owes it the copy', async () => {
    expect(await googleDriveBackend.isAvailable()).toBe(false);
    expect(googleDriveBackend.unread?.()).toBe(true);
  });
});
