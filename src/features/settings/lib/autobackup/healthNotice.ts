/**
 * The one consent line shown before sealed copies of health-platform data go to
 * storage outside the phone.
 *
 * The engine holds which platforms' notices are owed and accepted. This asks
 * for each owed one, records the accept, and sends what was held back for it.
 */

import type { TFunction } from 'i18next';
import { FfiSourceKind, settings } from 'veloqrs';
import { errorMessage } from '@/shared/format/errorMessage';
import { debug } from '@/shared/debug/debug';
import { confirmAction } from '@/shared/ui/dialog';
import { backupCarriers } from './backends/carriers';
import { sendHeldObjects } from './autoBackup';
import { acceptHealthBackupNotice, holdsObjects } from './ridePacks';

const log = debug.create('HealthNotice');

/** How many destinations that would take health data are set up. */
async function outsideDestinations(): Promise<number> {
  let count = 0;
  for (const carrier of backupCarriers) {
    try {
      await carrier.settle?.();
      if (holdsObjects(carrier) && (await carrier.isAvailable())) count += 1;
    } catch (error) {
      // A destination that cannot answer is counted: asking early sends nothing.
      log.warn(`Reading ${carrier.id} failed:`, errorMessage(error));
      count += 1;
    }
  }
  return count;
}

async function owedKinds(connecting: FfiSourceKind | undefined): Promise<FfiSourceKind[]> {
  // With no destination nothing is owed, so the destinations are read only when
  // one of them would make a notice owed.
  if (settings.healthBackupNoticeOwed(1, connecting).length === 0) return [];
  const owed = settings.healthBackupNoticeOwed(await outsideDestinations(), connecting);
  return connecting === undefined ? owed : owed.filter((kind) => kind === connecting);
}

function ask(kind: FfiSourceKind, t: TFunction): Promise<boolean> {
  const name = t(
    kind === FfiSourceKind.AppleHealth ? 'sources.kind.appleHealth' : 'sources.kind.healthConnect'
  );
  return new Promise((resolve) => {
    confirmAction({
      title: t('sources.healthBackupTitle', { name }),
      message: t('sources.healthBackupMessage', { name }),
      confirmLabel: t('sources.healthBackupAccept'),
      cancelLabel: t('common.cancel'),
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

/**
 * Show each owed notice. `connecting` names the platform whose access is about
 * to be asked for, and only its notice is shown; without it every connected
 * platform's owed notice is. Resolves false when the athlete turned one down.
 * An engine that cannot answer resolves true, since the carry holds health data
 * back on its own.
 */
export async function askHealthBackupNotice(
  t: TFunction,
  connecting?: FfiSourceKind
): Promise<boolean> {
  let accepted = false;
  let agreed = true;
  try {
    for (const kind of await owedKinds(connecting)) {
      if (!(await ask(kind, t))) {
        agreed = false;
        break;
      }
      acceptHealthBackupNotice(kind);
      accepted = true;
    }
  } catch (error) {
    log.warn('Asking the health backup notice failed:', errorMessage(error));
  }
  if (accepted) void sendHeldObjects();
  return agreed;
}

/**
 * Asks a health platform for access once its backup notice is accepted. The
 * notice comes before any health permission request, and turning it down asks
 * nothing.
 */
export async function askThenRequestHealth(
  t: TFunction,
  kind: FfiSourceKind,
  request: () => Promise<boolean>
): Promise<boolean> {
  return (await askHealthBackupNotice(t, kind)) && request();
}
