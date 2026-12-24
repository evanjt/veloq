// The import centre: files, folders and archives are dropped here, anywhere on the page, or chosen,
// and wait in a queue counted and sized until Start. One file goes to the phone as it is; several go
// as one stored zip, so the phone sees one import. Their bytes are drawn as sent against their
// size, what the phone's scan found is counted by class and imported only on the athlete's
// confirmation, and what the import did is read from the phone's result: the rides added, the
// possible duplicates and the failed files by reason, each opening its entries a page at a time,
// and one link opens the activity list on the rides the import added. A link that dropped mid-send reads as resumed, because the session carries on
// from the phone's byte count. A browser linked without the import right is told so before it
// queues anything.

import type { ParseKeys } from 'i18next';
import { useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { AWAY_KEY } from './connection';
import { megabytes } from './format';
import {
  BundleTooLarge,
  READABLE_ACCEPT,
  READABLE_AND_STRENGTH_ACCEPT,
  importableFrom,
  isLoneTrack,
  pickedEntries,
  readDropped,
  sendSize,
  type DroppedEntry,
} from './importFiles';
import {
  EMPTY_QUEUE,
  importQueue,
  queueFiles,
  queueRemoved,
  queueSent,
  setImportQueue,
  useImportQueue,
} from './importQueue';
import { noRoomFree } from './importResult';
import { ImportResultPanel } from './ImportResultPanel';
import { ImportPreviewPanel } from './ImportPreviewPanel';
import { StrengthImport } from './StrengthImport';
import type { Upload } from './session';
import { uploadTextKey } from './trayRows';
import { RUNNING_PHASES, TransferBusy } from './upload';
import { Button, FilePicker } from './ui';

const TRANSFER_PHASES: readonly Upload['phase'][] = ['hashing', 'sending', 'waiting'];

/** The phases after the import ran, when the phone can say what it did. */
const SETTLED_PHASES: readonly Upload['phase'][] = ['finished', 'stopped', 'cancelled'];

/** The linked devices, where a browser's rights are given again. */
const DEVICES_HREF = '#/settings/linked-devices';

/** The queued files listed by name; the rest are counted under the list. */
const QUEUE_LISTED = 50;

/** Why the queue cannot be sent as it stands, or null when it can. */
type Refusal = 'refusedType' | 'loneTrack' | 'tooLarge' | 'strengthApart';

const REFUSAL_KEY = {
  refusedType: 'connectPage.import.refusedType',
  loneTrack: 'connectPage.import.loneTrack',
  tooLarge: 'connectPage.import.tooLarge',
  strengthApart: 'connectPage.import.strengthApart',
} as const satisfies Record<Refusal, ParseKeys>;

/** Held by the module, so the panel's clearing on leave keeps one identity. */
const clearQueue = () => setImportQueue(EMPTY_QUEUE);

const KIND_ROWS: readonly (readonly [ParseKeys, ParseKeys])[] = [
  ['connectPage.import.kindFiles', 'connectPage.import.kindFilesDetail'],
  ['connectPage.import.kindFolders', 'connectPage.import.kindFoldersDetail'],
  ['connectPage.import.kindArchives', 'connectPage.import.kindArchivesDetail'],
  ['connectPage.import.kindExports', 'connectPage.import.kindExportsDetail'],
];

export function ImportPane({
  upload,
  notice,
  importArchive,
  stopImport,
  confirmImport,
  takesLoneTracks = true,
  takesStrength = false,
  canImport = null,
}: {
  upload: Upload | null;
  notice: ParseKeys | null;
  importArchive: (file: File) => Promise<void>;
  stopImport: () => void;
  confirmImport: () => void;
  /** Whether the phone reads a lone GPX or TCX file; one that does not reads them in an archive. */
  takesLoneTracks?: boolean;
  /** Whether the phone imports a strength document; one that does not refuses it by type. */
  takesStrength?: boolean;
  /** Whether this browser holds the import right, or null until the phone has said. */
  canImport?: boolean | null;
}) {
  const { t } = useTranslation();
  const queue = useImportQueue();
  const job = upload?.job ?? null;
  const preview = upload?.phase === 'previewed' ? (upload.summary ?? null) : null;
  const [failedRead, setFailedRead] = useState<Refusal | null>(null);
  /** Whether Start has been pressed and its files are still being read into one archive. */
  const [preparing, setPreparing] = useState(false);
  /** The same flag, read at once: a second press before the read ends is not a second import. */
  const preparingRef = useRef(false);
  const running = upload !== null && RUNNING_PHASES.includes(upload.phase);
  const refusal: Refusal | null =
    failedRead ??
    (!takesLoneTracks && isLoneTrack(queue.entries)
      ? 'loneTrack'
      : takesStrength && queue.apart
        ? 'strengthApart'
        : queue.refused.length > 0 || (!takesStrength && (queue.apart || queue.document !== null))
          ? 'refusedType'
          : null);
  const accept = takesStrength ? READABLE_AND_STRENGTH_ACCEPT : READABLE_ACCEPT;
  const add = (entries: DroppedEntry[]) => {
    setFailedRead(null);
    queueFiles(entries);
  };
  const start = async () => {
    if (preparingRef.current) return;
    preparingRef.current = true;
    setPreparing(true);
    // Read at the press, not from the render: a file dropped while the bundle is read is not sent.
    const sending = importQueue().entries;
    let file: File | null = null;
    try {
      file = await importableFrom(sending);
    } catch (error: unknown) {
      setFailedRead(error instanceof BundleTooLarge ? 'tooLarge' : 'refusedType');
    } finally {
      preparingRef.current = false;
      setPreparing(false);
    }
    if (!file) return;
    setImportQueue(queueSent(importQueue(), sending));
    importArchive(file).catch((error: unknown) => {
      // A transfer already running refuses the begin: the files it would have sent wait again.
      if (!(error instanceof TransferBusy)) throw error;
      queueFiles(sending);
    });
  };
  const onDrop = (event: DragEvent) => {
    // Taken here, the drop is not read again by the page's own drop target.
    event.preventDefault();
    void readDropped(event.dataTransfer)
      .then(add)
      .catch(() => setFailedRead('refusedType'));
  };
  if (canImport === false) {
    return (
      <section id="import" data-testid="connect-import">
        <h2>{t('connectPage.import.title')}</h2>
        <div id="import-no-right" className="notice" role="status">
          <h3>{t('connectPage.import.noRightTitle')}</h3>
          <p>{t('connectPage.import.noRight')}</p>
          <p className="note">{t('connectPage.import.noRightWhere')}</p>
          <a id="import-open-devices" href={DEVICES_HREF}>
            {t('connectPage.import.openDevices')}
          </a>
        </div>
        <p id="import-no-right-drop" className="note">
          {t('connectPage.import.noRightDrop')}
        </p>
        <FilePicker
          id="import-file"
          label={t('connectPage.import.choose')}
          accept={READABLE_ACCEPT}
          multiple
          disabled
          onPickMany={() => undefined}
        />
      </section>
    );
  }
  return (
    <section
      id="import"
      data-testid="connect-import"
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <p id="import-drop" className="import-drop">
        {t('connectPage.import.dropPanel')}
      </p>
      <table id="import-kinds">
        <caption>{t('connectPage.import.kindsTitle')}</caption>
        <tbody>
          {KIND_ROWS.map(([what, detail]) => (
            <tr key={what}>
              <th scope="row">{t(what)}</th>
              <td>{t(detail)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">{t('connectPage.import.sealed')}</p>
      <FilePicker
        id="import-file"
        label={t('connectPage.import.choose')}
        variant="primary"
        accept={accept}
        multiple
        onPickMany={(files) => add(pickedEntries(files))}
      />
      <FilePicker
        id="import-folder"
        label={t('connectPage.import.chooseFolder')}
        accept={READABLE_ACCEPT}
        directory
        onPickMany={(files) => add(pickedEntries(files))}
      />
      {refusal ? (
        <p id="import-notice" className="notice" role="status">
          {t(REFUSAL_KEY[refusal])}
        </p>
      ) : null}
      {notice && !refusal ? (
        <p id="import-notice" className="notice" role="status">
          {t(notice)}
        </p>
      ) : null}
      {takesStrength && queue.document ? (
        <StrengthImport
          key={`${queue.document.path}:${queue.document.file.size}`}
          entry={queue.document}
          onClose={clearQueue}
        />
      ) : null}
      {queue.entries.length > 0 ? (
        <QueueList
          entries={queue.entries}
          blocked={running || refusal === 'loneTrack'}
          preparing={preparing}
          onStart={() => void start()}
          onAdd={add}
        />
      ) : null}
      {upload ? (
        <div id="import-upload">
          <p id="import-name">{upload.name}</p>
          <p id="import-status" role="status">
            {t(upload.phase === 'waiting' && upload.away ? AWAY_KEY : uploadTextKey(upload), {
              done: megabytes(upload.done),
              size: megabytes(upload.size),
            })}
          </p>
          {upload.phase === 'failed' && noRoomFree(upload.error) !== null ? (
            <p id="import-no-room" className="notice" role="status">
              {t('connectPage.import.noRoom', { free: megabytes(noRoomFree(upload.error) ?? 0) })}
            </p>
          ) : null}
          {TRANSFER_PHASES.includes(upload.phase) ? (
            <progress id="import-progress" value={upload.done} max={upload.size} />
          ) : null}
          {upload.phase === 'importing' && job ? (
            <p id="import-walked">
              {t('connectPage.import.walked', { count: job.seen })}
              {job.current ? ` · ${job.current}` : null}
            </p>
          ) : null}
          {preview && upload.importId !== undefined ? (
            <ImportPreviewPanel importId={upload.importId} />
          ) : null}
          {preview ? (
            <Button id="import-confirm" onClick={confirmImport}>
              {t('connectPage.import.confirm')}
            </Button>
          ) : null}
          {running ? (
            <Button id="import-cancel" variant="secondary" onClick={stopImport}>
              {t('connectPage.import.cancel')}
            </Button>
          ) : null}
          {job ? (
            <dl id="import-counts">
              <dt>{t('connectPage.import.stored')}</dt>
              <dd>{job.stored}</dd>
              <dt>{t('connectPage.import.alreadyStored')}</dt>
              <dd>{job.alreadyStored}</dd>
              <dt>{t('connectPage.import.classNotActivity')}</dt>
              <dd>{job.notActivity}</dd>
              <dt>{t('connectPage.import.copies')}</dt>
              <dd>{job.copies}</dd>
              <dt>{t('connectPage.import.failedCount')}</dt>
              <dd>{job.failed}</dd>
            </dl>
          ) : null}
          {job && upload.importId !== undefined && SETTLED_PHASES.includes(upload.phase) ? (
            <ImportResultPanel importId={upload.importId} />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** The files waiting for Start, counted and sized as the phone will be sent them. */
function QueueList({
  entries,
  blocked,
  preparing,
  onStart,
  onAdd,
}: {
  entries: readonly DroppedEntry[];
  blocked: boolean;
  /** Whether Start has been pressed and the files are being read, so Start waits for them. */
  preparing: boolean;
  onStart: () => void;
  onAdd: (entries: DroppedEntry[]) => void;
}) {
  const { t } = useTranslation();
  const listed = entries.slice(0, QUEUE_LISTED);
  return (
    <div id="import-queue">
      <div id="import-queue-actions">
        <p id="import-queue-size">
          {t('connectPage.import.queued', {
            count: entries.length,
            size: megabytes(sendSize(entries)),
          })}
        </p>
        {preparing ? (
          <p id="import-preparing" role="status">
            {t('connectPage.import.preparing')}
          </p>
        ) : null}
        <Button
          id="import-remove-all"
          variant="secondary"
          onClick={() => setImportQueue(EMPTY_QUEUE)}
        >
          {t('connectPage.import.removeAll')}
        </Button>
        <FilePicker
          id="import-add-more"
          label={t('connectPage.import.addMore')}
          accept={READABLE_ACCEPT}
          multiple
          onPickMany={(files) => onAdd(pickedEntries(files))}
        />
        <Button
          id="import-start"
          variant="primary"
          disabled={blocked || preparing}
          onClick={onStart}
        >
          {t('connectPage.import.start')}
        </Button>
      </div>
      <aside id="import-before-start">
        <h3>{t('connectPage.import.beforeStartTitle')}</h3>
        <p>{t('connectPage.import.beforeStartBody')}</p>
      </aside>
      <table id="import-queue-table">
        <thead>
          <tr>
            <th scope="col">{t('connectPage.import.columnFile')}</th>
            <th scope="col">{t('connectPage.import.columnSize')}</th>
            <td />
          </tr>
        </thead>
        <tbody id="import-queue-files">
          {listed.map((entry) => (
            <tr key={entry.path}>
              <td>{entry.path}</td>
              <td>{`${megabytes(entry.file.size)} MB`}</td>
              <td>
                <Button
                  className="import-remove"
                  variant="ghost"
                  size="sm"
                  onClick={() => setImportQueue(queueRemoved(importQueue(), entry.path))}
                >
                  {t('connectPage.import.remove')}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length > listed.length ? (
        <p className="note">
          {t('connectPage.import.queuedMore', { count: entries.length - listed.length })}
        </p>
      ) : null}
    </div>
  );
}
