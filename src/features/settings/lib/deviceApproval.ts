/**
 * The phone's own lock, asked before an action that gives another device lasting access to the
 * library or writes it out unencrypted. The proof is a value only the lock can produce, so a
 * wrapper that needs it cannot be called without the prompt having been answered.
 *
 * A phone with no screen lock yields no approval, as it does for the recovery key. A refused,
 * cancelled or failed prompt yields none either and the caller leaves things as they were.
 */

import * as LocalAuthentication from 'expo-local-authentication';

import { i18n } from '@/i18n';

import {
  createDeviceAuthenticator,
  type LocalAuthenticator,
} from '@/shared/app/deviceAuthentication';

declare const approved: unique symbol;

/** Proof that the device lock agreed. This guards TypeScript callers only; the engine does not check it. */
export type DeviceApproval = { readonly [approved]: true };

type ApprovalPurpose = 'pairing' | 'widenScope' | 'decryptedExport';

const PROMPTS: Record<ApprovalPurpose, () => string> = {
  pairing: () => i18n.t('backup.pairingAuthPrompt'),
  widenScope: () => i18n.t('backup.widenScopeAuthPrompt'),
  decryptedExport: () => i18n.t('backup.decryptedExportAuthPrompt'),
};

/** Asks the lock for `purpose`; the approval, or null when it refuses. */
export async function requestDeviceApproval(
  purpose: ApprovalPurpose,
  local: LocalAuthenticator = LocalAuthentication
): Promise<DeviceApproval | null> {
  const authenticate = createDeviceAuthenticator(local, PROMPTS[purpose]);
  return (await authenticate()) ? ({} as DeviceApproval) : null;
}
