/**
 * The one action a backup or export surface leads with. A running backup
 * leads with Cancel, whatever the key; a running export has no cancel here and
 * leads with its progress. An export always leads with Export: the plain file
 * needs no key, and the sheet it opens offers the encrypted form only once the
 * key is saved. A backup waits on the recovery key, so an unsaved key leads
 * with Save key, and a saved one with Back up now.
 */

type BackupLeadAction = 'saveKey' | 'backUpNow' | 'cancel' | 'export' | 'exporting';

interface BackupLeadInput {
  keySaved: boolean;
  running: boolean;
  kind: 'backup' | 'export';
}

export function backupLeadAction({ keySaved, running, kind }: BackupLeadInput): BackupLeadAction {
  if (running) return kind === 'export' ? 'exporting' : 'cancel';
  if (kind === 'export') return 'export';
  if (!keySaved) return 'saveKey';
  return 'backUpNow';
}
