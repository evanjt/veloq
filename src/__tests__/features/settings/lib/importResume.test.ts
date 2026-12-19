/**
 * Scenario: a launch opens a library whose import a kill ended part way, and asks the engine to
 * take it up.
 *
 * Expected behaviour: a job the engine starts is held running out of the foreground with the
 * notification's texts, and a copy the app made of the pick in the cache is deleted once that job
 * ends, never while it runs. A collection the app does not own is left alone, and a launch with
 * nothing to take up, or an engine that refuses the read, holds nothing and keeps launching. A
 * scan a kill cut short is held through its end and its copy, which its preview reads, is handed to
 * the import screen and never deleted under it.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { FfiImportPhase, FfiImportRunState, sync } from 'veloqrs';

import { resumeImportAtLaunch } from '@/features/settings/lib/importResume';
import { releaseScan, scanInHand } from '@/features/settings/lib/scanInHand';
import { i18n, initialiseI18n } from '@/i18n';

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///data/app/cache/',
  deleteAsync: jest.fn(async () => undefined),
}));

const STAGED = '/data/app/cache/collection-imports/abc123';
const keepRunning = jest.fn((_texts: Record<string, string>, _preparing: boolean) => true);
const releasePreparing = jest.fn();
const history = sync.importHistory as jest.Mock;
const resume = sync.resumeImport as jest.Mock;
const progress = sync.importProgress as jest.Mock;
const del = FileSystem.deleteAsync as jest.Mock;

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  // Spied on rather than mocked, so every other native module keeps the preset's mock.
  const core = require('expo-modules-core');
  const preset = core.requireOptionalNativeModule;
  jest
    .spyOn(core, 'requireOptionalNativeModule')
    .mockImplementation((name: unknown) =>
      name === 'VeloqImport' ? { keepRunning, releasePreparing } : preset(name)
    );
  progress.mockReturnValue({ phase: FfiImportPhase.Running });
  history.mockReturnValue([{ state: FfiImportRunState.Running }]);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('holds a taken-up import running and deletes its staged pick once the job ends', () => {
  resume.mockReturnValue(STAGED);

  expect(resumeImportAtLaunch()).toBe(STAGED);

  expect(keepRunning).toHaveBeenCalledTimes(1);
  const texts = keepRunning.mock.calls[0]![0];
  expect(texts).toEqual({
    channel: i18n.t('importCollection.channelName'),
    running: i18n.t('importCollection.runningTitle'),
    done: i18n.t('importCollection.doneTitle'),
    stopped: i18n.t('importCollection.stoppedTitle'),
    counts: 'Stored {stored} of {seen}',
    copying: i18n.t('importCollection.copying'),
    scanning: i18n.t('importCollection.scanning'),
    scanCounts: 'Read {seen} of {total}',
    scanSeen: 'Read {seen}',
  });
  expect(keepRunning.mock.calls[0]![1]).toBe(false);
  for (const text of Object.values(texts)) expect(text).not.toMatch(/^importCollection\./);
  jest.advanceTimersByTime(5_000);
  expect(del).not.toHaveBeenCalled();

  progress.mockReturnValue({ phase: FfiImportPhase.Done });
  jest.advanceTimersByTime(1_000);
  expect(del).toHaveBeenCalledTimes(1);
  expect(del).toHaveBeenCalledWith(`file://${STAGED}`, { idempotent: true });
  jest.advanceTimersByTime(5_000);
  expect(del).toHaveBeenCalledTimes(1);
});

it("deletes the document picker's copy of a taken-up archive once the job ends", () => {
  const copy = '/data/app/cache/DocumentPicker/0f1e2d3c.zip';
  resume.mockReturnValue(copy);

  resumeImportAtLaunch();
  jest.advanceTimersByTime(3_000);
  expect(del).not.toHaveBeenCalled();
  progress.mockReturnValue({ phase: FfiImportPhase.Stopped });
  jest.advanceTimersByTime(1_000);

  expect(del).toHaveBeenCalledWith(`file://${copy}`, { idempotent: true });
});

it('holds a taken-up scan until it ends and hands its copy to the import screen', () => {
  history.mockReturnValue([{ runId: 5, state: FfiImportRunState.Scanning }]);
  progress.mockReturnValue({ phase: FfiImportPhase.Scanning });
  resume.mockReturnValue(STAGED);

  resumeImportAtLaunch();

  expect(keepRunning).toHaveBeenLastCalledWith(expect.anything(), true);
  const hand = scanInHand();
  expect(hand?.dir).toBe(`file://${STAGED}`);
  jest.advanceTimersByTime(3_000);
  expect(releasePreparing).not.toHaveBeenCalled();

  history.mockReturnValue([{ runId: 5, state: FfiImportRunState.Previewed }]);
  progress.mockReturnValue({ phase: FfiImportPhase.Idle });
  jest.advanceTimersByTime(5_000);

  expect(releasePreparing).toHaveBeenCalledTimes(1);
  expect(del).not.toHaveBeenCalled();
  releaseScan(hand!);
});

vaultIt('leaves a collection the app did not stage where it is', () => {
  resume.mockReturnValue('/data/app/files/opened-activities/k1-0');

  expect(resumeImportAtLaunch()).toBe('/data/app/files/opened-activities/k1-0');

  expect(keepRunning).toHaveBeenCalledTimes(1);
  progress.mockReturnValue({ phase: FfiImportPhase.Done });
  jest.advanceTimersByTime(5_000);
  expect(del).not.toHaveBeenCalled();
});

vaultIt('holds nothing when no import was left running', () => {
  resume.mockReturnValue(null);

  expect(resumeImportAtLaunch()).toBeNull();

  expect(keepRunning).not.toHaveBeenCalled();
});

vaultIt('keeps launching when the engine refuses the read', () => {
  resume.mockImplementation(() => {
    throw new Error('closed');
  });

  expect(resumeImportAtLaunch()).toBeNull();

  expect(keepRunning).not.toHaveBeenCalled();
});
