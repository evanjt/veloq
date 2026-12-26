/**
 * The `status.backup` answers the backup pane is drawn from. The screenshot run takes each state
 * from these, and the Library suite checks the pane draws each state, so both read one table.
 */

/** A library that has taken no backup, as `status.backup` answers it. */
export const NEVER_BACKUP = {
  exportTrim: { around: 'ends', radiusM: 250, chosen: false },
  homeLat: null,
  homeLng: null,
  radiusM: null,
  suggestion: null,
  notRestored: 0,
  namesNotRestored: 0,
  recordBackupRun: null,
  lastBackupAt: null,
  destinations: [],
  sealed: false,
  recordSealed: false,
  scopes: ['metadata', 'activity', 'wellness'] as ('metadata' | 'activity' | 'wellness')[],
  ridesTotal: 0,
  ridesBackedUp: 0,
  monthsPending: 0,
  monthsTotal: 0,
  resealing: false,
  wellnessWrittenAt: null,
  ridesNoSourceReturns: 0,
  wellnessHeld: false,
  wellnessUnprotected: [],
  catchUp: null,
};

/** A library whose last backup reached two destinations, with 96 of its 120 rides backed up. */
export const TAKEN_BACKUP = {
  ...NEVER_BACKUP,
  lastBackupAt: 1_765_000_000_000,
  destinations: [
    { id: 'device', lastAt: 1_765_000_000_000, behind: false },
    { id: 'webdav', lastAt: 1_764_000_000_000, behind: false },
  ],
  ridesTotal: 120,
  ridesBackedUp: 96,
  monthsTotal: 24,
};

/** The taken backup in each further state a backup capture shows. */
export const BACKUP_CAPTURES = {
  current: TAKEN_BACKUP,
  behind: { ...TAKEN_BACKUP, monthsPending: 3 },
  running: { ...TAKEN_BACKUP, recordBackupRun: 7 },
  leftOut: { ...TAKEN_BACKUP, notRestored: 5 },
};
