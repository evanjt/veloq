import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

import { formatLocalDate } from '@/shared/time/localDay';

import RecordingDetailScreen from '@/app/recordings/[id]';
import {
  getRecording,
  recordingFitExists,
} from '@/features/recording/lib/storage/recordingLibrary';
import type { RecordingLibraryEntry } from '@/types';
import { useRecordingLibrary } from '@/features/recording/hooks/useRecordingLibrary';
import { goBack } from '@/shared/app/navigation';
import { recordings, settings } from 'veloqrs';

// The popup's real open waits on a timer and a measured layout, which a loaded worker misses.
jest.mock('@/shared/ui/ContextMenu', () =>
  require('../__shared__/inlineMenu').contextMenuOpenAtOnce()
);
jest.mock('react-native-paper', () => require('../__shared__/inlineMenu').paperWithInlineMenu());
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
  // The athlete has answered the leave-home-out question, so these shares send at once.
  jest.mocked(settings.getSetting).mockReturnValue('0');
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
    engineActivityId: 'a-r1',
  });
  const trimmed = new Uint8Array([0x0e, 0x10, 0x01, 0x02]).buffer;
  jest
    .mocked(settings.buildActivityFitFile)
    .mockReturnValueOnce({ filename: 'Morning_ride.fit', content: trimmed });
  await render(<RecordingDetailScreen />);
  await pressFromOverflow('Share FIT file');
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
  const [uri, options] = jest.mocked(Sharing.shareAsync).mock.calls[0];
  const name = `Morning ride ${formatLocalDate(new Date(ENTRY.startTime))}.fit`;
  expect(uri.slice(uri.lastIndexOf('/') + 1)).toBe(name);
  expect(options).toEqual(
    expect.objectContaining({ mimeType: 'application/vnd.ant.fit', dialogTitle: name })
  );
  expect(settings.buildActivityFitFile).toHaveBeenCalledWith('a-r1');
  expect(FileSystem.copyAsync).not.toHaveBeenCalled();
  expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
    uri,
    Buffer.from(new Uint8Array(trimmed)).toString('base64'),
    { encoding: FileSystem.EncodingType.Base64 }
  );
});

describe('a share before the leave-home-out question is answered', () => {
  // The stored answers, read back the way the engine keeps them.
  let stored: Map<string, string>;

  beforeEach(() => {
    stored = new Map();
    jest.mocked(settings.getSetting).mockImplementation((key) => stored.get(key));
    jest.mocked(settings.setSettings).mockImplementation((entries) => {
      for (const { key, value } of entries) stored.set(key, value);
    });
    (getRecording as jest.Mock).mockResolvedValue({ ...ENTRY, engineActivityId: 'a-r1' });
    jest.mocked(settings.buildActivityFitFile).mockReturnValue({
      filename: 'Morning_ride.fit',
      content: new Uint8Array([0x0e, 0x10]).buffer,
    });
  });

  /** Presses a button of the question the share opened, by the label it shows. */
  async function answer(label: string) {
    const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? [];
    await act(async () => {
      await buttons.find((button) => button.text === label)?.onPress?.();
    });
  }

  it('asks before the file is built, and sends nothing until the athlete answers', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');

    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        'export.privacyAskTitle',
        'export.privacyAskMessage',
        expect.any(Array),
        expect.anything()
      )
    );
    expect(settings.buildActivityFitFile).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(settings.setSettings).not.toHaveBeenCalled();
  });

  it('asks before a recording with no engine row is read by its path', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (getRecording as jest.Mock).mockResolvedValue(ENTRY);
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');

    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        'export.privacyAskTitle',
        'export.privacyAskMessage',
        expect.any(Array),
        expect.anything()
      )
    );
    expect(settings.buildRecordingFitFile).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('shares the whole track once the athlete chooses it, and asks nothing after', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');
    await waitFor(() => expect(alert).toHaveBeenCalled());

    await answer('export.privacyAskWhole');

    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(settings.setSettings).toHaveBeenCalledWith([
      { key: '__export_privacy_radius_m', value: '0' },
    ]);
    expect(stored.get('__export_privacy_radius_m')).toBe('0');

    alert.mockClear();
    await pressFromOverflow('Share FIT file');
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(2));
    expect(alert).not.toHaveBeenCalled();
  });

  it('shares nothing when the question is dismissed, and asks again next time', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');
    await waitFor(() => expect(alert).toHaveBeenCalled());

    await answer('common.cancel');

    expect(settings.buildActivityFitFile).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(settings.setSettings).not.toHaveBeenCalled();
    expect(stored.has('__export_privacy_radius_m')).toBe(false);

    alert.mockClear();
    await pressFromOverflow('Share FIT file');
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith(
        'export.privacyAskTitle',
        'export.privacyAskMessage',
        expect.any(Array),
        expect.anything()
      )
    );
  });
});

describe('a share the engine will not trim', () => {
  async function pressShare() {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');
    await waitFor(() => expect(alert).toHaveBeenCalled());
    return alert;
  }

  it('says why nothing is shared when the trim leaves too little of the track', async () => {
    (getRecording as jest.Mock).mockResolvedValue({ ...ENTRY, engineActivityId: 'a-r1' });
    jest.mocked(settings.buildActivityFitFile).mockReturnValueOnce(null);

    const alert = await pressShare();

    expect(alert).toHaveBeenCalledWith(
      'export.shareFailedTitle',
      'export.gpxTrimmedAway',
      undefined,
      expect.anything()
    );
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('shares the engine trim of the file by its path when the recording has no engine row', async () => {
    const trimmed = new Uint8Array([0x0e, 0x10, 0x03, 0x04]).buffer;
    jest
      .mocked(settings.buildRecordingFitFile)
      .mockReturnValueOnce({ filename: 'Morning_ride.fit', content: trimmed });
    await render(<RecordingDetailScreen />);
    await pressFromOverflow('Share FIT file');
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(settings.buildRecordingFitFile).toHaveBeenCalledWith(ENTRY.fitPath, ENTRY.name);
    expect(settings.buildActivityFitFile).not.toHaveBeenCalled();
    expect(FileSystem.copyAsync).not.toHaveBeenCalled();
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      expect.any(String),
      Buffer.from(new Uint8Array(trimmed)).toString('base64'),
      { encoding: FileSystem.EncodingType.Base64 }
    );
  });

  it('says why nothing is shared when the engine cannot read the file', async () => {
    jest.mocked(settings.buildRecordingFitFile).mockImplementationOnce(() => {
      throw new Error('The recording file could not be read');
    });

    const alert = await pressShare();

    expect(alert).toHaveBeenCalledWith(
      'export.shareFailedTitle',
      'export.shareFailed',
      undefined,
      expect.anything()
    );
    expect(FileSystem.copyAsync).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it('shares nothing when the engine cannot answer', async () => {
    (getRecording as jest.Mock).mockResolvedValue({ ...ENTRY, engineActivityId: 'a-r1' });
    jest.mocked(settings.buildActivityFitFile).mockImplementationOnce(() => {
      throw new Error('Engine not ready');
    });

    const alert = await pressShare();

    expect(alert).toHaveBeenCalledWith(
      'export.shareFailedTitle',
      'export.shareFailed',
      undefined,
      expect.anything()
    );
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
});

it("offers nothing on another athlete's ride, which reads as not found", async () => {
  (getRecording as jest.Mock).mockResolvedValue(null);
  await render(<RecordingDetailScreen />);

  await screen.findByText('Recording not found');
  expect(screen.queryByText('Share FIT file')).toBeNull();
  expect(screen.queryByText('Delete')).toBeNull();
  expect(screen.queryByText('Upload now')).toBeNull();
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
