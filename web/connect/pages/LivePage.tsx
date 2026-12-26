// The strength session being recorded on the phone, followed from the browser:
// the set to do now, the rest countdown, the neighbouring exercises and the
// whole list. The phone records; the engine applies a tick or an edit from
// either side in order, and this redraws from what the engine answers.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { refusalText } from '../notices';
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
  TextField,
} from '../ui';
import type { Column } from '../ui';
import {
  completeSet,
  liveEdit,
  reopenSet,
  restSeconds,
  setCount,
  typedSet,
  typedValue,
  type LiveEdit,
} from '../liveSession';
import { attemptTime } from '../format';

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

  // The text of each cell's write still in flight, with the value shown when it was sent, so Enter
  // then the blur it causes sends once. An entry is dropped when the write is answered or refused,
  // and ignored once the cell shows another value.
  const inflight = useRef(new Map<string, { text: string; shown: string }>());
  const cells = useRef(new Map<string, HTMLInputElement>());
  // The cell left with text that does not read as a number. It is marked until it reads or Escape.
  const [unread, setUnread] = useState<string | null>(null);

  const typed = (
    at: number,
    index: number,
    column: 'reps' | 'weight',
    field: 'reps' | 'duration' | 'weight',
    text: string,
    shown: string
  ) => {
    const id = `${at}:${index}:${column}`;
    if (text === shown) return;
    const sent = inflight.current.get(id);
    if (sent && sent.shown === shown && sent.text === text) return;
    const value = typedValue(text);
    if (value === undefined) {
      setUnread(id);
      return;
    }
    setUnread(null);
    const mine = { text, shown };
    inflight.current.set(id, mine);
    void edit(typedSet(at, index, field, value)).finally(() => {
      if (inflight.current.get(id) === mine) inflight.current.delete(id);
    });
  };

  // The set being ended and the count the athlete confirms or changes before it is sent.
  const [ending, setEnding] = useState<{ exercise: number; set: number; text: string } | null>(
    null
  );

  const live = answer?.session ?? null;
  const focus = answer?.focus ?? null;
  const symbol = answer?.weightSymbol ?? '';
  const left = restSeconds(focus, now);
  const current = focus?.current ?? null;
  const currentCount = current ? setCount(current) : { timed: false, value: null };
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

  const cell = (row: SetRow, column: 'reps' | 'weight') => {
    const count = setCount(row.set);
    const field = column === 'weight' ? 'weight' : count.timed ? 'duration' : 'reps';
    const shown = String((column === 'reps' ? count.value : row.set.displayWeight) ?? '');
    const id = `${row.at}:${row.index}:${column}`;
    const refusal =
      column === 'reps' ? 'strength.editSet.invalidReps' : 'strength.editSet.invalidWeight';
    const move = (event: KeyboardEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      if (event.key === 'Escape') {
        event.preventDefault();
        input.value = shown;
        inflight.current.delete(id);
        setUnread((current) => (current === id ? null : current));
        input.blur();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        typed(row.at, row.index, column, field, input.value, shown);
        const at = rows.findIndex((each) => each.key === row.key);
        const next = rows[at + 1];
        if (next) {
          const target = cells.current.get(`${next.at}:${next.index}:${column}`);
          target?.focus();
          target?.select?.();
        }
      }
    };
    return (
      <TextField
        hideLabel
        data-cell={column}
        label={
          column === 'reps'
            ? t('connectPage.workouts.reps')
            : t('connectPage.live.weight', { unit: symbol })
        }
        inputMode="decimal"
        defaultValue={shown}
        error={unread === id ? t(refusal) : null}
        style={{ width: column === 'reps' ? '6ch' : '8ch' }}
        key={`${column}${shown}`}
        inputRef={(element) => {
          if (element) cells.current.set(id, element);
          else cells.current.delete(id);
        }}
        onKeyDown={move}
        onBlur={(event) =>
          typed(row.at, row.index, column, field, event.currentTarget.value, shown)
        }
      />
    );
  };

  const endingSet = ending ? live?.exercises[ending.exercise]?.sets[ending.set] : undefined;
  const startEnding = (exercise: number, index: number) => {
    const planned = live?.exercises[exercise]?.sets[index];
    const count = planned ? setCount(planned).value : null;
    const text = count === null || count === undefined ? '' : String(count);
    setEnding({ exercise, set: index, text });
  };

  // A set the phone made done meanwhile (a watch press, a tap on the phone) needs no count.
  if (ending !== null && endingSet?.done === true) setEnding(null);

  const confirmEnding = () => {
    if (!ending) return;
    const value = typedValue(ending.text);
    if (value === undefined) return;
    setEnding(null);
    void edit(completeSet(ending.exercise, ending.set, value));
  };

  const columns: Column<SetRow>[] = [
    {
      key: 'exercise',
      header: t('connectPage.live.exercise'),
      clip: true,
      cell: (row) => (row.first ? `${row.name} · ${row.done}/${row.count}` : ''),
    },
    {
      key: 'set',
      header: t('connectPage.live.set'),
      numeric: true,
      cell: (row) => row.set.workingNo ?? t('strength.recorder.warmUpShort'),
    },
    {
      key: 'reps',
      header: t('connectPage.workouts.reps'),
      numeric: true,
      cell: (row) => cell(row, 'reps'),
    },
    {
      key: 'weight',
      header: t('connectPage.live.weight', { unit: symbol }),
      numeric: true,
      cell: (row) => cell(row, 'weight'),
    },
    {
      key: 'done',
      header: t('connectPage.live.tick'),
      cell: (row) => (
        <Checkbox
          aria-label={t('connectPage.live.doneSet', {
            exercise: row.name,
            set: row.set.workingNo ?? t('strength.recorder.warmUp'),
          })}
          checked={row.set.done}
          onChange={(checked) =>
            checked ? startEnding(row.at, row.index) : void edit(reopenSet(row.at, row.index))
          }
        />
      ),
    },
  ];

  // What each exercise has moved so far, as the engine sums it over the finished sets.
  const volumes = (live?.exercises ?? []).map((exercise, at) => ({
    name: exercise.displayName,
    volume: answer?.exerciseVolumes[at] ?? 0,
  }));
  const liveExercise = here && live ? live.exercises[here.exercise] : null;

  return (
    <section id="live">
      {failed && liveRead.error ? (
        <ReadNotice
          error={liveRead.error}
          subject={t('connectPage.live.heading')}
          onRetry={liveRead.retry}
        />
      ) : null}
      {!answer && !failed && liveRead.loading ? (
        <Skeleton shape="chart" lines={6} label={t('connectPage.read.loading')} />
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
      {ending ? (
        <div id="live-confirm" role="group" aria-label={t('connectPage.live.endSet')}>
          <TextField
            data-cell="confirm"
            label={
              endingSet && setCount(endingSet).timed
                ? t('connectPage.live.countSeconds')
                : t('connectPage.live.countReps')
            }
            inputMode="decimal"
            defaultValue={ending.text}
            key={`${ending.exercise}:${ending.set}`}
            error={
              typedValue(ending.text) === undefined ? t('connectPage.live.countInvalid') : null
            }
            onChange={(value) => setEnding({ ...ending, text: value })}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key === 'Enter') confirmEnding();
              else if (event.key === 'Escape') setEnding(null);
            }}
          />
          <Button id="live-confirm-ok" variant="primary" onClick={confirmEnding}>
            {t('connectPage.live.confirmSet')}
          </Button>
          <Button id="live-confirm-cancel" variant="ghost" onClick={() => setEnding(null)}>
            {t('connectPage.live.cancelSet')}
          </Button>
        </div>
      ) : null}
      {live && focus ? (
        <>
          <div className="live-row">
            <Card id="live-sets" label={t('connectPage.live.all')}>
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
            </Card>
            <Card id="live-now" label={t('connectPage.live.now')}>
              {current && here ? (
                <div id="live-current">
                  <h2 id="live-exercise">{liveExercise?.displayName}</h2>
                  <p id="live-set">
                    {current.warmUp
                      ? t('strength.recorder.warmUp')
                      : t('connectPage.live.setOf', {
                          set: current.setNumber,
                          of: current.setCount,
                        })}
                  </p>
                  <p id="live-values">
                    {currentCount.timed && currentCount.value !== null
                      ? attemptTime(currentCount.value)
                      : (currentCount.value ?? '–')}{' '}
                    × {current.displayWeight ?? '–'} {symbol}
                  </p>
                  <Button
                    id="live-tick"
                    variant="primary"
                    onClick={() => startEnding(here.exercise, here.set)}
                  >
                    {t('connectPage.live.tick')}
                  </Button>
                </div>
              ) : (
                <p id="live-finished">{t('connectPage.live.finished')}</p>
              )}
              {focus.phase === 'rest' && left !== null ? (
                <p id="live-rest" data-time={attemptTime(left)}>
                  {t('connectPage.live.rest', { time: attemptTime(left) })}{' '}
                  <Button
                    id="live-start-set"
                    size="sm"
                    variant="secondary"
                    onClick={() => void edit(liveEdit('endRest'))}
                  >
                    {t('connectPage.live.startSet')}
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
              {focus.previous ? (
                <p id="live-previous" className="meta">
                  {t('connectPage.live.previous', {
                    done: focus.previous.setsDone,
                    of: focus.previous.setCount,
                  })}
                </p>
              ) : null}
              {focus.next ? (
                <p id="live-next" className="meta">
                  {t('connectPage.live.next', {
                    done: focus.next.setsDone,
                    of: focus.next.setCount,
                  })}
                </p>
              ) : null}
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
          </div>
          <Card label={t('connectPage.live.volumeByExercise')}>
            <CardHeader title={t('connectPage.live.volumeByExercise')} />
            <div id="live-chart">
              <Chart
                kind="bar"
                categories={volumes.map((entry) => entry.name)}
                series={[
                  {
                    name: t('connectPage.strength.colVolume', { unit: symbol }),
                    colour: 'var(--colour-chart-series)',
                    values: volumes.map((entry) => entry.volume),
                  },
                ]}
                format={(value) => `${Math.round(value)} ${symbol}`}
                yTitle={symbol}
                label={t('connectPage.live.volumeByExercise')}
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
