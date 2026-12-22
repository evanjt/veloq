/**
 * Scenario: the first-launch restore asks for the key of a sealed backup the athlete does not have.
 *
 * Expected behaviour: the sheet is opened with Start without it, and choosing it is reported to
 * the caller apart from a refusal. A restore begun elsewhere never offers it.
 */
import {
  askRecoveryKey,
  offerFirstLaunchRestore,
} from '@/features/settings/lib/backup/recoveryKeySheet';
import { openSheet } from '@/shared/app/sheetRequest';
import { RestoreRefusedError } from '@/features/settings/lib/backup/restoreRefusal';

jest.mock('@/shared/app/sheetRequest', () => ({ openSheet: jest.fn() }));

const attempt = jest.fn(async () => false);

describe('offerFirstLaunchRestore', () => {
  beforeEach(() => jest.clearAllMocks());

  it('opens the sheet with Start without it, and reports that choice', async () => {
    (openSheet as jest.Mock).mockResolvedValue({ kind: 'selected', value: 'startWithout' });
    const outcome = await offerFirstLaunchRestore(async () => {
      await askRecoveryKey(attempt);
      throw new RestoreRefusedError('recoveryKeyNeeded');
    });

    expect(outcome).toEqual({ startedWithout: true });
    expect(openSheet).toHaveBeenCalledWith('sheets/recovery-key', {
      attempt,
      startWithout: true,
    });
  });

  it('rethrows a refusal when the athlete only cancelled', async () => {
    (openSheet as jest.Mock).mockResolvedValue({ kind: 'cancelled' });
    await expect(
      offerFirstLaunchRestore(async () => {
        await askRecoveryKey(attempt);
        throw new RestoreRefusedError('recoveryKeyNeeded');
      })
    ).rejects.toBeInstanceOf(RestoreRefusedError);
  });

  it('returns the restore result when it finishes, and leaves later sheets without the option', async () => {
    (openSheet as jest.Mock).mockResolvedValue({ kind: 'selected', value: 'opened' });
    expect(await offerFirstLaunchRestore(async () => 'restored')).toEqual({ result: 'restored' });

    await askRecoveryKey(attempt);
    expect(openSheet).toHaveBeenCalledWith('sheets/recovery-key', { attempt });
  });
});
