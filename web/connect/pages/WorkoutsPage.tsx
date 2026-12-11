// The strength workouts: two pages. `#/workouts` lists the saved workouts and the recent sessions,
// with the focused workout previewed at the right. `#/workout/<id>` and `#/workout/new` are the
// builder: the exercise picker at the left and the workout being built beside it, on the form
// width. The catalogue, its search and ranking, last-time sets and what a saved workout holds are
// the phone's; the builder holds the list being built and sends it back through the link when it
// is saved or renamed.

import type { ParseKeys } from 'i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { muscleName } from '../../../src/features/strength/lib/muscleNames';
import { BodyFigure } from '../BodyFigure';
import { refusalText } from '../link';
import { go, replaceRoute, write, type Route } from '../router';
import type { ReadError } from '../query';
import { usePageName } from '../shell/pageName';
import { ReadNotice } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import { filterCount, readFilterText, withFilterText } from '../ui/filterText';
import { useFilterDraft, useLastAnswered } from '../useFilterDraft';
import { useBatch } from '../useBatch';
import { useLeaveGuard } from '../useLeaveGuard';
import { useQueries, useRead, useWrite } from '../useRead';
import type { Methods } from '../schema';
import { settledNow, wallSeconds } from '../fitness';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Chip,
  ChipGroup,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  LinkButton,
  Menu,
  PageHeader,
  PreviewFrame,
  Skeleton,
  TextField,
  useToast,
  type Column,
} from '../ui';
import {
  blankDraft,
  clearedBody,
  editedSet,
  exerciseKey,
  fromGroup,
  fromWorkout,
  isChanged,
  missingFields,
  leavesWorkout,
  movedExercise,
  movedTo,
  namesOf,
  openingPicker,
  pickerAsk,
  reorderStep,
  restoredExercise,
  restoreAsk,
  saveAsk,
  tappedBody,
  setsOfSame,
  toggledEquipment,
  typedNumber,
  withExercise,
  withoutExercise,
  withoutSet,
  withSet,
  withSetsFrom,
  type Draft,
  type DraftExercise,
  type PickerRow,
  type PickerState,
} from '../workoutBuilder';

type Groups = Methods['strength.groups']['result']['groups'];
type Group = Groups[number];
type Workouts = Methods['strength.workouts']['result']['workouts'];
type Workout = Workouts[number];
type Picker = Methods['strength.picker']['result'];

const NO_ROWS: Picker['rows'] = [];

/** The builder's address for a workout not saved yet. */
export const NEW_WORKOUT = 'new';

/** The builder for a new workout. */
const NEW_ROUTE: Route = { screen: 'workout', id: NEW_WORKOUT, query: [] };

/** The reads a workout write changes. */
const WORKOUT_READS = ['strength.workouts', 'strength.workout'];

/** The fields of a set, in the order Enter and Tab move through them. */
const SET_FIELDS = [
  ['reps', 'connectPage.workouts.reps'],
  ['weight', 'connectPage.workouts.weight'],
  ['durationSecs', 'connectPage.workouts.secs'],
] as const;

type SetKey = (typeof SET_FIELDS)[number][0];

/**
 * The draft the builder about to open should start with. A recent session is started from on the
 * list page, so the draft it gives crosses to the builder through here.
 */
let handoff: Draft | null = null;

const cardId = (exercise: number) => `workout-card-${exercise}`;
const fieldId = (exercise: number, set: number, key: SetKey) => `set-${exercise}-${set}-${key}`;

/** One read of the query layer: the value, or null until it arrives or when it fails, and why. */
function useLoaded<T>(
  method: keyof Methods,
  params: object | null,
  pick: (answer: never) => T = (answer) => answer as T
): { value: T | null; failed: boolean; error: ReadError | null; retry: () => void } {
  const read = useRead(method, params as never);
  const answer = read.data;
  const value = useMemo(
    () => (answer === undefined ? null : pick(answer as never)),
    // `pick` is a new function each render; the answer is what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [answer]
  );
  return {
    value,
    failed: read.error !== null && answer === undefined,
    error: read.error,
    retry: read.retry,
  };
}

/** What a failed read shows in place, with the way to ask again. */
function Failed({ error, retry }: { error: ReadError | null; retry: () => void }) {
  const { t } = useTranslation();
  if (!error) return null;
  return <ReadNotice error={error} subject={t('connectPage.workouts.heading')} onRetry={retry} />;
}

/**
 * A number field that keeps what is typed, so `42.` stays while the next digit is on its way, and
 * hands the draft a value only when the text is one. A value changed from outside replaces the text.
 */
function SetField(props: {
  id: string;
  label: string;
  value: number | null;
  onCommit: (value: number | null) => void;
  onEnter: () => void;
}) {
  const [typedText, setText] = useState(props.value === null ? '' : String(props.value));
  const text =
    typedNumber(typedText) === props.value
      ? typedText
      : props.value === null
        ? ''
        : String(props.value);
  return (
    <TextField
      id={props.id}
      hideLabel
      label={props.label}
      inputMode="decimal"
      value={text}
      onChange={(next) => {
        const value = typedNumber(next);
        if (value === undefined) return;
        setText(next);
        props.onCommit(value);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        props.onEnter();
      }}
    />
  );
}

export function WorkoutsPage({ route }: { route: Route }) {
  return route.screen === 'workout' ? (
    <WorkoutBuilder route={route} />
  ) : (
    <WorkoutsList route={route} />
  );
}

/**
 * Deleting saved workouts, from the list's selection or the builder's menu: the confirm, the
 * deletes as one edit with one undo, and the refusal when the phone declines one. `onDeleted` runs
 * once the deletes are accepted.
 */
function useDeleteWorkouts(onDeleted: (rows: readonly Workout[]) => void) {
  const { t } = useTranslation();
  const queries = useQueries();
  const batch = useBatch(queries, t('connectPage.workouts.failed'), WORKOUT_READS);
  const [deleting, setDeleting] = useState<readonly Workout[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  // A refused delete shows where the other refusals do, once, when the batch reports it.
  const [seenRefusal, setSeenRefusal] = useState<string | null>(null);
  if (batch.refusal !== seenRefusal) {
    setSeenRefusal(batch.refusal);
    if (batch.refusal !== null) setRefused(batch.refusal);
  }

  const remove = async (rows: readonly Workout[]) => {
    setDeleting([]);
    setRefused(null);
    // What the phone holds is read before any delete, because a delete leaves nothing to restore from.
    let held: Methods['strength.workout']['result']['workout'][];
    try {
      held = await Promise.all(
        rows.map(async (row) => (await queries.fetch('strength.workout', { id: row.id })).workout)
      );
    } catch (error) {
      setRefused(refusalText(error, t));
      return;
    }
    const deleted = await batch.run(
      rows.map((row) => ({ method: 'strength.deleteWorkout', params: { id: row.id } })),
      t('connectPage.workouts.deleted', { count: rows.length }),
      // The accepted deletes are the first answers, and a workout the phone no longer held has nothing to restore.
      (answers) =>
        rows.flatMap((row, at) => {
          const content = held[at];
          return at < answers.length && content
            ? [{ method: 'strength.restoreWorkout' as const, params: restoreAsk(row, content) }]
            : [];
        }),
      t('connectPage.workouts.undo')
    );
    if (deleted) onDeleted(rows);
  };

  const dialog = (
    <ConfirmDialog
      open={deleting.length > 0}
      title={t('connectPage.workouts.confirmDelete', {
        name: deleting.map((row) => row.name).join(', '),
      })}
      description={t('connectPage.workouts.confirmDeleteBody')}
      confirmLabel={t('connectPage.workouts.delete')}
      cancelLabel={t('connectPage.workouts.cancel')}
      variant="destructive"
      onConfirm={() => void remove(deleting)}
      onClose={() => setDeleting([])}
    />
  );
  return { ask: setDeleting, dialog, refused, setRefused };
}

/** The exercise names of the catalogue, read once, and the unit its weights are in. */
function useCatalogue(now: number) {
  const catalogue = useLoaded<Picker>('strength.picker', {
    equipment: [],
    query: '',
    nowWallSeconds: now,
  });
  const names = useMemo(() => namesOf(catalogue.value?.rows ?? NO_ROWS), [catalogue.value]);
  return { catalogue, names, symbol: catalogue.value?.weightSymbol ?? '' };
}

/** The list page: saved workouts and recent sessions, the focused workout previewed beside them. */
function WorkoutsList({ route }: { route: Route }) {
  const { t } = useTranslation();
  const { blocked } = useWrite();
  const labels = useTableLabels();
  // Held for the visit, so the reads' keys do not move on every render.
  const now = useMemo(() => Math.floor(wallSeconds(settledNow())), []);
  const { names } = useCatalogue(now);
  const deletes = useDeleteWorkouts(() => undefined);

  const workouts = useLoaded<Workouts>(
    'strength.workouts',
    {},
    (answer: { workouts: Workouts }) => answer.workouts
  );
  const groups = useLoaded<Groups>(
    'strength.groups',
    { nowWallSeconds: now },
    (answer: { groups: Groups }) => answer.groups
  );
  const filterText = readFilterText(route);
  const [typedFilter, setTypedFilter] = useFilterDraft(filterText, (text) =>
    replaceRoute(withFilterText(route, text))
  );
  const needle = filterText.trim().toLocaleLowerCase();
  const allSaved = workouts.value ?? [];
  const saved = needle
    ? allSaved.filter((row) => row.name.toLocaleLowerCase().includes(needle))
    : allSaved;

  // The preview follows the row the keyboard or the pointer last focused, the first until then.
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const focused = saved.find((row) => row.id === focusedId) ?? saved[0] ?? null;
  const previewRead = useRead('strength.workout', focused === null ? null : { id: focused.id });
  const previewed = previewRead.data?.workout;

  const nameFor = (category: number, name: number | null) =>
    names.get(exerciseKey(category, name)) ?? t('connectPage.workouts.unnamedExercise');
  const groupName = (group: { exercises: DraftExercise[] }) =>
    group.exercises.map((exercise) => nameFor(exercise.category, exercise.name)).join(', ');

  const startFrom = (group: Group) => {
    handoff = fromGroup(group);
    go(NEW_ROUTE);
  };

  const savedColumns: Column<Workout>[] = [
    { key: 'name', header: t('connectPage.columns.name'), clip: true, cell: (row) => row.name },
    {
      key: 'exercises',
      header: t('connectPage.strength.colExercises'),
      numeric: true,
      cell: (row) => String(row.exerciseCount),
    },
    {
      key: 'sets',
      header: t('connectPage.strength.colSets'),
      numeric: true,
      cell: (row) => String(row.setCount),
    },
  ];
  const recentColumns: Column<Group>[] = [
    {
      key: 'exercises',
      header: t('connectPage.strength.colExercises'),
      clip: true,
      cell: groupName,
    },
    {
      key: 'times',
      header: t('connectPage.workouts.colDone'),
      numeric: true,
      cell: (row) => t('connectPage.workouts.times', { times: row.times }),
    },
    {
      key: 'start',
      header: t('connectPage.workouts.colStart'),
      label: t('connectPage.workouts.startFrom'),
      cell: (row) => (
        <Button size="sm" variant="secondary" onClick={() => startFrom(row)}>
          {t('connectPage.workouts.startFrom')}
        </Button>
      ),
    },
  ];

  return (
    <section id="workouts">
      <PageHeader
        primary={
          <LinkButton id="workouts-new" variant="primary" size="sm" href={write(NEW_ROUTE)}>
            {t('connectPage.workouts.blank')}
          </LinkButton>
        }
      />
      {deletes.refused ? <ErrorState title={deletes.refused} /> : null}
      <div className="workouts-list">
        <div className="workouts-lists">
          <Card label={t('connectPage.workouts.saved')}>
            <CardHeader title={t('connectPage.workouts.saved')} />
            {workouts.failed ? <Failed error={workouts.error} retry={workouts.retry} /> : null}
            {workouts.value === null && !workouts.failed ? (
              <Skeleton shape="rows" lines={4} label={t('connectPage.read.loading')} />
            ) : workouts.value?.length === 0 ? (
              <EmptyState title={t('connectPage.workouts.noneSaved')} />
            ) : (
              <DataTable
                label={t('connectPage.workouts.saved')}
                tableId="workouts-saved"
                labels={labels}
                filter={{
                  id: 'workouts-search',
                  label: t('connectPage.filter.workouts'),
                  clearLabel: t('connectPage.filter.clear'),
                  value: typedFilter,
                  onChange: setTypedFilter,
                  count: filterCount(saved.length, allSaved.length),
                  countText: (count) => t('connectPage.filter.count', count),
                }}
                columns={savedColumns}
                rows={saved}
                rowKey={(row) => row.id}
                selectedKey={focused?.id ?? null}
                onRowClick={(row) => setFocusedId(row.id)}
                onActiveChange={(row) => setFocusedId(row.id)}
                rowAction="open"
                href={(row) => write({ screen: 'workout', id: row.id, query: [] })}
                selectable
                bulkActions={[
                  {
                    key: 'delete',
                    disabledReason: blocked ? t(blocked) : undefined,
                    label: t('connectPage.workouts.delete'),
                    run: (rows) => deletes.ask(rows),
                  },
                ]}
              />
            )}
          </Card>
          <Card label={t('connectPage.workouts.recent')}>
            <CardHeader title={t('connectPage.workouts.recent')} />
            {groups.failed ? <Failed error={groups.error} retry={groups.retry} /> : null}
            <DataTable
              label={t('connectPage.workouts.recent')}
              tableId="workouts-groups"
              labels={labels}
              columns={recentColumns}
              rows={groups.value ?? []}
              rowKey={(row) => row.signature}
            />
          </Card>
        </div>
        <PreviewFrame id="workouts-preview" label={t('connectPage.workouts.preview')}>
          {focused === null ? null : (
            <Card label={focused.name}>
              <div className="workouts-preview-head">
                <h2>{focused.name}</h2>
                <p className="meta">
                  {t('connectPage.workouts.exerciseCount', { count: focused.exerciseCount })}
                  {' · '}
                  {t('connectPage.workouts.setCount', { count: focused.setCount })}
                </p>
              </div>
              <dl className="workouts-preview-list">
                {(previewed?.exercises ?? []).map((exercise, at) => (
                  <div key={`${at}-${exercise.category}-${exercise.name}`}>
                    <dt>{nameFor(exercise.category, exercise.name)}</dt>
                    <dd>{t('connectPage.workouts.setCount', { count: exercise.sets.length })}</dd>
                  </div>
                ))}
              </dl>
              <div className="workouts-preview-actions">
                <LinkButton
                  variant="primary"
                  size="sm"
                  href={write({ screen: 'workout', id: focused.id, query: [] })}
                >
                  {t('connectPage.workouts.edit')}
                </LinkButton>
                <Menu
                  size="sm"
                  label={t('connectPage.activity.actions')}
                  trigger={t('connectPage.activity.more')}
                  items={[
                    {
                      id: 'delete',
                      ...(blocked ? { disabled: true, hint: t(blocked) } : {}),
                      label: t('connectPage.workouts.delete'),
                      onSelect: () => deletes.ask([focused]),
                    },
                  ]}
                />
              </div>
            </Card>
          )}
        </PreviewFrame>
      </div>
      {deletes.dialog}
    </section>
  );
}

/** The builder page: the exercise picker at the left, the workout being built beside it. */
function WorkoutBuilder({ route }: { route: Route }) {
  const { t } = useTranslation();
  const { run: sendWrite, blocked } = useWrite();
  const labels = useTableLabels();
  const toast = useToast();
  const editing = route.id === NEW_WORKOUT ? null : route.id;
  // Held for the visit, so the picker's key does not move on every render.
  const now = useMemo(() => Math.floor(wallSeconds(settledNow())), []);
  const [draft, setDraft] = useState<Draft>(() => handoff ?? blankDraft());
  useEffect(() => {
    handoff = null;
  }, []);
  // What the draft started as: the workout opened, or nothing. Leaving with a different draft asks first.
  const [started, setStarted] = useState<Draft>(blankDraft);
  const [picker, setPicker] = useState<PickerState>(openingPicker);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ category: number; name: number | null } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const focusAfter = useRef<string | null>(null);
  const deletes = useDeleteWorkouts((rows) => {
    if (editing === null || !rows.some((row) => row.id === editing)) return;
    setStarted(draft);
    go({ screen: 'workouts', id: null, query: [] });
  });
  usePageName(draft.name.trim() || (editing === null ? t('connectPage.workouts.blank') : null));

  const workouts = useLoaded<Workouts>(
    'strength.workouts',
    {},
    (answer: { workouts: Workouts }) => answer.workouts
  );
  const groups = useLoaded<Groups>(
    'strength.groups',
    { nowWallSeconds: now },
    (answer: { groups: Groups }) => answer.groups
  );
  const filterText = readFilterText(route);
  const [typedFilter, setTypedFilter] = useFilterDraft(filterText, (text) =>
    replaceRoute(withFilterText(route, text))
  );
  const asked = pickerAsk({ ...picker, query: filterText.trim() }, draft, now);
  const list = useLoaded<Picker>('strength.picker', asked);
  // A new filter's rows are on their way: the table, and the field in its toolbar, stay mounted
  // with the rows already held, so typing is not interrupted.
  const shownList = useLastAnswered(list.value ?? undefined);
  // The whole catalogue is read once so a loaded exercise has its name.
  const { catalogue, names, symbol } = useCatalogue(now);

  // Opening a workout from the address starts the draft from it. The page is
  // keyed by the address, so a different workout is a fresh page.
  const opened = useRead('strength.workout', editing === null ? null : { id: editing });
  const openedWorkout = opened.data?.workout;
  const [startedFrom, setStartedFrom] = useState<unknown>(null);
  if (openedWorkout && openedWorkout !== startedFrom) {
    setStartedFrom(openedWorkout);
    setDraft(fromWorkout(openedWorkout));
    setStarted(fromWorkout(openedWorkout));
  }

  // The last-time sets of the exercise being added: the read lands in the draft once.
  const last = useRead(
    'strength.lastTime',
    adding === null ? null : { ...adding, nowWallSeconds: now }
  );
  if (adding !== null && last.data !== undefined) {
    setDraft((held) =>
      withExercise(held, adding.category, adding.name, last.data?.lastTime?.sets ?? [])
    );
    setAdding(null);
  }

  const changed = isChanged(draft, started);
  useLeaveGuard(route, changed, t('connectPage.workouts.leaveUnsaved'), leavesWorkout);

  // A set added by Enter takes the keyboard once it is on the page.
  useEffect(() => {
    const id = focusAfter.current;
    focusAfter.current = null;
    if (id !== null) document.getElementById(id)?.focus();
  }, [draft]);

  const nameFor = (category: number, name: number | null) =>
    names.get(exerciseKey(category, name)) ?? t('connectPage.workouts.unnamedExercise');
  const groupName = (group: { exercises: DraftExercise[] }) =>
    group.exercises.map((exercise) => nameFor(exercise.category, exercise.name)).join(', ');

  const add = (category: number, name: number | null) => {
    if (last.error) last.retry();
    setAdding({ category, name });
  };

  const [tried, setTried] = useState(false);
  const missing = missingFields(draft);

  const save = async () => {
    if (missing.length > 0) {
      setTried(true);
      return;
    }
    setSaving(true);
    setRefused(null);
    try {
      const { result } = await sendWrite('strength.saveWorkout', saveAsk(draft), {
        invalidates: ['strength.workouts', 'strength.workout'],
      });
      setStarted(draft);
      go({ screen: 'workout', id: result.id, query: [] });
    } catch (error) {
      setRefused(refusalText(error, t));
    } finally {
      setSaving(false);
    }
  };

  const removeExercise = (at: number) => {
    const gone = draft.exercises[at];
    if (!gone) return;
    const next = withoutExercise(draft, at);
    const goneGroups = draft.groups.filter((group) => !next.groups.includes(group));
    setDraft(next);
    toast(
      t('connectPage.workouts.exerciseRemoved', { exercise: nameFor(gone.category, gone.name) }),
      {
        label: t('connectPage.workouts.undo'),
        run: () => setDraft((held) => restoredExercise(held, at, gone, goneGroups)),
      }
    );
  };

  // A move keeps the keyboard on the card that moved, so the next key press moves it again.
  const move = (at: number, by: -1 | 1) => {
    const next = movedExercise(draft, at, by);
    if (next === draft) return;
    focusAfter.current = cardId(at + by);
    setDraft(next);
  };

  const savedRow = editing === null ? undefined : workouts.value?.find((row) => row.id === editing);

  const sources = (groups.value ?? []).map((group) => ({ exercises: group.exercises }));
  const pickerColumns: Column<PickerRow>[] = [
    {
      key: 'name',
      header: t('connectPage.strength.exercise'),
      clip: true,
      cell: (row) =>
        row.usuallyNext ? (
          <>
            {row.displayName} <span className="meta">{t('strength.picker.usuallyNext')}</span>
          </>
        ) : (
          row.displayName
        ),
    },
    {
      key: 'last',
      header: t('connectPage.workouts.colLastDone'),
      numeric: true,
      cell: (row) =>
        row.lastDoneDays === null
          ? ''
          : t('connectPage.workouts.daysAgo', { days: row.lastDoneDays }),
    },
    {
      key: 'add',
      header: t('connectPage.workouts.addExercise'),
      label: t('connectPage.workouts.addExercise'),
      cell: (row) => (
        <Button size="sm" variant="secondary" onClick={() => void add(row.category, row.name)}>
          {t('connectPage.workouts.addExercise')}
        </Button>
      ),
    },
  ];

  return (
    <section id="workouts">
      <header className="workout-builder-head">
        <TextField
          id="workout-name"
          type="text"
          label={t('connectPage.workouts.name')}
          value={draft.name}
          onChange={(name) => setDraft({ ...draft, name })}
        />
        <div className="workout-builder-actions">
          <Button
            variant="primary"
            busy={saving}
            disabled={saving}
            disabledReason={blocked ? t(blocked) : undefined}
            onClick={() => void save()}
          >
            {t('connectPage.workouts.save')}
          </Button>
          {savedRow === undefined ? null : (
            <Menu
              label={t('connectPage.workouts.more')}
              trigger={t('connectPage.workouts.more')}
              items={[
                {
                  id: 'delete',
                  ...(blocked ? { disabled: true, hint: t(blocked) } : {}),
                  label: t('connectPage.workouts.delete'),
                  onSelect: () => deletes.ask([savedRow]),
                },
              ]}
            />
          )}
        </div>
      </header>
      {tried && missing.length > 0 ? (
        <Alert tone="error" id="workout-missing">
          {missing
            .map((field) =>
              t(
                field === 'name'
                  ? 'connectPage.workouts.missingName'
                  : 'connectPage.workouts.missingExercises'
              )
            )
            .join(' ')}
        </Alert>
      ) : null}
      {adding !== null && last.error ? (
        <div id="workout-add-failed">
          <Failed error={last.error} retry={last.retry} />
        </div>
      ) : null}
      {opened.error ? <Failed error={opened.error} retry={opened.retry} /> : null}
      {refused ? <ErrorState title={refused} /> : null}
      {deletes.refused ? <ErrorState title={deletes.refused} /> : null}
      <div className="workout-builder">
        <aside className="workouts-picker" aria-label={t('connectPage.workouts.picker')}>
          <Card label={t('connectPage.workouts.picker')} className="workouts-picker-card">
            <ChipGroup label={t('connectPage.workouts.equipment')}>
              {(shownList?.equipment ?? []).map((slug) => (
                <Chip
                  key={slug}
                  selected={picker.equipment.includes(slug)}
                  onToggle={() => setPicker(toggledEquipment(picker, slug))}
                >
                  {t(`strength.picker.equipment.${slug}` as ParseKeys)}
                </Chip>
              ))}
            </ChipGroup>
            <BodyFigure
              legend={false}
              volumes={(shownList?.muscles ?? []).map((muscle) => ({
                slug: muscle.slug,
                shade: muscle.region === picker.region ? 3 : 1,
              }))}
              shadeCeilings={[]}
              sex={null}
              names={(slug) => muscleName(slug, t)}
              chosen={picker.muscle}
              onChoose={(slug) => setPicker(tappedBody(picker, slug, shownList?.muscles ?? []))}
            />
            {picker.region === null ? (
              <p className="meta">{t('connectPage.workouts.bodyHint')}</p>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setPicker(clearedBody(picker))}>
                {t('strength.picker.clearFilter')}
              </Button>
            )}
            {list.failed ? <Failed error={list.error} retry={list.retry} /> : null}
            <DataTable
              className="workouts-picker-frame"
              dense
              label={t('connectPage.workouts.picker')}
              tableId="workout-picker"
              labels={labels}
              filter={{
                id: 'workout-search',
                label: t('connectPage.filter.exercises'),
                clearLabel: t('connectPage.filter.clear'),
                value: typedFilter,
                onChange: setTypedFilter,
                count:
                  shownList === undefined || catalogue.value === null
                    ? null
                    : filterCount(shownList.rows.length, catalogue.value.rows.length),
                countText: (count) => t('connectPage.filter.count', count),
              }}
              columns={pickerColumns}
              rows={shownList?.rows ?? NO_ROWS}
              rowKey={(row) => exerciseKey(row.category, row.name)}
              onRowClick={(row) => void add(row.category, row.name)}
              onOpen={(row) => void add(row.category, row.name)}
            />
          </Card>
        </aside>
        <div className="workouts-editor">
          {draft.exercises.length === 0 ? (
            <EmptyState title={t('connectPage.workouts.empty')} />
          ) : null}
          <ol id="workout-exercises">
            {draft.exercises.map((exercise, at) => (
              <li
                key={`${at}-${exercise.category}-${exercise.name}`}
                id={cardId(at)}
                className="workout-exercise"
                tabIndex={0}
                data-over={over === at && dragging !== at ? true : undefined}
                data-dragging={dragging === at || undefined}
                onKeyDown={(event) => {
                  const step = reorderStep(event);
                  if (step === null) return;
                  event.preventDefault();
                  move(at, step);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(at);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragging !== null) setDraft(movedTo(draft, dragging, at));
                  setDragging(null);
                  setOver(null);
                }}
              >
                <header className="workout-exercise-head">
                  <span
                    className="workout-exercise-handle"
                    role="img"
                    aria-label={t('connectPage.workouts.dragHandle')}
                    title={t('connectPage.workouts.dragHandle')}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', String(at));
                      const card = event.currentTarget.closest('li');
                      if (card) event.dataTransfer.setDragImage(card, 0, 0);
                      setDragging(at);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                  >
                    {'\u2807'}
                  </span>
                  <h3>{nameFor(exercise.category, exercise.name)}</h3>
                  <div className="workout-exercise-actions">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('connectPage.workouts.up')}
                      title={t('connectPage.workouts.up')}
                      disabled={at === 0}
                      onClick={() => move(at, -1)}
                    >
                      {'\u2191'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('connectPage.workouts.down')}
                      title={t('connectPage.workouts.down')}
                      disabled={at === draft.exercises.length - 1}
                      onClick={() => move(at, 1)}
                    >
                      {'\u2193'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => removeExercise(at)}>
                      {t('connectPage.workouts.removeExercise')}
                    </Button>
                  </div>
                </header>
                <table className="workout-sets">
                  <thead>
                    <tr>
                      <th scope="col">{t('strength.setColumn')}</th>
                      {SET_FIELDS.map(([key, label]) => (
                        <th key={key} scope="col">
                          {t(label as ParseKeys, { unit: symbol })}
                        </th>
                      ))}
                      <td />
                    </tr>
                  </thead>
                  <tbody>
                    {exercise.sets.map((set, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        {SET_FIELDS.map(([key, label], column) => (
                          <td key={key}>
                            <SetField
                              id={fieldId(at, index, key)}
                              label={t(label as ParseKeys, { unit: symbol })}
                              value={set[key] ?? null}
                              onCommit={(value) =>
                                setDraft(editedSet(draft, at, index, key, value))
                              }
                              onEnter={() => {
                                const next = SET_FIELDS[column + 1];
                                if (next) {
                                  document.getElementById(fieldId(at, index, next[0]))?.focus();
                                } else if (index + 1 < exercise.sets.length) {
                                  document.getElementById(fieldId(at, index + 1, 'reps'))?.focus();
                                } else {
                                  focusAfter.current = fieldId(at, index + 1, 'reps');
                                  setDraft(withSet(draft, at));
                                }
                              }}
                            />
                          </td>
                        ))}
                        <td>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('connectPage.workouts.removeSetOf', {
                              set: index + 1,
                              exercise: nameFor(exercise.category, exercise.name),
                            })}
                            onClick={() => setDraft(withoutSet(draft, at, index))}
                          >
                            {t('connectPage.workouts.removeSet')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="workout-exercise-tools">
                  <Button size="sm" onClick={() => setDraft(withSet(draft, at))}>
                    {t('connectPage.workouts.addSet')}
                  </Button>
                  {sources.some((source) => setsOfSame(source.exercises, exercise).length > 0) ? (
                    <Menu
                      size="sm"
                      label={t('connectPage.workouts.chooseSession')}
                      trigger={t('connectPage.workouts.copyFrom')}
                      items={sources.flatMap((source, index) =>
                        setsOfSame(source.exercises, exercise).length > 0
                          ? [
                              {
                                id: String(index),
                                label: groupName(source),
                                onSelect: () =>
                                  setDraft(
                                    withSetsFrom(draft, at, setsOfSame(source.exercises, exercise))
                                  ),
                              },
                            ]
                          : []
                      )}
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
      {deletes.dialog}
    </section>
  );
}
