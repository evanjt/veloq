import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

import { formatDateTime } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';

import RecordingDetailScreen from '@/app/recordings/[id]';
import {
  getRecording,
  recordingFitExists,
} from '@/features/recording/lib/storage/recordingLibrary';
import type { RecordingLibraryEntry } from '@/types';
import { useRecordingLibrary } from '@/features/recording/hooks/useRecordingLibrary';
import { goBack } from '@/shared/app/navigation';
import { recordings } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    settings: require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).settings,
  })
);
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: string | Record<string, unknown>) => {
      const recording = require('../../i18n/locales/en-GB.json').recording;
      if (key === 'recording.duration') return recording.duration;
      if (key === 'recording.distance') return recording.distance;
      if (key === 'recording.fields.movingTime') return recording.fields.movingTime;
      if (key === 'recording.fields.avgSpeed') return recording.fields.avgSpeed;
      if (key === 'recording.fields.avgPace') return recording.fields.avgPace;
      if (key === 'recording.fields.distance') return recording.fields.distance;
      return typeof options === 'string'
        ? options
        : options
          ? `${key}:${JSON.stringify(options)}`
          : key;
    },
  }),
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => ({ id: 'r1' }),
  router: { back: jest.fn() },
  // The header is the screen's own, so its overflow menu is drawn where the header would draw it.
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) => {
      const { PaperProvider } = require('react-native-paper');
      return <PaperProvider>{options?.headerRight?.() ?? null}</PaperProvider>;
    },
  },
}));
jest.mock('@/shared/app/navigation', () => ({ goBack: jest.fn() }));
jest.mock('expo-sharing', () => ({
  ...jest.requireActual('expo-sharing'),
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(),
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => false,
}));
jest.mock('@/shared/ui', () => ({
  Card: jest.requireActual('@/shared/ui/Card').Card,
  StatTile: jest.requireActual('@/shared/ui/StatTile').StatTile,
  ScreenSafeAreaView: require('react-native').View,
  useHeroMapHeight: () => 300,
  useScrollEndInset: () => 0,
  EmptyState: ({ title }: { title: string }) => {
    const { Text } = require('react-native');
    return <Text>{title}</Text>;
  },
  ErrorState: () => null,
}));
jest.mock('@/shared/native/useEngineReady', () => ({
  useEngineReady: () => true,
  useEngineOpening: () => false,
}));
jest.mock('@/features/recording/components/RecordingMap', () => ({
  RecordingMap: () => null,
}));
// The stats card renders for real and is only watched, so its props can be read.
const mockStatsCardProps: unknown[] = [];
jest.mock('@/features/recording/components/ActivityStatsCard', () => {
  const actual = jest.requireActual('@/features/recording/components/ActivityStatsCard');
  return {
    ...actual,
    ActivityStatsCard: (props: unknown) => {
      mockStatsCardProps.push(props);
      return actual.ActivityStatsCard(props);
    },
  };
});
jest.mock('@/features/recording', () =>
  require('../__shared__/recordingBarrelStub').withRecordingOverrides()
);
jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  getRecording: jest.fn(),
  recordingFitExists: jest.fn(),
}));
jest.mock('@/features/recording/hooks/useRecordingLibrary', () => ({
  ...jest.requireActual('@/features/recording/hooks/useRecordingLibrary'),
  useRecordingLibrary: jest.fn(),
}));

const ENTRY: RecordingLibraryEntry = {
  id: 'r1',
  kind: 'fit',
  fitPath: '/recordings/r1.fit',
  name: 'Morning ride',
  activityType: 'Ride',
  startTime: 0,
  createdAt: 0,
  durationSeconds: 60,
  distanceMeters: 100,
  uploadStatus: 'pending',
  retryCount: 0,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockStatsCardProps.length = 0;
  (useRecordingLibrary as jest.Mock).mockReturnValue({
    uploadNow: jest.fn(),
    remove: jest.fn(),
    uploadingId: null,
  });
  (getRecording as jest.Mock).mockResolvedValue(ENTRY);
  (recordingFitExists as jest.Mock).mockResolvedValue(true);
  (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
});

/**
 * Opens the header's overflow menu. Its popup is drawn once its open delay has passed. A popup
 * still closing from an earlier press is waited out first, or its rows would answer for the new one.
 */
async function openOverflow() {
  await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull(), {
    timeout: 4000,
  });
  await fireEvent.press(await screen.findByTestId('recording-overflow-menu'));
  await screen.findByRole('menuitem', { name: 'Delete' });
}

/** Opens the header's overflow menu and presses the row named `label` in it. */
async function pressFromOverflow(label: string) {
  await openOverflow();
  await fireEvent.press(await screen.findByRole('menuitem', { name: label }));
}

vaultIt('keeps the named upload control busy while the recording uploads', async () => {
  const view = await render(<RecordingDetailScreen />);
  const upload = await screen.findByRole('button', { name: 'Upload now' });
  expect(upload).toBe(screen.getByTestId('recording-upload-button'));

  (useRecordingLibrary as jest.Mock).mockReturnValue({
    uploadNow: jest.fn(),
    remove: jest.fn(),
    uploadingId: ENTRY.id,
  });
  await view.rerender(<RecordingDetailScreen />);
  expect(screen.getByRole('button', { name: 'Upload now' }).props.accessibilityState.busy).toBe(
    true
  );
  expect(screen.getByTestId('recording-upload-button')).toBeTruthy();
});

vaultIt('labels saved recording stats without input units in imperial mode', async () => {
  (getRecording as jest.Mock).mockResolvedValue({
    ...ENTRY,
    durationSeconds: 1930,
    distanceMeters: 5149,
  });
  await render(<RecordingDetailScreen />);

  expect(await screen.findByText('32:10')).toBeTruthy();
  expect(screen.getByText('3.2 mi')).toBeTruthy();
  expect(screen.getByText('Moving time')).toBeTruthy();
  expect(screen.getByText('Distance')).toBeTruthy();
  expect(screen.queryByText('Duration')).toBeNull();
  expect(screen.queryByText('Duration (minutes)')).toBeNull();
  expect(screen.queryByText('Distance (km)')).toBeNull();
});

vaultIt('draws the saved stats with the review card, and no Recorded row', async () => {
  await render(<RecordingDetailScreen />);
  await screen.findByText('Moving time');

  expect(mockStatsCardProps.at(-1)).toEqual(
    expect.objectContaining({
      activityType: 'Ride',
      summary: expect.objectContaining({ duration: 60, distance: 100, avgPower: null }),
    })
  );
  expect(screen.queryByText('Recorded')).toBeNull();
  expect(
    screen.getByText(`${formatDateTime(ENTRY.startTime)} · recording.library.status.pending`)
  ).toBeTruthy();
});

vaultIt.each([
  ['localOnly', true],
  ['pending', true],
  ['failed', true],
  ['permissionBlocked', true],
  ['uploaded', false],
] as const)(
  'puts the upload status in the caption on a %s recording: %s',
  async (uploadStatus, shown) => {
    (getRecording as jest.Mock).mockResolvedValue({ ...ENTRY, uploadStatus });
    await render(<RecordingDetailScreen />);
    await screen.findByText('Moving time');

    const date = formatDateTime(ENTRY.startTime);
    if (shown) {
      expect(screen.getByText(`${date} · recording.library.status.${uploadStatus}`)).toBeTruthy();
    } else {
      expect(screen.getByText(date)).toBeTruthy();
    }
  }
);

vaultIt('keeps Share and Delete out of the body, in the header overflow', async () => {
  await render(<RecordingDetailScreen />);
  await screen.findByTestId('recording-upload-button');

  expect(screen.queryByText('Share FIT file')).toBeNull();
  expect(screen.queryByText('Delete')).toBeNull();

  await openOverflow();
  expect(await screen.findByRole('menuitem', { name: 'Share FIT file' })).toBeTruthy();
});

it('shows the average speed of a saved ride and the average pace of a saved run', async () => {
  (getRecording as jest.Mock).mockResolvedValue({
    ...ENTRY,
    durationSeconds: 3600,
    distanceMeters: 32186.88,
  });
  const ride = await render(<RecordingDetailScreen />);
  expect(await screen.findByText('20.0 mph')).toBeTruthy();
  expect(screen.getByText('Avg speed')).toBeTruthy();
  await ride.unmount();

  // The engine owns the pace text, so it answers only for the run's own speed, sport and units.
  (recordings.livePace as jest.Mock).mockImplementation(
    (speed: number, sport: string | undefined, isMetric: boolean) => ({
      text: speed === 8046.72 / 3000 && sport === 'Run' && !isMetric ? '10:00 /mi' : '--:--',
    })
  );
  (getRecording as jest.Mock).mockResolvedValue({
    ...ENTRY,
    activityType: 'Run',
    durationSeconds: 3000,
    distanceMeters: 8046.72,
  });
  await render(<RecordingDetailScreen />);
  expect(await screen.findByText('10:00 /mi')).toBeTruthy();
  expect(screen.getByText('Avg pace')).toBeTruthy();
  expect(screen.queryByText('Avg speed')).toBeNull();
});

it.each(['pending', 'uploaded'] as const)('shares a retained %s FIT', async (uploadStatus) => {
  (getRecording as jest.Mock).mockResolvedValue({
    ...ENTRY,
    uploadStatus,
  });
  await render(<RecordingDetailScreen />);
  await pressFromOverflow('Share FIT file');
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
  const [uri, options] = jest.mocked(Sharing.shareAsync).mock.calls[0];
  const name = `Morning ride ${formatLocalDate(new Date(ENTRY.startTime))}.fit`;
  expect(uri.slice(uri.lastIndexOf('/') + 1)).toBe(name);
  expect(options).toEqual(
    expect.objectContaining({ mimeType: 'application/vnd.ant.fit', dialogTitle: name })
  );
  expect(FileSystem.copyAsync).toHaveBeenCalledWith({ from: ENTRY.fitPath, to: uri });
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith(uri, { idempotent: true });
});

vaultIt('says so when the FIT cannot be shared', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('unavailable'));
  await render(<RecordingDetailScreen />);
  await pressFromOverflow('Share FIT file');
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert.mock.calls[0][0]).toBe('export.shareFailedTitle');

  await openOverflow();
  expect(await screen.findByRole('menuitem', { name: 'Share FIT file' })).toBeTruthy();
});

vaultIt.each([
  { kind: 'manual', fitPath: '' },
  { kind: 'fit', fitPath: '' },
  { kind: 'fit', fitPath: ENTRY.fitPath },
])('hides Share without an available FIT: %s', async (fields) => {
  (getRecording as jest.Mock).mockResolvedValue({ ...ENTRY, ...fields });
  (recordingFitExists as jest.Mock).mockResolvedValue(false);
  await render(<RecordingDetailScreen />);
  await screen.findByTestId('recording-detail-date');
  await openOverflow();
  expect(screen.queryByRole('menuitem', { name: 'Share FIT file' })).toBeNull();
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});

vaultIt('does not hand a removed FIT to the share sheet', async () => {
  await render(<RecordingDetailScreen />);
  await openOverflow();
  const share = await screen.findByRole('menuitem', { name: 'Share FIT file' });
  (recordingFitExists as jest.Mock).mockResolvedValue(false);
  await fireEvent.press(share);
  await waitFor(() => expect(recordingFitExists).toHaveBeenCalledTimes(2));
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});

vaultIt('names the selected recording before offering deletion', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<RecordingDetailScreen />);
  await pressFromOverflow('Delete');

  const body = alert.mock.calls[0][1] as string;
  expect(body).toContain('Ride');
  expect(body).toContain(formatDateTime(ENTRY.startTime));
  expect(body).not.toMatch(/\d:\d\d:\d\d/);
  expect(alert.mock.calls[0][2]?.map((button) => button.style)).toContain('cancel');
});

it("offers nothing on another athlete's ride, which reads as not found", async () => {
  (getRecording as jest.Mock).mockResolvedValue(null);
  await render(<RecordingDetailScreen />);

  await screen.findByText('Recording not found');
  expect(screen.queryByText('Share FIT file')).toBeNull();
  expect(screen.queryByText('Delete')).toBeNull();
  expect(screen.queryByText('Upload now')).toBeNull();
});

describe('a share that does not open', () => {
  async function share() {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');
    await waitFor(() => expect(recordingFitExists).toHaveBeenCalledTimes(2));
    return alert;
  }

  vaultIt('says the share failed when the sheet throws', async () => {
    (Sharing.shareAsync as jest.Mock).mockRejectedValueOnce(new Error('no activity'));
    const alert = await share();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0][0]).toBe('export.shareFailedTitle');
    expect(alert.mock.calls[0][1]).toBe('export.shareFailed');
    await openOverflow();
    expect(await screen.findByRole('menuitem', { name: 'Share FIT file' })).toBeTruthy();
  });

  vaultIt('says the device cannot share, apart from a failure', async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(false);
    const alert = await share();
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0][0]).toBe('export.shareFailedTitle');
    expect(alert.mock.calls[0][1]).toBe('export.shareUnavailable');
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  vaultIt('says nothing when the athlete closes the sheet', async () => {
    (Sharing.shareAsync as jest.Mock).mockResolvedValueOnce(undefined);
    const alert = await share();
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalled());
    expect(alert).not.toHaveBeenCalled();
  });
});

describe('a delete that does not land', () => {
  async function confirmDelete(remove: jest.Mock) {
    (useRecordingLibrary as jest.Mock).mockReturnValue({
      uploadNow: jest.fn(),
      remove,
      uploadingId: null,
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Delete');
    const confirm = alert.mock.calls[0][2]?.find((button) => button.style === 'destructive');
    await act(async () => {
      await confirm?.onPress?.();
    });
    return alert;
  }

  it('says the recording was not deleted and stays on it', async () => {
    const remove = jest.fn().mockRejectedValue(new Error('EACCES'));
    const alert = await confirmDelete(remove);

    expect(remove).toHaveBeenCalledWith(ENTRY.id);
    expect(alert).toHaveBeenCalledTimes(2);
    expect(alert.mock.calls[1][0]).toBe('recording.library.deleteFailedTitle');
    expect(alert.mock.calls[1][1]).toBe('recording.library.deleteFailed');
    expect(goBack).not.toHaveBeenCalled();
  });

  it('leaves the screen once the recording is gone', async () => {
    const remove = jest.fn().mockResolvedValue(undefined);
    const alert = await confirmDelete(remove);

    expect(alert).toHaveBeenCalledTimes(1);
    expect(goBack).toHaveBeenCalledTimes(1);
  });
});
