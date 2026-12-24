// What the top bar's tray lists: the session's upload and library export, and the phone's sync
// while it runs. One row for each, with its words, its progress and the page that shows it.

import type { ParseKeys } from 'i18next';

import { megabytes } from './format';
import type { Methods } from './schema';
import type { LibraryExport, Upload } from './session';

export type SyncStatus = Methods['status.sync']['result'];

export type TrayRow = {
  id: 'upload' | 'export' | 'sync';
  /** Whether it is still going, as against a result line the athlete dismisses. */
  running: boolean;
  /** The words for it, with the values they take. */
  text: ParseKeys;
  values: Record<string, string | number>;
  /** Progress in whole units, or null when it has none to show. */
  progress: { value: number; max: number } | null;
  /** Whether the row has a Cancel: only an import has one. */
  cancel: boolean;
  /** The page that shows it in full. */
  href: string;
  /** What the tray shows beside the indicator: megabytes done, or a count. */
  badge: string;
};

const UPLOAD_RUNNING: readonly Upload['phase'][] = [
  'hashing',
  'sending',
  'waiting',
  'scanning',
  'previewed',
  'importing',
];
/** The phases in which bytes are still moving from this browser to the phone. */
const UPLOAD_SENDING: readonly Upload['phase'][] = ['hashing', 'sending', 'waiting'];
const EXPORT_RUNNING: readonly LibraryExport['phase'][] = ['building', 'reading', 'waiting'];

const UPLOAD_TEXT = {
  hashing: 'connectPage.import.hashing',
  sending: 'connectPage.import.sending',
  waiting: 'connectPage.import.waiting',
  scanning: 'connectPage.import.scanning',
  previewed: 'connectPage.import.previewed',
  importing: 'connectPage.import.importing',
  finished: 'connectPage.import.finished',
  stopped: 'connectPage.import.stopped',
  cancelled: 'connectPage.import.cancelled',
  failed: 'connectPage.import.failed',
} as const satisfies Record<Upload['phase'], ParseKeys>;

/** The wording for each reason the phone gave for stopping an import; any other reason reads the general one. */
const STOPPED_TEXT: Record<string, ParseKeys> = {
  unreadable: 'connectPage.import.stoppedUnreadable',
  unstorable: 'connectPage.import.stoppedUnstorable',
  storage: 'connectPage.import.stoppedStorage',
};

/** The line an upload reads as, in the import pane and in the tray. */
export function uploadTextKey(upload: Upload): ParseKeys {
  if (upload.phase === 'stopped')
    return STOPPED_TEXT[upload.job?.stopped ?? ''] ?? UPLOAD_TEXT.stopped;
  return UPLOAD_TEXT[upload.phase];
}

const EXPORT_TEXT = {
  building: 'connectPage.export.building',
  reading: 'connectPage.export.reading',
  waiting: 'connectPage.export.waiting',
  finished: 'connectPage.export.finished',
  failed: 'connectPage.export.failed',
} as const satisfies Record<LibraryExport['phase'], ParseKeys>;

/**
 * The values every export line takes, whichever phase it is in: the rides done while the phone
 * writes (`done`), the bytes saved otherwise, the rides it holds (`activities`) and the size. The
 * pane and the tray both read their line through this, so a key's value names are set once.
 */
export function exportValues(libraryExport: LibraryExport): Record<string, string | number> {
  return {
    done:
      libraryExport.phase === 'building'
        ? libraryExport.ridesDone
        : megabytes(libraryExport.written),
    activities: libraryExport.rides,
    size: megabytes(libraryExport.bytes),
  };
}

export type Transfers = {
  upload: Upload | null;
  libraryExport: LibraryExport | null;
};

/**
 * Whether closing the page now would end a transfer: an upload still being sent, or an export
 * still being saved. A transfer the phone has taken over, or one that ended, is safe to leave.
 */
export function transferRunning({ upload, libraryExport }: Transfers): boolean {
  return (
    (upload !== null && UPLOAD_SENDING.includes(upload.phase)) ||
    (libraryExport !== null && EXPORT_RUNNING.includes(libraryExport.phase))
  );
}

/** The rows to list, the upload first, then the export, then the sync. */
export function trayRows({
  upload,
  libraryExport,
  sync,
}: Transfers & { sync: SyncStatus | null }): TrayRow[] {
  const rows: TrayRow[] = [];
  if (upload) {
    const running = UPLOAD_RUNNING.includes(upload.phase);
    rows.push({
      id: 'upload',
      running,
      text: uploadTextKey(upload),
      values: { done: megabytes(upload.done), size: megabytes(upload.size) },
      progress: UPLOAD_SENDING.includes(upload.phase)
        ? { value: upload.done, max: upload.size }
        : null,
      cancel: running,
      href: '#/library/import',
      badge: `${megabytes(upload.done)} / ${megabytes(upload.size)} MB`,
    });
  }
  if (libraryExport) {
    const running = EXPORT_RUNNING.includes(libraryExport.phase);
    const building = libraryExport.phase === 'building';
    rows.push({
      id: 'export',
      running,
      text: EXPORT_TEXT[libraryExport.phase],
      values: exportValues(libraryExport),
      progress: building ? null : { value: libraryExport.written, max: libraryExport.bytes },
      cancel: false,
      href: '#/library/export',
      badge: building
        ? `${libraryExport.ridesDone} / ${libraryExport.rides}`
        : `${megabytes(libraryExport.written)} / ${megabytes(libraryExport.bytes)} MB`,
    });
  }
  if (sync?.state === 'syncing') {
    rows.push({
      id: 'sync',
      running: true,
      text: 'connectPage.tray.sync',
      values: { done: sync.completed, total: sync.total },
      progress: sync.total > 0 ? { value: sync.completed, max: sync.total } : null,
      cancel: false,
      href: '#/library/status',
      badge: sync.total > 0 ? `${sync.completed} / ${sync.total}` : '',
    });
  }
  return rows;
}
