/**
 * Scenario: a ride recorded without the upload scope is saved `localOnly`, and
 * an upload that fails leaves the entry `failed`. Both sit in the recordings
 * list, and the only way to send either was to open the recording and find the
 * button on the detail screen.
 *
 * Expected behaviour: the row carries the retry itself, on the same rule the
 * detail screen uses, and it requeues through the one upload path rather than a
 * second one. A row already uploaded offers nothing, and a row in flight shows
 * that rather than a second press.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import RecordingsLibraryScreen from '@/app/recordings/index';
import type { RecordingLibraryEntry, RecordingUploadStatus } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

jest.mock('@/shared/ui', () => {
  const { View, Text } = require('react-native');
  return {
    Spinner: jest.requireActual('@/shared/ui/Spinner').Spinner,
    ScreenSafeAreaView: View,
    useBottomClearance: () => 0,
    useScrollEndInset: () => 0,
    EmptyState: ({ title }: { title: string }) => <Text>{title}</Text>,
  };
});

jest.mock('@/features/recording/components/PermissionUpgradeBanner', () => ({
  PermissionUpgradeBanner: () => null,
}));

const mockUploadNow = jest.fn();
const mockLibrary: { entries: RecordingLibraryEntry[]; uploadingId: string | null } = {
  entries: [],
  uploadingId: null,
};

jest.mock('@/features/recording/hooks/useRecordingLibrary', () => ({
  useRecordingLibrary: () => ({
    entries: mockLibrary.entries,
    isLoading: false,
    uploadingId: mockLibrary.uploadingId,
    uploadNow: mockUploadNow,
    remove: jest.fn(),
    refresh: jest.fn(),
  }),
}));

function entry(id: string, uploadStatus: RecordingUploadStatus): RecordingLibraryEntry {
  return {
    id,
    name: `Ride ${id}`,
    activityType: 'Ride',
    startTime: Date.UTC(2026, 8, 12, 6, 0, 0),
    durationSeconds: 3600,
    distanceMeters: 30000,
    createdAt: Date.UTC(2026, 8, 12, 7, 0, 0),
    uploadStatus,
    retryCount: 0,
  } as unknown as RecordingLibraryEntry;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLibrary.entries = [];
  mockLibrary.uploadingId = null;
});

describe('the recordings list', () => {
  it.each<RecordingUploadStatus>(['uploaded', 'failed'])(
    'draws a %s recording as a navigation row',
    async (status) => {
      mockLibrary.entries = [entry('r1', status)];

      await render(<RecordingsLibraryScreen />);

      expect(
        within(screen.getByTestId('recording-entry-r1')).getByTestId('row-chevron', {
          hidden: true,
        })
      ).toBeTruthy();
    }
  );

  it.each<RecordingUploadStatus>(['localOnly', 'failed', 'permissionBlocked', 'pending'])(
    'offers a retry on a %s row',
    async (status) => {
      mockLibrary.entries = [entry('r1', status)];

      await render(<RecordingsLibraryScreen />);

      expect(screen.getByTestId('recording-retry-r1')).toBeTruthy();
    }
  );

  it('offers no retry once the recording is uploaded', async () => {
    mockLibrary.entries = [entry('r1', 'uploaded')];

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByTestId('recording-retry-r1')).toBeNull();
  });

  it('requeues through the library upload path when the retry is pressed', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];

    await render(<RecordingsLibraryScreen />);
    await fireEvent.press(screen.getByTestId('recording-retry-r1'));

    await waitFor(() => expect(mockUploadNow).toHaveBeenCalledWith('r1'));
    expect(mockUploadNow).toHaveBeenCalledTimes(1);
  });

  /** An upload in flight is not a second press: the row says so instead. */
  it('shows the upload running rather than a retry while it is in flight', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];
    mockLibrary.uploadingId = 'r1';

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByTestId('recording-retry-r1')).toBeNull();
    expect(screen.getByTestId('recording-uploading-r1')).toBeTruthy();
  });

  /** The retry belongs to its own row, and pressing it opens no detail screen. */
  vaultIt('leaves the other rows alone', async () => {
    mockLibrary.entries = [entry('r1', 'failed'), entry('r2', 'uploaded')];

    await render(<RecordingsLibraryScreen />);
    await fireEvent.press(screen.getByTestId('recording-retry-r1'));

    await waitFor(() => expect(mockUploadNow).toHaveBeenCalledWith('r1'));
    expect(screen.queryByTestId('recording-retry-r2')).toBeNull();
  });

  /** An owed row says it once, in its upload action, so no status chip repeats it. */
  vaultIt('draws no status chip on a local-only row, which offers its upload', async () => {
    mockLibrary.entries = [entry('r1', 'localOnly')];

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByTestId('recording-status-localOnly')).toBeNull();
    expect(screen.getByTestId('recording-retry-r1')).toBeTruthy();
  });

  vaultIt('draws no status chip on a failed row, which offers its upload', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByTestId('recording-status-failed')).toBeNull();
    expect(screen.getByTestId('recording-retry-r1')).toBeTruthy();
  });

  vaultIt('draws no status chip on an uploaded row', async () => {
    mockLibrary.entries = [entry('r1', 'uploaded')];

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByTestId('recording-status-uploaded')).toBeNull();
  });

  /** The upload action carries its words, so a row reads as owed without a chip. */
  vaultIt('labels the upload action on an owed row', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];

    await render(<RecordingsLibraryScreen />);

    expect(within(screen.getByTestId('recording-retry-r1')).getByText('Upload now')).toBeTruthy();
  });

  /** A row with no action to offer keeps its chip, since the chip is then all it says. */
  vaultIt('keeps the status chip on a row with no action to offer', async () => {
    mockLibrary.entries = [entry('r1', 'uploading')];

    await render(<RecordingsLibraryScreen />);

    expect(screen.getByTestId('recording-status-uploading')).toBeTruthy();
    expect(screen.queryByTestId('recording-retry-r1')).toBeNull();
  });
});

/**
 * The retry sits beside the row's target, not inside it, so a screen reader
 * stops on the row and on the retry as two controls.
 */
describe('a recordings row for a screen reader', () => {
  function row(id: string) {
    return screen.getByTestId(`recording-entry-${id}`);
  }

  it('offers upload now as its own control that requeues through the library', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];

    await render(<RecordingsLibraryScreen />);
    const retry = screen.getByRole('button', { name: 'Upload now' });
    expect(within(row('r1')).queryByRole('button', { name: 'Upload now' })).toBeNull();
    await fireEvent.press(retry);

    expect(mockUploadNow).toHaveBeenCalledWith('r1');
    expect(mockUploadNow).toHaveBeenCalledTimes(1);
  });

  vaultIt('offers no upload control while the upload is in flight', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];
    mockLibrary.uploadingId = 'r1';

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByRole('button', { name: 'Upload now' })).toBeNull();
  });

  vaultIt('offers no upload control once the recording is uploaded', async () => {
    mockLibrary.entries = [entry('r1', 'uploaded')];

    await render(<RecordingsLibraryScreen />);

    expect(screen.queryByRole('button', { name: 'Upload now' })).toBeNull();
  });

  vaultIt('names itself by recording, distance, duration and upload status', async () => {
    mockLibrary.entries = [entry('r1', 'failed')];

    await render(<RecordingsLibraryScreen />);
    const label: string = row('r1').props.accessibilityLabel;

    expect(label).toContain('Ride r1');
    expect(label).toContain('30');
    expect(label).toContain('1:00:00');
    expect(label).toContain('recording.library.status.failed');
  });
});
