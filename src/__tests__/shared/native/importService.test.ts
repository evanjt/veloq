/**
 * Scenario: an import starts and the native module that holds it running is present, as it is on
 * iOS once the background processing task is registered and on Android with the service.
 *
 * Expected behaviour: the athlete's notification texts, with the counts left as markers, reach the
 * module, and its answer is the answer given; a module that throws or is absent answers false.
 */

import { keepImportRunning } from '@/shared/native/importService';

const mockKeepRunning = jest.fn();
let mockModule: { keepRunning: jest.Mock } | null = null;

jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: () => mockModule,
}));
jest.mock('@/i18n', () => ({
  i18n: {
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}|${values.stored}|${values.seen}` : key,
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

    expect(mockKeepRunning).toHaveBeenCalledWith({
      channel: 'importCollection.channelName',
      running: 'importCollection.runningTitle',
      done: 'importCollection.doneTitle',
      stopped: 'importCollection.stoppedTitle',
      counts: 'importCollection.storedOfSeen|{stored}|{seen}',
    });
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
