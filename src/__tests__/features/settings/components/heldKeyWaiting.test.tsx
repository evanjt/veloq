/**
 * Scenario: a backup picked while signed out waits for its recovery key.
 *
 * Expected behaviour: the feed card and the Backup & restore row name the backup's day and
 * answer two ways. Enter key opens the key sheet once, and Discard removes the backup only after
 * the athlete confirms.
 */

import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { HeldKeyCard, HeldKeyRow } from '@/features/settings/components/HeldKeyWaiting';
import { formatFullDate } from '@/shared/format/format';
import { i18n, initialiseI18n } from '@/i18n';

const mockWaiting = jest.fn();
const mockEnterKey = jest.fn();
const mockDiscard = jest.fn();
let mockChanged: () => void = () => {};

jest.mock('@/features/settings/lib/heldImport', () => ({
  heldImportWaiting: () => mockWaiting(),
  enterKeyForHeldImport: (...args: unknown[]) => mockEnterKey(...args),
  discardHeldImport: () => mockDiscard(),
  onHeldImportChanged: (listener: () => void) => {
    mockChanged = listener;
    return () => {
      mockChanged = () => {};
    };
  },
}));

const mockOwedWaiting = jest.fn();
const mockEnterOwed = jest.fn();
const mockDiscardOwed = jest.fn();
jest.mock('@/features/settings/lib/backup/owedPackResume', () => ({
  owedRestoreWaitingOnDevice: () => mockOwedWaiting(),
  enterKeyForOwedRestore: () => mockEnterOwed(),
}));
jest.mock('@/features/settings/lib/backup/restorePackOffer', () => ({
  discardOwedRestore: () => mockDiscardOwed(),
}));

beforeAll(async () => {
  await initialiseI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockWaiting.mockResolvedValue({ day: '2026-03-03', carrierId: 'webdav' });
  mockEnterKey.mockResolvedValue(true);
  mockDiscard.mockResolvedValue(undefined);
  mockOwedWaiting.mockResolvedValue(null);
  mockEnterOwed.mockResolvedValue(null);
});

describe.each([
  ['card', HeldKeyCard, 'held-key-card', 'held-key-enter', 'held-key-discard'],
  ['row', HeldKeyRow, 'held-key-row', 'held-key-row-enter', 'held-key-row-discard'],
] as const)('the held backup %s', (_name, Component, root, enter, discard) => {
  it('names the backup and where it came from', async () => {
    render(<Component />);
    await screen.findByTestId(root);
    expect(screen.getByText(new RegExp(formatFullDate('2026-03-03')))).toBeTruthy();
    expect(screen.getByText(i18n.t('backup.heldKeyPlaceWebdav'))).toBeTruthy();
  });

  it('draws nothing while no backup waits', async () => {
    mockWaiting.mockResolvedValue(null);
    render(<Component />);
    await waitFor(() => expect(mockWaiting).toHaveBeenCalled());
    expect(screen.queryByTestId(root)).toBeNull();
  });

  it('appears when a cancelled launch marks the file waiting, and goes when it is discarded elsewhere', async () => {
    mockWaiting.mockResolvedValue(null);
    render(<Component />);
    await waitFor(() => expect(mockWaiting).toHaveBeenCalled());
    expect(screen.queryByTestId(root)).toBeNull();

    mockWaiting.mockResolvedValue({ day: '2026-03-03', carrierId: 'webdav' });
    await act(async () => mockChanged());
    expect(await screen.findByTestId(root)).toBeTruthy();

    mockWaiting.mockResolvedValue(null);
    await act(async () => mockChanged());
    await waitFor(() => expect(screen.queryByTestId(root)).toBeNull());
  });

  it('leaves the day out when the name gave none', async () => {
    mockWaiting.mockResolvedValue({ day: null, carrierId: null });
    render(<Component />);
    expect(await screen.findByText(i18n.t('backup.heldKeyBodyUndated'))).toBeTruthy();
  });

  it('opens the key sheet once for a double tap, then reads the state again', async () => {
    let finish: (v: boolean) => void = () => {};
    mockEnterKey.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
    render(<Component />);
    const button = await screen.findByTestId(enter);
    fireEvent.press(button);
    fireEvent.press(button);
    expect(mockEnterKey).toHaveBeenCalledTimes(1);
    mockWaiting.mockResolvedValue(null);
    await act(async () => finish(true));
    await waitFor(() => expect(screen.queryByTestId(root)).toBeNull());
  });

  it('discards only after the confirm, and the card goes', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    render(<Component />);
    fireEvent.press(await screen.findByTestId(discard));
    expect(mockDiscard).not.toHaveBeenCalled();

    const buttons = alert.mock.calls[0][2] as { style?: string; onPress?: () => void }[];
    mockWaiting.mockResolvedValue(null);
    await act(async () => buttons.find((b) => b.style === 'destructive')?.onPress?.());

    expect(mockDiscard).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId(root)).toBeNull());
  });

  it('keeps the backup when the confirm is cancelled', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    render(<Component />);
    fireEvent.press(await screen.findByTestId(discard));
    const buttons = alert.mock.calls[0][2] as { style?: string; onPress?: () => void }[];
    await act(async () => buttons.find((b) => b.style === 'cancel')?.onPress?.());
    expect(mockDiscard).not.toHaveBeenCalled();
    expect(screen.getByTestId(root)).toBeTruthy();
  });
});

describe.each([
  ['card', HeldKeyCard, 'held-key-card', 'held-key-enter', 'held-key-discard'],
  ['row', HeldKeyRow, 'held-key-row', 'held-key-row-enter', 'held-key-row-discard'],
] as const)('the owed restore %s', (_name, Component, root, enter, discard) => {
  beforeEach(() => {
    mockWaiting.mockResolvedValue(null);
    mockOwedWaiting.mockResolvedValue({ carrierId: 'webdav' });
  });

  it('shows when no import is held but a restore is owed with no key', async () => {
    render(<Component />);
    await screen.findByTestId(root);
    expect(screen.getByText(i18n.t('backup.heldKeyPlaceWebdav'))).toBeTruthy();
  });

  it('asks for the key through the owed restore, not the held import', async () => {
    render(<Component />);
    fireEvent.press(await screen.findByTestId(enter));
    await waitFor(() => expect(mockEnterOwed).toHaveBeenCalledTimes(1));
    expect(mockEnterKey).not.toHaveBeenCalled();
  });

  it('discards the owed ledger after the confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    render(<Component />);
    fireEvent.press(await screen.findByTestId(discard));
    expect(mockDiscardOwed).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2] as { style?: string; onPress?: () => void }[];
    mockOwedWaiting.mockResolvedValue(null);
    await act(async () => buttons.find((b) => b.style === 'destructive')?.onPress?.());
    expect(mockDiscardOwed).toHaveBeenCalledTimes(1);
    expect(mockDiscard).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId(root)).toBeNull());
  });
});
