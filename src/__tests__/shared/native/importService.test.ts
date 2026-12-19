/**
 * Scenario: an import starts and the native module that holds it running is present, as it is on
 * iOS once the background processing task is registered and on Android with the service.
 *
 * Expected behaviour: the athlete's notification texts, the copying and scanning lines among them,
 * reach the module with the counts left as markers, and its answer is the answer given; a module
 * that throws or is absent answers false. A pick's hold through its copy and scan is asked for and
 * released.
 */

import { keepImportRunning, releaseImportPreparing } from '@/shared/native/importService';

const mockKeepRunning = jest.fn();
let mockModule: { keepRunning: jest.Mock } | null = null;

jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: () => mockModule,
}));
jest.mock('@/i18n', () => ({
  i18n: {
    t: (key: string, values?: Record<string, string>) =>
      values ? [key, ...Object.values(values)].join('|') : key,
  },
}));

beforeEach(() => {
  mockKeepRunning.mockReset();
  mockModule = { keepRunning: mockKeepRunning };
});

describe('keepImportRunning', () => {
  it('hands the module the notification texts with the counts as markers', () => {
    mockKeepRunning.mockReturnValue(true);

    expect(keepImportRunning()).toBe(true);

    expect(mockKeepRunning).toHaveBeenCalledWith(
      {
        channel: 'importCollection.channelName',
        running: 'importCollection.runningTitle',
        done: 'importCollection.doneTitle',
        stopped: 'importCollection.stoppedTitle',
        counts: 'importCollection.storedOfSeen|{stored}|{seen}',
        copying: 'importCollection.copying',
        scanning: 'importCollection.scanning',
        scanCounts: 'importCollection.scanningOf|{seen}|{total}',
        scanSeen: 'importCollection.scanningSeen|{seen}',
      },
      false
    );
  });

  it('asks the module to hold through the copy and the scan for a pick, and lets it go', () => {
    const release = jest.fn();
    mockModule = { keepRunning: mockKeepRunning, releasePreparing: release } as never;
    mockKeepRunning.mockReturnValue(true);

    expect(keepImportRunning(true)).toBe(true);
    expect(mockKeepRunning.mock.calls[0][1]).toBe(true);

    releaseImportPreparing();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('answers false when the module refuses, throws or is absent', () => {
    mockKeepRunning.mockReturnValue(false);
    expect(keepImportRunning()).toBe(false);

    mockKeepRunning.mockImplementation(() => {
      throw new Error('no service');
    });
    expect(keepImportRunning()).toBe(false);

    mockModule = null;
    expect(keepImportRunning()).toBe(false);
  });
});
