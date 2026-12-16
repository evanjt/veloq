// The import centre: files, folders and archives are dropped here, anywhere on the page, or chosen,
// and wait in a queue counted and sized until Start. One file goes to the phone as it is; several go
// as one stored zip, so the phone sees one import. Their bytes are drawn as sent against their
// size, what the phone's scan found is counted by class and imported only on the athlete's
// confirmation, and what the import made of each file ends in one table: each activity stored,
// with a link to it, each stored beside a possible duplicate, and each file that failed with the
// phone's reason. The table sorts by start, name or outcome, and one link opens the activity list
// on the rides the import added. A link that dropped mid-send reads as resumed, because the session carries on
// from the phone's byte count. A browser linked without the import right is told so before it
// queues anything.

import type { ParseKeys } from 'i18next';
import { Fragment, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { AWAY_KEY } from './connection';
import { dayText, megabytes } from './format';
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
  setImportQueue,
  useImportQueue,
} from './importQueue';
import {
  DEFAULT_RESULT_SORT,
  RESULT_FILTERS,
  failuresText,
  outcomeCounts,
  nextResultSort,
  noRoomFree,
  resultRows,
  rowsShown,
  sortedRows,
  type ImportOutcome,
  type ResultFilter,
  type ResultRow,
  type ResultSort,
  type ResultSortKey,
} from './importResult';
import { useSportName } from './names';
import { write } from './router';
import { StrengthImport } from './StrengthImport';
import type { ImportPreview, Upload } from './session';
import { uploadTextKey } from './trayRows';
import { Badge, Button, FilePicker, SegmentedControl, type BadgeTone } from './ui';

const TRANSFER_PHASES: readonly Upload['phase'][] = ['hashing', 'sending', 'waiting'];

const STOPPABLE_PHASES: readonly Upload['phase'][] = [
  'hashing',
  'sending',
  'waiting',
  'scanning',
  'previewed',
  'importing',
];

/** Each class the phone's scan counts, in the order the preview lists them. */
const PREVIEW_CLASSES = [
  ['new', 'connectPage.import.classNew'],
  ['enhances', 'connectPage.import.classEnhances'],
  ['held', 'connectPage.import.classHeld'],
  ['notActivity', 'connectPage.import.classNotActivity'],
  ['unsupported', 'connectPage.import.classUnsupported'],
  ['unreadable', 'connectPage.import.classUnreadable'],
] as const satisfies readonly (readonly [keyof ImportPreview['totals'], ParseKeys])[];

/** The linked devices, where a browser's rights are given again. */
const DEVICES_HREF = '#/settings/linked-devices';

/** The queued files listed by name; the rest are counted under the list. */
const QUEUE_LISTED = 50;

const OUTCOME_KEY = {
  stored: 'connectPage.import.outcomeStored',
  duplicate: 'connectPage.import.outcomeDuplicate',
  failed: 'connectPage.import.outcomeFailed',
} as const satisfies Record<ImportOutcome, ParseKeys>;

const FILTER_KEY = {
  all: 'connectPage.import.filterAll',
  stored: 'connectPage.import.outcomeStored',
  duplicate: 'connectPage.import.outcomeDuplicate',
  failed: 'connectPage.import.outcomeFailed',
} as const satisfies Record<ResultFilter, ParseKeys>;

const OUTCOME_TONE = {
  stored: 'good',
  duplicate: 'warning',
  failed: 'bad',
} as const satisfies Record<ImportOutcome, BadgeTone>;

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
  const preview = upload?.phase === 'previewed' ? (upload.preview ?? null) : null;
  const [failedRead, setFailedRead] = useState<Refusal | null>(null);
  const running = upload !== null && STOPPABLE_PHASES.includes(upload.phase);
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
    const sending = queue.entries;
    const file = await importableFrom(sending).catch((error: unknown) => {
      setFailedRead(error instanceof BundleTooLarge ? 'tooLarge' : 'refusedType');
      return null;
    });
    if (!file) return;
    setImportQueue(EMPTY_QUEUE);
    void importArchive(file);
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
      <section id="import">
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
    <section id="import" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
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
          {preview ? (
            <dl id="import-preview">
              {PREVIEW_CLASSES.map(([kind, label]) => (
                <Fragment key={kind}>
                  <dt>{t(label)}</dt>
                  <dd id={`import-preview-${kind}`}>{preview.totals[kind]}</dd>
                </Fragment>
              ))}
            </dl>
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
              <dt>{t('connectPage.import.failedCount')}</dt>
              <dd>{job.failed}</dd>
            </dl>
          ) : null}
          {job ? <ResultTable job={job} /> : null}
        </div>
      ) : null}
    </section>
  );
}

/** The files waiting for Start, counted and sized as the phone will be sent them. */
function QueueList({
  entries,
  blocked,
  onStart,
  onAdd,
}: {
  entries: readonly DroppedEntry[];
  blocked: boolean;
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
        <Button id="import-start" variant="primary" disabled={blocked} onClick={onStart}>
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

const SORT_COLUMNS = [
  ['name', 'connectPage.import.columnFile'],
  ['date', 'connectPage.import.columnStart'],
  ['outcome', 'connectPage.import.columnOutcome'],
] as const satisfies readonly (readonly [ResultSortKey, ParseKeys])[];

const ariaSort = (sort: ResultSort, key: ResultSortKey) =>
  sort.key !== key ? 'none' : sort.dir === 'asc' ? 'ascending' : 'descending';

/** What the import made of each file, sorted and filtered, with the failures to copy. */
function ResultTable({ job }: { job: NonNullable<Upload['job']> }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [sort, setSort] = useState<ResultSort>(DEFAULT_RESULT_SORT);
  const rows = resultRows(job);
  if (rows.length === 0) return null;
  const counts = outcomeCounts(rows);
  const shown = sortedRows(rowsShown(rows, filter), sort);
  return (
    <div id="import-result">
      {job.runId !== null && job.stored > 0 ? (
        <a
          id="import-open-added"
          href={write({
            screen: 'activities',
            id: null,
            query: [['importRun', String(job.runId)]],
          })}
        >
          {t('connectPage.import.openAdded', { count: job.stored })}
        </a>
      ) : null}
      <SegmentedControl
        id="import-filter"
        label={t('connectPage.import.filterLabel')}
        hideLabel
        value={filter}
        options={RESULT_FILTERS.map((value) => ({
          value,
          label: `${t(FILTER_KEY[value])} ${counts[value]}`,
        }))}
        onChange={setFilter}
      />
      {job.failures.length > 0 ? (
        <Button
          id="import-copy-failures"
          variant="secondary"
          onClick={() => void globalThis.navigator?.clipboard?.writeText(failuresText(job))}
        >
          {t('connectPage.import.copyFailures', { count: job.failures.length })}
        </Button>
      ) : null}
      {job.failures.length > 0 ? (
        <aside id="import-failed-panel">
          <h3>{t('connectPage.import.outcomeFailed')}</h3>
          <ul>
            {job.failures.map((failure) => (
              <li key={failure.name}>
                <span className="import-failed-name">{failure.name}</span>
                <span className="import-failed-why">{failure.reason}</span>
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
      <table id="import-result-table">
        <thead>
          <tr>
            {SORT_COLUMNS.slice(0, 2).map(([key, label]) => (
              <SortHeader key={key} id={key} label={t(label)} sort={sort} onSort={setSort} />
            ))}
            <th scope="col">{t('connectPage.import.columnSport')}</th>
            <SortHeader
              id="outcome"
              label={t('connectPage.import.columnOutcome')}
              sort={sort}
              onSort={setSort}
            />
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <ResultLine key={row.outcome === 'failed' ? `failed:${row.name}` : row.id} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A column header that sorts the table by its column when pressed. */
function SortHeader({
  id,
  label,
  sort,
  onSort,
}: {
  id: ResultSortKey;
  label: string;
  sort: ResultSort;
  onSort: (next: ResultSort) => void;
}) {
  return (
    <th scope="col" aria-sort={ariaSort(sort, id)}>
      <Button
        id={`import-sort-${id}`}
        variant="ghost"
        size="sm"
        onClick={() => onSort(nextResultSort(sort, id))}
      >
        {label}
      </Button>
    </th>
  );
}

function ResultLine({ row }: { row: ResultRow }) {
  const { t } = useTranslation();
  const sportName = useSportName();
  if (row.outcome === 'failed') {
    return (
      <tr className="import-failed">
        <td>{row.name}</td>
        <td />
        <td />
        <td>
          <Badge tone={OUTCOME_TONE.failed}>{t(OUTCOME_KEY.failed)}</Badge>{' '}
          <span className="import-reason">{row.reason}</span>
        </td>
      </tr>
    );
  }
  return (
    <tr className={`import-${row.outcome}`}>
      <td>
        <a className="import-activity" href={write({ screen: 'activity', id: row.id, query: [] })}>
          {row.name}
        </a>
      </td>
      <td>{dayText(row.date)}</td>
      <td>{sportName(row.sportType)}</td>
      <td>
        <Badge tone={OUTCOME_TONE[row.outcome]}>{t(OUTCOME_KEY[row.outcome])}</Badge>
      </td>
    </tr>
  );
}
