/**
 * The ride packs a restore still owes: which carrier, which record entry opens them, and whether
 * the athlete has agreed. Held in the engine's settings, so a wipe forgets it.
 */

import { settings } from 'veloqrs';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

/**
 * What a run left owed besides the wellness object, which every resume reaches once no month is
 * owed. An entry with no parts owes the whole offer.
 */
export interface OwedParts {
  months: string[];
  activity: boolean;
}

/** An offer waiting on a carrier, by the record entry whose key opens it. */
interface OwedPackOffer {
  carrierId: string;
  entryId: string;
  /** The athlete has agreed, so a resume runs it without asking again. */
  consented: boolean;
  parts?: OwedParts;
  /**
   * The offer comes from a pack run held for rides the carrier lists and the library lacks, so
   * declining it lets those rides go.
   */
  held?: boolean;
  /** The key id, hex, of the record that opens the packs. Absent means unknown. */
  keyId?: string;
  /**
   * A resume found no held key that opens the record. The value is the key id of the recovery key
   * the phone held then, empty for none, so the mark stands only while that key is unchanged.
   */
  keyRefusedUnder?: string;
}

export interface OwedPackLedger {
  read(): OwedPackOffer | null;
  write(value: OwedPackOffer | null): void;
}

const SETTING_OWED_PACKS = '__pack_restore_owed';

function readParts(raw: unknown): OwedParts | undefined {
  const parts = raw as Partial<OwedParts> | null | undefined;
  if (!parts || !Array.isArray(parts.months) || typeof parts.activity !== 'boolean') {
    return undefined;
  }
  return {
    months: parts.months.filter((month): month is string => typeof month === 'string'),
    activity: parts.activity,
  };
}

const changeListeners = new Set<() => void>();

/** Hear every write to the owed ledger, so a card that shows it never outlives a discard. */
export function onOwedLedgerChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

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
            ...(readParts(value.parts) ? { parts: readParts(value.parts) as OwedParts } : {}),
            ...(value.held === true ? { held: true } : {}),
            ...(typeof value.keyId === 'string' ? { keyId: value.keyId } : {}),
            ...(typeof value.keyRefusedUnder === 'string'
              ? { keyRefusedUnder: value.keyRefusedUnder }
              : {}),
          }
        : null;
    } catch {
      // empty-on-error: a stored value that does not parse is no owed offer.
      return null;
    }
  },
  write(value) {
    writeSettingNow(SETTING_OWED_PACKS, value ? JSON.stringify(value) : '');
    changeListeners.forEach((listener) => listener());
  },
};

/** The engine setting that counts a key's carrier rides deleted, which a pack run reads. */
export const SETTING_RIDES_RELEASED = '__pack_rides_released';

/**
 * Forget an owed offer and the rides let go, as a wipe does, so the next athlete is not offered
 * this one's packs and no run counts a ride deleted on this one's word.
 */
export function forgetOwedPackOffer(): void {
  settings.deleteSetting(SETTING_OWED_PACKS);
  settings.deleteSetting(SETTING_RIDES_RELEASED);
}
