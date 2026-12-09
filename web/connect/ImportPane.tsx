// The import pane: choose or drop files and folders of the types the phone reads, watch them go to
// the phone as bytes sent against their size, read what the phone's scan found in every class, and
// import only on the athlete's confirmation, then read what the import job made of it. Several
// files go as one stored zip, so the phone sees one import. A link that dropped mid-send reads as
// resumed, because the session carries on from the phone's byte count.

import type { ParseKeys } from 'i18next';
import { Fragment, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { AWAY_KEY } from './connection';
import {
  READABLE_ACCEPT,
  importableFrom,
  isReadableName,
  pickedEntries,
  readDropped,
  type DroppedEntry,
} from './importFiles';
import type { ImportPreview, Upload } from './session';
import { Button, FilePicker } from './ui';

const PHASE_KEY = {
  hashing: 'connectPage.import.hashing',
  sending: 'connectPage.import.sending',
  waiting: 'connectPage.import.waiting',
  scanning: 'connectPage.import.scanning',
  previewed: 'connectPage.import.previewed',
  importing: 'connectPage.import.importing',
  finished: 'connectPage.import.finished',
  cancelled: 'connectPage.import.cancelled',
  failed: 'connectPage.import.failed',
} as const satisfies Record<Upload['phase'], ParseKeys>;

const TRANSFER_PHASES: readonly Upload['phase'][] = ['hashing', 'sending', 'waiting'];

/** Whether a file name ends in one of the types the pane takes, however it got there. */
export const isAcceptedFile = isReadableName;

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

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

export function ImportPane({
  upload,
  notice,
  importArchive,
  stopImport,
  confirmImport,
}: {
  upload: Upload | null;
  notice: ParseKeys | null;
  importArchive: (file: File) => Promise<void>;
  stopImport: () => void;
  confirmImport: () => void;
}) {
  const { t } = useTranslation();
  const job = upload?.job ?? null;
  const preview = upload?.phase === 'previewed' ? (upload.preview ?? null) : null;
  const [refused, setRefused] = useState(false);
  const send = async (entries: DroppedEntry[]) => {
    const file = await importableFrom(entries).catch(() => null);
    if (!file) {
      setRefused(true);
      return;
    }
    setRefused(false);
    void importArchive(file);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    void readDropped(event.dataTransfer)
      .then(send)
      .catch(() => setRefused(true));
  };
  return (
    <section id="import" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}>
      <h2>{t('connectPage.import.title')}</h2>
      <p className="note">{t('connectPage.import.note')}</p>
      <FilePicker
        id="import-file"
        label={t('connectPage.import.choose')}
        accept={READABLE_ACCEPT}
        multiple
        onPickMany={(files) => void send(pickedEntries(files))}
      />
      <FilePicker
        id="import-folder"
        label={t('connectPage.import.chooseFolder')}
        accept={READABLE_ACCEPT}
        directory
        onPickMany={(files) => void send(pickedEntries(files))}
      />
      {refused ? (
        <p id="import-notice" className="notice" role="status">
          {t('connectPage.import.refusedType')}
        </p>
      ) : null}
      {notice && !refused ? (
        <p id="import-notice" className="notice" role="status">
          {t(notice)}
        </p>
      ) : null}
      {upload ? (
        <div id="import-upload">
          <p id="import-name">{upload.name}</p>
          <p id="import-status" role="status">
            {t(upload.phase === 'waiting' && upload.away ? AWAY_KEY : PHASE_KEY[upload.phase], {
              done: megabytes(upload.done),
              size: megabytes(upload.size),
            })}
          </p>
          {TRANSFER_PHASES.includes(upload.phase) ? (
            <progress id="import-progress" value={upload.done} max={upload.size} />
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
          {STOPPABLE_PHASES.includes(upload.phase) ? (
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
          {job && job.failures.length > 0 ? (
            <ul id="import-failures">
              {job.failures.map((failure) => (
                <li key={`${failure.name}:${failure.reason}`}>
                  {failure.name}: {failure.reason}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
