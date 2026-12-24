/**
 * Scenario: a scanned collection is confirmed, which starts the engine's import job.
 *
 * Expected behaviour: the running job is held out of the foreground once the engine accepted it,
 * and not when it refused, so the background task has the notification texts to post with.
 */

import { FfiWriterHolder, sync } from 'veloqrs';

import { confirmCollectionImport } from '@/shared/native/collectionImport';
import { keepImportRunning } from '@/shared/native/importService';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    FfiImportOrigin: { Share: 0, Opened: 1 },
    sync: { confirmImport: jest.fn() },
  })
);
jest.mock('@/shared/native/importService', () => ({ keepImportRunning: jest.fn() }));

const confirmImport = sync.confirmImport as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('confirmCollectionImport', () => {
  it('holds the job running once the engine accepts the confirmed run', () => {
    confirmImport.mockReturnValue({ started: true });

    expect(confirmCollectionImport(7)).toEqual({ started: true });

    expect(confirmImport).toHaveBeenCalledWith(7);
    expect(keepImportRunning).toHaveBeenCalledTimes(1);
  });

  it('holds nothing when another import is running and the engine refuses', () => {
    confirmImport.mockReturnValue({ started: false, heldBy: FfiWriterHolder.Import });

    expect(confirmCollectionImport(7)).toEqual({ started: false, heldBy: FfiWriterHolder.Import });

    expect(keepImportRunning).not.toHaveBeenCalled();
  });

  it('names a record restore as the holder when it refuses', () => {
    confirmImport.mockReturnValue({ started: false, heldBy: FfiWriterHolder.RecordRestore });

    expect(confirmCollectionImport(7)).toEqual({
      started: false,
      heldBy: FfiWriterHolder.RecordRestore,
    });

    expect(keepImportRunning).not.toHaveBeenCalled();
  });
});
