/**
 * Scenario: the recovery key was changed and a destination keeps the old key's set because some
 * activities are not in the new one.
 *
 * Expected behaviour: the backup page says how many activities hold the old key at that
 * destination and offers Get them back and Delete anyway; Delete anyway asks first. The key screen
 * names each destination still listed under a retired key.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { RetiredKeyHolds } from '@/features/settings/components/backup/RetiredKeyHolds';
import { RetiredKeyDestinations } from '@/features/settings/components/RetiredKeyDestinations';
import { confirmAction, inform } from '@/shared/ui/dialog';

const mockHolds = jest.fn();
const mockGetBack = jest.fn(async (_keyId: string, _destination: string) => true);
const mockDeleteAnyway = jest.fn(async (_keyId: string, _destination: string) => {});
const mockRetired = jest.fn();

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/features/settings/lib/autobackup', () => ({
  readRetirementHolds: () => mockHolds(),
  readRetiredKeys: () => mockRetired(),
  getRetiredRidesBack: (keyId: string, destination: string) => mockGetBack(keyId, destination),
  deleteRetiredAnyway: (keyId: string, destination: string) => mockDeleteAnyway(keyId, destination),
}));
jest.mock('@/features/settings/lib/backup/backupSeal', () => ({
  ...jest.requireActual('@/features/settings/lib/backup/backupSeal'),
  readHeldBackupKeyId: () => 'aa',
}));
jest.mock('@/features/settings/lib/backup/restorePoints', () => ({
  carrierName: (_t: unknown, id: string) => `name:${id}`,
}));
jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn(), inform: jest.fn() }));

const HOLD = { keyId: '0102', destination: 'webdav', reason: 'missing', count: 2 };

beforeEach(() => {
  jest.clearAllMocks();
  mockHolds.mockReturnValue([HOLD]);
  mockRetired.mockReturnValue({});
});

describe('the retired key holds on the backup page', () => {
  it('shows nothing when no destination is held', () => {
    mockHolds.mockReturnValue([]);
    const { queryByTestId } = render(<RetiredKeyHolds />);
    expect(queryByTestId('backup-retired-holds')).toBeNull();
  });

  it('says how many activities hold the old key at the destination', () => {
    const { getByTestId } = render(<RetiredKeyHolds />);
    expect(getByTestId('backup-retired-hold-line-0102-webdav').props.children).toBe(
      'backup.retiredHold:{"count":2,"destination":"name:webdav"}'
    );
  });

  it('says the old key could not be checked when a manifest was unreadable', () => {
    mockHolds.mockReturnValue([{ ...HOLD, reason: 'unreadable', count: 0 }]);
    const { getByTestId } = render(<RetiredKeyHolds />);
    expect(getByTestId('backup-retired-hold-line-0102-webdav').props.children).toBe(
      'backup.retiredHoldUnreadable:{"destination":"name:webdav"}'
    );
  });

  it('restores from the old packs on Get them back and reads the holds again', async () => {
    const { getByTestId, queryByTestId } = render(<RetiredKeyHolds />);
    mockHolds.mockReturnValue([]);

    fireEvent.press(getByTestId('backup-retired-get-back-0102-webdav'));

    await waitFor(() => expect(mockGetBack).toHaveBeenCalledWith('0102', 'webdav'));
    await waitFor(() => expect(queryByTestId('backup-retired-holds')).toBeNull());
  });

  it('says why when Get them back could not restore anything', async () => {
    mockGetBack.mockResolvedValueOnce(false);
    const { getByTestId } = render(<RetiredKeyHolds />);

    fireEvent.press(getByTestId('backup-retired-get-back-0102-webdav'));

    await waitFor(() =>
      expect(inform).toHaveBeenCalledWith({
        title: 'backup.retiredHoldFailed',
        message: 'backup.retiredGetBackFailed:{"destination":"name:webdav"}',
      })
    );
  });

  it('deletes the old set only after the athlete confirms', async () => {
    const { getByTestId } = render(<RetiredKeyHolds />);

    fireEvent.press(getByTestId('backup-retired-delete-anyway-0102-webdav'));
    expect(mockDeleteAnyway).not.toHaveBeenCalled();

    jest.mocked(confirmAction).mock.calls[0][0].onConfirm();

    await waitFor(() => expect(mockDeleteAnyway).toHaveBeenCalledWith('0102', 'webdav'));
  });
});

describe('the key screen', () => {
  it('names each destination still listed under a retired key id once', () => {
    mockRetired.mockReturnValue({ '0102': ['webdav', 'folder'], '0304': ['webdav'] });
    const { getByTestId } = render(<RetiredKeyDestinations />);
    expect(getByTestId('recovery-key-retired-destinations').props.children).toBe(
      'backup.recoveryKeyRetiredDestinations:{"destinations":"name:webdav, name:folder"}'
    );
  });

  it('says nothing when no retired key is listed', () => {
    const { queryByTestId } = render(<RetiredKeyDestinations />);
    expect(queryByTestId('recovery-key-retired-destinations')).toBeNull();
  });
});
