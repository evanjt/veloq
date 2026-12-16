// One strength session document waiting in the import centre: what the phone read in it, and the two
// things it can become, a saved workout or a finished session, neither chosen beforehand. A finished
// session says where it goes before it is confirmed, and asks for the start and the length the
// document does not hold.

import type { ParseKeys } from 'i18next';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDateTime } from './format';
import { STRENGTH_DOCUMENT_MAX_BYTES, type DroppedEntry } from './importFiles';
import { refusalText } from './notices';
import { write } from './router';
import type { Methods } from './schema';
import { Alert, Button, SegmentedControl, Skeleton, TextField, WriteReason } from './ui';
import { useRead, useWrite } from './useRead';

type Read = Methods['strength.readSession']['result'];
type Imported = Methods['strength.importSession']['result'];
type Choice = 'workout' | 'finished';

const REFUSAL_KEY: Readonly<Record<string, ParseKeys>> = {
  unreadable: 'connectPage.import.strength.unreadable',
  unknownFormat: 'connectPage.import.strength.unknownFormat',
  newerVersion: 'connectPage.import.strength.newerVersion',
  missingColumn: 'connectPage.import.strength.missingColumn',
  outOfRange: 'connectPage.import.strength.outOfRange',
  unknownExercise: 'connectPage.import.strength.unknownExercise',
  noSets: 'connectPage.import.strength.noSets',
  unmatchedExercise: 'connectPage.import.strength.unmatched',
  multiWeekProgram: 'connectPage.import.strength.multiWeek',
  planNotDone: 'connectPage.import.strength.planNotDone',
};

/** The words for an import that stored nothing. */
const OUTCOME_KEY: Readonly<Record<string, ParseKeys>> = {
  noSets: 'connectPage.import.strength.noSets',
  alreadyHeld: 'connectPage.import.strength.alreadyHeld',
  missingStart: 'connectPage.import.strength.missingStart',
  missingLength: 'connectPage.import.strength.missingLength',
  futureStart: 'connectPage.import.strength.futureStart',
};

const KEPT_KEY: Readonly<Record<string, ParseKeys>> = {
  sourceCannotUpload: 'connectPage.import.strength.keptNoSource',
  noUploadScope: 'connectPage.import.strength.keptNoScope',
  autoUploadOff: 'connectPage.import.strength.keptAutoOff',
};

const destinationKey = (keptReason: string | null): ParseKeys =>
  keptReason === null
    ? 'connectPage.import.strength.uploads'
    : (KEPT_KEY[keptReason] ?? 'connectPage.import.strength.keptNoSource');

function Refused({ refusal }: { refusal: NonNullable<Read['refusal']> }) {
  const { t } = useTranslation();
  return (
    <Alert tone="error" id="strength-refused">
      {t(REFUSAL_KEY[refusal.kind] ?? 'connectPage.import.strength.unreadable', {
        column: refusal.column ?? '',
        row: refusal.row ?? '',
        name: refusal.name ?? '',
      })}
    </Alert>
  );
}

export function StrengthImport({ entry, onClose }: { entry: DroppedEntry; onClose: () => void }) {
  const { t } = useTranslation();
  const { file } = entry;
  const tooLarge = file.size > STRENGTH_DOCUMENT_MAX_BYTES;
  const [text, setText] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (tooLarge) return;
    void file.text().then(setText, () => setUnread(true));
  }, [file, tooLarge]);
  const read = useRead(
    'strength.readSession',
    text === null ? null : { text, fileName: file.name }
  );
  return (
    <section id="strength-import-panel">
      <h3>{t('connectPage.import.strength.title')}</h3>
      <p>{file.name}</p>
      {tooLarge ? (
        <Alert tone="error">{t('connectPage.import.strength.tooLarge')}</Alert>
      ) : unread ? (
        <Alert tone="error">{t('connectPage.import.strength.unreadable')}</Alert>
      ) : read.error ? (
        <Alert tone="error">{refusalText(read.error, t)}</Alert>
      ) : text === null || read.data === undefined ? (
        <Skeleton shape="rows" lines={3} label={t('connectPage.read.loading')} />
      ) : read.data.refusal ? (
        <Refused refusal={read.data.refusal} />
      ) : (
        <Choose read={read.data} text={text} fileName={file.name} onClose={onClose} />
      )}
      <Button id="strength-close" variant="secondary" onClick={onClose}>
        {t('connectPage.import.strength.close')}
      </Button>
    </section>
  );
}

function Choose({
  read,
  text,
  fileName,
  onClose,
}: {
  read: Read;
  text: string;
  fileName: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { run, pending, blocked, error } = useWrite();
  const [choice, setChoice] = useState<Choice | null>(null);
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState('');
  const [answer, setAnswer] = useState<Imported | null>(null);
  const preview = read.preview;
  if (!preview) return null;
  const finished = choice === 'finished';
  const startsAt = Math.floor(new Date(start).getTime() / 1000); // true-instant: typed in local time
  const lengthSecs = Math.round(Number(minutes) * 60);
  const missing =
    finished &&
    ((read.needsStart && !Number.isFinite(startsAt)) || (read.needsLength && !(lengthSecs > 0)));
  const send = async () => {
    if (choice === null) return;
    const outcome = await run(
      'strength.importSession',
      {
        text,
        fileName,
        name: name.trim() || null,
        as: choice,
        start: finished && read.needsStart ? startsAt : null,
        lengthSecs: finished && read.needsLength ? lengthSecs : null,
      },
      { invalidates: ['strength.workouts', 'strength.workout'] }
    ).catch(() => null);
    if (outcome) setAnswer(outcome.result);
  };
  if (answer?.outcome === 'saved' || answer?.outcome === 'imported') {
    return <Done answer={answer} onClose={onClose} />;
  }
  return (
    <>
      <p id="strength-preview">
        {t('connectPage.workouts.exerciseCount', { count: preview.exerciseCount })}
        {' · '}
        {t('connectPage.workouts.setCount', { count: preview.setCount })}
        {preview.start === null ? null : ` · ${localDateTime(preview.start * 1000)}`}
      </p>
      <ul>
        {preview.exerciseNames.map((exercise, at) => (
          <li key={`${at}-${exercise}`}>{exercise}</li>
        ))}
      </ul>
      <SegmentedControl<Choice | ''>
        id="strength-choice"
        label={t('connectPage.import.strength.as')}
        value={choice ?? ''}
        options={[
          { value: 'workout', label: t('connectPage.import.strength.asWorkout') },
          {
            value: 'finished',
            label: t('connectPage.import.strength.asFinished'),
            disabled: preview.isPlan,
            reason: t('connectPage.import.strength.planNotDone'),
          },
        ]}
        onChange={(value) => setChoice(value === '' ? null : value)}
      />
      {choice === null ? null : (
        <p className="note">
          {t(
            finished ? destinationKey(read.keptReason) : 'connectPage.import.strength.workoutDetail'
          )}
        </p>
      )}
      <TextField
        id="strength-name"
        label={t('connectPage.columns.name')}
        value={name}
        onChange={setName}
      />
      {finished && read.needsStart ? (
        <TextField
          id="strength-start"
          type="datetime-local"
          label={t('connectPage.import.strength.start')}
          value={start}
          onChange={setStart}
        />
      ) : null}
      {finished && read.needsLength ? (
        <TextField
          id="strength-length"
          type="number"
          min={1}
          label={t('connectPage.import.strength.minutes')}
          value={minutes}
          onChange={setMinutes}
        />
      ) : null}
      {answer && !answer.refusal ? (
        <Alert tone="warning" id="strength-outcome">
          {t(OUTCOME_KEY[answer.outcome] ?? 'connectPage.import.failed')}
        </Alert>
      ) : null}
      {answer?.refusal ? <Refused refusal={answer.refusal} /> : null}
      {answer?.outcome === 'alreadyHeld' && answer.activityId ? (
        <a href={write({ screen: 'activity', id: answer.activityId, query: [] })}>
          {t('connectPage.import.strength.open')}
        </a>
      ) : null}
      {error ? <Alert tone="error">{refusalText(error, t)}</Alert> : null}
      <Button
        id="strength-import"
        variant="primary"
        disabled={choice === null || missing || pending || blocked !== null}
        onClick={() => void send()}
      >
        {t('connectPage.import.confirm')}
      </Button>
      <WriteReason reason={blocked ? t(blocked) : undefined} />
    </>
  );
}

/** What was made, and where a finished session went. */
function Done({ answer, onClose }: { answer: Imported; onClose: () => void }) {
  const { t } = useTranslation();
  const saved = answer.outcome === 'saved';
  const id = saved ? answer.workoutId : answer.activityId;
  // Leaving the panel clears the document, so it is not offered a second time.
  useEffect(() => onClose, [onClose]);
  return (
    <div id="strength-done" role="status">
      <p>
        {t(saved ? 'connectPage.import.strength.saved' : 'connectPage.import.strength.imported')}
      </p>
      {saved ? null : <p className="note">{t(destinationKey(answer.keptReason))}</p>}
      {id ? (
        <a href={write({ screen: saved ? 'workout' : 'activity', id, query: [] })}>
          {t('connectPage.import.strength.open')}
        </a>
      ) : null}
    </div>
  );
}
