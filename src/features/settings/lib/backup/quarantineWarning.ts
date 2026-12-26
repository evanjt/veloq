/**
 * The warning left in the notification panel when a rebuild lost something the
 * athlete owns. It is one entry under one identifier, never a dialog, and it
 * names only the loss and the way back. A rebuild that lost nothing owned
 * raises nothing. Without the notification permission the entry cannot be
 * posted, and the loss is only logged.
 */
import type { FfiQuarantineReport } from 'veloqrs';

import { i18n } from '@/i18n';

import { postPanelNotice } from '../notifications/panelNotice';
import { quarantineLossText } from './quarantineNotice';

const LIBRARY_REBUILT_WARNING_ID = 'library-rebuilt-warning';
const LIBRARY_REPLACED_WARNING_ID = 'library-replaced-warning';

export async function postQuarantineWarning(report: FfiQuarantineReport | null): Promise<void> {
  const lost = quarantineLossText(report);
  if (lost === null) return;
  await postPanelNotice({
    id: LIBRARY_REBUILT_WARNING_ID,
    title: i18n.t('engine.quarantine.warningTitle'),
    body: i18n.t('engine.quarantine.warningBody', { lost }),
  });
}

/** The library this device remembered is not the one that opened, and no rebuild says why. */
export async function postLibraryReplacedWarning(): Promise<void> {
  await postPanelNotice({
    id: LIBRARY_REPLACED_WARNING_ID,
    title: i18n.t('engine.quarantine.replacedTitle'),
    body: i18n.t('engine.quarantine.replacedBody'),
  });
}
