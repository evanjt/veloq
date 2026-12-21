import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import RecordingsLibraryScreen from '@/app/recordings/index';
import type { RecordingLibraryEntry, RecordingUploadStatus } from '@/types';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

const mockFontScale = { value: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => ({ width: 360, height: 800, scale: 3, fontScale: mockFontScale.value }),
}));

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: true }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/shared/ui', () => {
  const { View, Text, Pressable } = require('react-native');
  return {
    Spinner: jest.requireActual('@/shared/ui/Spinner').Spinner,
    ScreenSafeAreaView: View,
    useBottomClearance: () => 0,
    useScrollEndInset: () => 0,
    EmptyState: ({
      title,
      actionLabel,
      onAction,
      actionTestID,
    }: {
      title: string;
      actionLabel?: string;
      onAction?: () => void;
      actionTestID?: string;
    }) => (
      <View>
        <Text>{title}</Text>
        {actionLabel && onAction ? (
          <Pressable testID={actionTestID} accessibilityRole="button" onPress={onAction}>
            <Text>{actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    ),
  };
});

jest.mock('@/features/recording/components/PermissionUpgradeBanner', () => ({
  PermissionUpgradeBanner: () => null,
}));

jest.mock('@/features/recording/hooks/useRecordingLibrary', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/useRecordingLibrary',
    [
      () => ({
        useRecordingLibrary: () => ({
          entries: mockLibrary.entries,
          isLoading: false,
          uploadingId: mockLibrary.uploadingId,
          uploadNow: mockUploadNow,
          remove: jest.fn(),
          refresh: jest.fn(),
        }),
      }),
      () => ({
        useRecordingLibrary: () => ({
          entries: [
            'localOnly',
            'pending',
            'uploading',
            'uploaded',
            'failed',
            'permissionBlocked',
          ].map((uploadStatus, i) => ({
            id: `r${i}`,
            name: `Harbour ride ${i}`,
            activityType: 'Ride',
            startTime: Date.UTC(2026, 8, 12, 6, 0, 0),
            durationSeconds: 3600,
            distanceMeters: 30000,
            createdAt: Date.UTC(2026, 8, 12, 7, 0, 0),
            uploadStatus,
            retryCount: 0,
          })) as unknown as RecordingLibraryEntry[],
          isLoading: false,
          uploadingId: null,
          uploadNow: jest.fn(),
          remove: jest.fn(),
          refresh: jest.fn(),
        }),
      }),
    ]
  )
);

jest.mock('@/shared/app/source', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/source',
    [
      () => jest.requireActual('@/shared/app/source'),
      () => ({
        sourceFor: () => ({ can: { uploads: false } }),
      }),
    ],
    1
  )
);

const mockUploadNow = jest.fn();

const mockLibrary: { entries: RecordingLibraryEntry[]; uploadingId: string | null } = {
  entries: [],
  uploadingId: null,
};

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

afterAll(settleVariants);

describe('recordingsListRetry', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/hooks/useRecordingLibrary', 0);
    useVariant('@/shared/app/source', 0);
  });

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

  beforeEach(() => {
    jest.clearAllMocks();
    mockLibrary.entries = [];
    mockLibrary.uploadingId = null;
    mockFontScale.value = 1;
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
  });
});
