/**
 * The ride packs a restore still owes: which carrier, which record entry opens them, and whether
 * the athlete has agreed. Held in the engine's settings, so a wipe forgets it.
 */

import { settings } from 'veloqrs';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

/** An offer waiting on a carrier, by the record entry whose key opens it. */
interface OwedPackOffer {
  carrierId: string;
  entryId: string;
  /** The athlete has agreed, so a resume runs it without asking again. */
  consented: boolean;
}

export interface OwedPackLedger {
  read(): OwedPackOffer | null;
  write(value: OwedPackOffer | null): void;
}

const SETTING_OWED_PACKS = '__pack_restore_owed';

export const deviceOwedLedger: OwedPackLedger = {
  read() {
    const raw = settings.getSetting(SETTING_OWED_PACKS);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as Partial<OwedPackOffer>;
      return typeof value.carrierId === 'string' && typeof value.entryId === 'string'
        ? {
            carrierId: value.carrierId,
            entryId: value.entryId,
            consented: value.consented === true,
          }
        : null;
    } catch {
      // empty-on-error: a stored value that does not parse is no owed offer.
      return null;
    }
  },
  write(value) {
    writeSettingNow(SETTING_OWED_PACKS, value ? JSON.stringify(value) : '');
  },
};

/** Forget an owed offer, as a wipe does, so the next athlete is not offered this one's packs. */
export function forgetOwedPackOffer(): void {
  settings.deleteSetting(SETTING_OWED_PACKS);
}
