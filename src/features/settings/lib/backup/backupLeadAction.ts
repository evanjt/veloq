/**
 * The one action a backup or export surface leads with. A running backup
 * leads with Cancel, whatever the key; a running export has no cancel here and
 * leads with its progress. Otherwise nothing leaves the phone until the
 * recovery key is saved, so an unsaved key leads with Save key, and a saved
 * one with Back up now or Export.
 */

type BackupLeadAction = 'saveKey' | 'backUpNow' | 'cancel' | 'export' | 'exporting';

interface BackupLeadInput {
  keySaved: boolean;
  running: boolean;
  kind: 'backup' | 'export';
}

export function backupLeadAction({ keySaved, running, kind }: BackupLeadInput): BackupLeadAction {
  if (running) return kind === 'export' ? 'exporting' : 'cancel';
  if (!keySaved) return 'saveKey';
  return kind === 'export' ? 'export' : 'backUpNow';
}
