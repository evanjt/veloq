// The strength session being recorded on the phone, followed from the browser:
// the set to do now, the rest countdown, the neighbouring exercises and the
// whole list. The phone records; the engine applies a tick or an edit from
// either side in order, and this redraws from what the engine answers.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { refusalText } from '../link';
import { write } from '../router';
import { ReadNotice } from '../shell/StatePanes';
import { useLiveRead } from '../useLiveSession';
import { useQueries } from '../useRead';
import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  DataTable,
  EmptyState,
  ErrorState,
  Skeleton,
  SplitPane,
  TextField,
} from '../ui';
import type { Column } from '../ui';
import {
  clock,
  completeSet,
  liveEdit,
  reopenSet,
  restRemaining,
  typedSet,
  typedValue,
  type LiveEdit,
} from '../liveSession';

export function LivePage({ nowSeconds = () => Date.now() / 1000 }: { nowSeconds?: () => number }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const liveRead = useLiveRead();
  const answer = liveRead.data ?? null;
  const failed = liveRead.error !== null && answer === null;
  const [refused, setRefused] = useState<string | null>(null);
  const [now, setNow] = useState(() => nowSeconds());

  const resting = answer?.focus?.phase === 'rest';
  useEffect(() => {
    if (!resting) return undefined;
    const tick = setInterval(() => setNow(nowSeconds()), 500);
    return () => clearInterval(tick);
  }, [resting, nowSeconds]);

  const edit = useCallback(
    async (change: LiveEdit) => {
      setRefused(null);
      try {
        // The edit reads the session again, so the page redraws from what the engine answers.
        await queries.write(
          'strength.liveEdit',
          { edit: change },
          { invalidates: ['strength.live'] }
        );
      } catch (error) {
        setRefused(refusalText(error, t));
      }
    },
    [queries, t]
  );

  // Each cell's last text sent or shown, so Enter then the blur it causes sends once.
  const settled = useRef(new Map<string, string>());
  const cells = useRef(new Map<string, HTMLInputElement>());

  const typed = (
    at: number,
    index: number,
    field: 'reps' | 'weight',
    text: string,
    shown: string
  ) => {
    const id = `${at}:${index}:${field}`;
    if (text === (settled.current.get(id) ?? shown)) return;
    const value = typedValue(text);
    if (value === undefined) return;
    settled.current.set(id, text);
    void edit(typedSet(at, index, field, value));
  };

  const live = answer?.session ?? null;
  const focus = answer?.focus ?? null;
  const left = restRemaining(focus, now);
  const current = focus?.current ?? null;
  const here =
    live && live.currentExercise !== null && live.currentSet !== null
      ? { exercise: live.currentExercise, set: live.currentSet }
      : null;

  type SetRow = {
    key: string;
    at: number;
    index: number;
    first: boolean;
    done: number;
    count: number;
    set: NonNullable<typeof live>['exercises'][number]['sets'][number];
    name: string;
  };
  const rows: SetRow[] = (live?.exercises ?? []).flatMap((exercise, at) =>
    exercise.sets.map((set, index) => ({
      key: `${at}:${index}`,
      at,
      index,
      first: index === 0,
      done: exercise.sets.filter((each) => each.done).length,
      count: exercise.sets.length,
      set,
      name: exercise.displayName,
    }))
  );

  const cell = (row: SetRow, field: 'reps' | 'weight') => {
    const shown = String((field === 'reps' ? row.set.reps : row.set.displayWeight) ?? '');
    const id = `${row.at}:${row.index}:${field}`;
    const move = (event: KeyboardEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      if (event.key === 'Escape') {
        event.preventDefault();
        input.value = shown;
        settled.current.delete(id);
        input.blur();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        typed(row.at, row.index, field, input.value, shown);
        const at = rows.findIndex((each) => each.key === row.key);
        const next = rows[at + 1];
        if (next) {
          const target = cells.current.get(`${next.at}:${next.index}:${field}`);
          target?.focus();
          target?.select?.();
        }
      }
    };
    return (
      <TextField
        hideLabel
        data-cell={field}
        label={
          field === 'reps'
            ? t('connectPage.workouts.reps')
            : t('connectPage.live.weight', { unit: live?.weightUnit ?? '' })
        }
        inputMode="decimal"
        defaultValue={shown}
        style={{ width: field === 'reps' ? '6ch' : '8ch' }}
        key={`${field}${shown}`}
        inputRef={(element) => {
          if (element) cells.current.set(id, element);
          else cells.current.delete(id);
        }}
        onKeyDown={move}
        onBlur={(event) => typed(row.at, row.index, field, event.currentTarget.value, shown)}
      />
    );
  };

  const columns: Column<SetRow>[] = [
    {
      key: 'exercise',
      header: t('connectPage.live.exercise'),
      clip: true,
      cell: (row) => (row.first ? `${row.name} · ${row.done}/${row.count}` : ''),
    },
    { key: 'set', header: t('connectPage.live.set'), numeric: true, cell: (row) => row.index + 1 },
    {
      key: 'reps',
      header: t('connectPage.workouts.reps'),
      numeric: true,
      cell: (row) => cell(row, 'reps'),
    },
    {
      key: 'weight',
      header: t('connectPage.live.weight', { unit: live?.weightUnit ?? '' }),
      numeric: true,
      cell: (row) => cell(row, 'weight'),
    },
    {
      key: 'done',
      header: t('connectPage.live.tick'),
      cell: (row) => (
        <Checkbox
          aria-label={t('connectPage.live.doneSet', { exercise: row.name, set: row.index + 1 })}
          checked={row.set.done}
          onChange={(checked) =>
            void edit(checked ? completeSet(row.at, row.index) : reopenSet(row.at, row.index))
          }
        />
      ),
    },
  ];

  // What each exercise has moved so far: the weight of its finished sets times their reps.
  const volumes = (live?.exercises ?? []).map((exercise) => ({
    name: exercise.displayName,
    kg: exercise.sets
      .filter((set) => set.done)
      .reduce((sum, set) => sum + (set.weightKg ?? 0) * (set.reps ?? 0), 0),
  }));
  const liveExercise = here && live ? live.exercises[here.exercise] : null;

  return (
    <section id="live">
      {failed && liveRead.error?.kind === 'unsupported' ? (
        <ReadNotice error={liveRead.error} />
      ) : null}
      {failed && liveRead.error?.kind !== 'unsupported' ? (
        <ErrorState title={t('connectPage.live.failed')} />
      ) : null}
      {!answer && !failed && liveRead.loading ? (
        <Skeleton lines={6} label={t('connectPage.read.loading')} />
      ) : null}
      {answer && !live ? (
        <EmptyState
          title={t('connectPage.live.none')}
          detail={t('connectPage.live.noneDetail')}
          action={
            <a href={write({ screen: 'workouts', id: null, query: [] })}>
              {t('connectPage.workouts.heading')}
            </a>
          }
        />
      ) : null}
      {refused ? <ErrorState title={refused} /> : null}
      {live && focus ? (
        <>
          <SplitPane
            label={t('connectPage.live.divider')}
            storageKey="live-split"
            defaultWidth={760}
            minWidth={480}
            maxWidth={1400}
            first={
              <div id="live-sets">
                <DataTable
                  label={t('connectPage.live.all')}
                  tableId="live-sets-table"
                  columns={columns}
                  rows={rows}
                  rowKey={(row) => row.key}
                  rowProps={(row) => ({
                    'data-done': row.set.done,
                    'data-live': here?.exercise === row.at && here?.set === row.index,
                    'data-group-start': row.first,
                  })}
                />
              </div>
            }
            second={
              <Card label={t('connectPage.live.now')}>
                {current && here ? (
                  <div id="live-current">
                    <h2 id="live-exercise">{liveExercise?.displayName}</h2>
                    <p id="live-set">
                      {t('connectPage.live.setOf', {
                        set: current.setNumber,
                        of: current.setCount,
                      })}
                    </p>
                    <p id="live-values">
                      {current.reps ?? '–'} × {current.displayWeight ?? '–'} {current.weightUnit}
                    </p>
                    <Button
                      id="live-tick"
                      variant="primary"
                      onClick={() => void edit(completeSet(here.exercise, here.set))}
                    >
                      {t('connectPage.live.tick')}
                    </Button>
                  </div>
                ) : (
                  <p id="live-finished">{t('connectPage.live.finished')}</p>
                )}
                {left !== null ? (
                  <p id="live-rest">
                    {t('connectPage.live.rest', { time: clock(left) })}{' '}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void edit(liveEdit('endRest'))}
                    >
                      {t('connectPage.live.endRest')}
                    </Button>
                  </p>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void edit(liveEdit('startRest'))}
                  >
                    {t('connectPage.live.startRest')}
                  </Button>
                )}
                <p id="live-neighbours">
                  {focus.previous
                    ? t('connectPage.live.previous', {
                        done: focus.previous.setsDone,
                        of: focus.previous.setCount,
                      })
                    : null}{' '}
                  {focus.next
                    ? t('connectPage.live.next', {
                        done: focus.next.setsDone,
                        of: focus.next.setCount,
                      })
                    : null}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void edit(
                      liveEdit('addSet', { exercise: here?.exercise ?? rows.at(-1)?.at ?? 0 })
                    )
                  }
                >
                  {t('connectPage.workouts.addSet')}
                </Button>
              </Card>
            }
          />
          <Card label={t('connectPage.live.all')}>
            <CardHeader title={t('connectPage.live.all')} />
            <div id="live-chart">
              <Chart
                kind="bar"
                categories={volumes.map((entry) => entry.name)}
                series={[
                  {
                    name: t('connectPage.strength.colVolume'),
                    colour: 'var(--colour-chart-series)',
                    values: volumes.map((entry) => entry.kg),
                  },
                ]}
                format={(value) => `${Math.round(value)} kg`}
                yTitle="kg"
                label={t('connectPage.live.all')}
                empty={t('connectPage.live.none')}
                none="–"
              />
            </div>
          </Card>
        </>
      ) : null}
    </section>
  );
}
