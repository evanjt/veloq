/**
 * Scenario: a scanned collection is confirmed, which starts the engine's import job the same as
 * a direct start does.
 *
 * Expected behaviour: the running job is held out of the foreground once the engine accepted it,
 * and not when it refused, so the background task has the notification texts to post with.
 */

import { sync } from 'veloqrs';

import { confirmCollectionImport, startCollectionImport } from '../collectionImport';
import { keepImportRunning } from '../importService';

jest.mock('veloqrs', () => ({
  FfiImportOrigin: { Share: 0, Opened: 1 },
  sync: { startImport: jest.fn(), confirmImport: jest.fn() },
}));
jest.mock('../importService', () => ({ keepImportRunning: jest.fn() }));

const startImport = sync.startImport as jest.Mock;
const confirmImport = sync.confirmImport as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('confirmCollectionImport', () => {
  it('holds the job running once the engine accepts the confirmed run', () => {
    confirmImport.mockReturnValue(true);

    expect(confirmCollectionImport(7)).toBe(true);

    expect(confirmImport).toHaveBeenCalledWith(7);
    expect(keepImportRunning).toHaveBeenCalledTimes(1);
  });

  it('holds nothing when another import is running and the engine refuses', () => {
    confirmImport.mockReturnValue(false);

    expect(confirmCollectionImport(7)).toBe(false);

    expect(keepImportRunning).not.toHaveBeenCalled();
  });
});

describe('startCollectionImport', () => {
  it('holds the job running only when the engine started one', () => {
    startImport.mockReturnValueOnce(true).mockReturnValueOnce(false);

    expect(startCollectionImport('file:///rides')).toBe(true);
    expect(startCollectionImport('file:///rides')).toBe(false);

    expect(keepImportRunning).toHaveBeenCalledTimes(1);
  });
});
