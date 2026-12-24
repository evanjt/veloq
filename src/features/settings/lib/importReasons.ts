import type { TFunction } from 'i18next';
import { FfiImportReason } from 'veloqrs';

/**
 * The token each reason the engine refuses an imported file for travels as in a route, the same
 * name the link carries it by, and the sentence that says it.
 */
const IMPORT_REASONS = {
  notActivity: { reason: FfiImportReason.NotActivity, key: 'importReasons.notActivity' },
  route: { reason: FfiImportReason.Route, key: 'importReasons.route' },
  changedSinceScan: {
    reason: FfiImportReason.ChangedSinceScan,
    key: 'importReasons.changedSinceScan',
  },
  leftOut: { reason: FfiImportReason.LeftOut, key: 'importReasons.leftOut' },
  unreadable: { reason: FfiImportReason.Unreadable, key: 'importReasons.unreadable' },
  didNotDecode: { reason: FfiImportReason.DidNotDecode, key: 'importReasons.didNotDecode' },
  notStored: { reason: FfiImportReason.NotStored, key: 'importReasons.notStored' },
  encrypted: { reason: FfiImportReason.Encrypted, key: 'importReasons.encrypted' },
  tooLarge: { reason: FfiImportReason.TooLarge, key: 'importReasons.tooLarge' },
  unsupportedFormat: {
    reason: FfiImportReason.UnsupportedFormat,
    key: 'importReasons.unsupportedFormat',
  },
} as const;

type ImportReasonToken = keyof typeof IMPORT_REASONS;

const TOKENS = Object.keys(IMPORT_REASONS) as ImportReasonToken[];

/** The token a reason travels as in a route. */
export function importReasonToken(reason: FfiImportReason): ImportReasonToken {
  return TOKENS.find((token) => IMPORT_REASONS[token].reason === reason) ?? 'unreadable';
}

/** The reason a route's token names, `undefined` for none or a token no reason has. */
export function importReasonFromToken(token: string | undefined): FfiImportReason | undefined {
  return token !== undefined && Object.hasOwn(IMPORT_REASONS, token)
    ? IMPORT_REASONS[token as ImportReasonToken].reason
    : undefined;
}

/** The sentence a refused file's reason is shown as, or the one that says none was recorded. */
export function importReasonText(t: TFunction, reason: FfiImportReason | undefined): string {
  return reason === undefined
    ? t('importCollection.noReason')
    : t(IMPORT_REASONS[importReasonToken(reason)].key);
}
