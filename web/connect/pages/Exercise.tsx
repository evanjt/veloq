// One strength exercise: its best set in each session as a chart, and the sessions as a table.

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { muscleName } from '../../../src/features/strength/lib/muscleNames';
import { Chart } from '../charts/Chart';
import type { Methods } from '../schema';
import { strengthPeriodDays } from '../link';
import { go, write, type Route } from '../router';
import { Reading } from '../shell/StatePanes';
import { usePageName } from '../shell/pageName';
import { settledNow, wallSeconds } from '../fitness';
import {
  exerciseMuscles,
  exerciseOf,
  SESSION_COLUMNS,
  SESSION_DEFAULT,
  sessionFirstDescending,
  sessionValue,
  type SessionColumn,
} from '../strengthView';
import { nextOrder, orderRows, readTableOrder, sortProp, writeTableOrder } from '../tableOrder';
import { useTableLabels } from '../tableLabels';
import { Card, CardHeader, DataTable, DetailHeader, EmptyState, type Column } from '../ui';
import { writeSelection } from '../compare';
import { tableFileName } from '../ui/tableCsv';
import { useRead } from '../useRead';
import { dayText, groupedNumber, plainNumber } from '../format';
import type { PageProps } from './types';

type Session = Methods['strength.exercise']['result']['sessions'][number];

/** A best set as its weight and its reps, or the part that is known. */
export function bestSetText(
  set: { weight: number | null; repetitions: number | null },
  reps: (count: number) => string,
  symbol: string
): string {
  const weight = set.weight == null ? null : `${plainNumber(set.weight)} ${symbol}`;
  const count = set.repetitions == null ? null : reps(set.repetitions);
  return [weight, count].filter(Boolean).join(' × ');
}

/** One exercise: the sessions it was done in, each with its best set and estimated one-rep max. */
function ExercisePane({
  known,
  detail,
  muscles,
  route,
  category,
}: {
  route: Route;
  category: number | null;
  known: boolean;
  detail: Methods['strength.exercise']['result'] | undefined;
  muscles: { slug: string; primary: boolean }[];
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const symbol = detail?.weightSymbol ?? '';
  // The engine lists the newest session first; the chart reads oldest to newest.
  const sessions = known ? (detail?.sessions ?? []) : [];
  const order = readTableOrder(route, 'exercise-sessions', SESSION_COLUMNS, SESSION_DEFAULT);
  const oldestFirst = [...sessions].reverse();
  const columns: Column<Session>[] = [
    {
      key: 'date',
      header: t('connectPage.strength.colDate'),
      sortable: true,
      cell: (row) => dayText(row.date),
    },
    {
      key: 'activity',
      header: t('connectPage.strength.colActivity'),
      clip: true,
      cell: (row) => row.activityName,
    },
    {
      key: 'best',
      header: t('connectPage.strength.colBestSet'),
      sortable: true,
      cell: (row) =>
        bestSetText(
          row.bestSet,
          (count) => t('connectPage.strength.bestSetReps', { count }),
          symbol
        ),
    },
    {
      key: 'max',
      header: t('connectPage.strength.colOneRepMax'),
      numeric: true,
      sortable: true,
      cell: (row) =>
        row.estimatedOneRepMax == null ? '' : `${groupedNumber(row.estimatedOneRepMax)} ${symbol}`,
    },
  ];
  const records: [string, string][] = [];
  const held = detail?.records;
  if (held?.bestSet)
    records.push([
      t('strength.bestSet'),
      bestSetText(
        held.bestSet.bestSet,
        (count) => t('connectPage.strength.bestSetReps', { count }),
        symbol
      ),
    ]);
  if (held?.oneRepMax)
    records.push([
      t('strength.estimatedOneRepMax'),
      `${groupedNumber(held.oneRepMax.value)} ${symbol}`,
    ]);
  if (held?.bestVolume)
    records.push([t('strength.bestVolume'), `${groupedNumber(held.bestVolume.value)} ${symbol}`]);
  const facts = [
    sessions.length === 0 ? null : `${t('connectPage.strength.colSessions')}: ${sessions.length}`,
    sessions[0] ? dayText(sessions[0].date) : null,
    held?.bestSet
      ? `${t('strength.bestSet')}: ${bestSetText(
          held.bestSet.bestSet,
          (count) => t('connectPage.strength.bestSetReps', { count }),
          symbol
        )}`
      : null,
  ];
  const compareIds = writeSelection(category === null ? [] : [String(category)]);
  return (
    <section id="exercise">
      {known && category !== null && sessions.length > 0 ? (
        <DetailHeader
          id="exercise-header"
          glyph={null}
          meta={facts.filter(Boolean).join(' · ')}
          actionsLabel={t('connectPage.activity.actions')}
          menu={{
            label: t('connectPage.activity.actions'),
            trigger: t('connectPage.activity.more'),
            groups: {
              open: [
                {
                  id: 'compare-with',
                  label: t('connectPage.compare.open'),
                  href: `#/compare?kind=exercises&ids=${compareIds}`,
                  onSelect: () => {},
                },
              ],
            },
          }}
        />
      ) : null}
      {known ? null : <EmptyState title={t('connectPage.strength.unknownExercise')} />}
      {oldestFirst.length > 0 ? (
        <div id="exercise-overview">
          <Card label={detail?.exerciseName ?? t('connectPage.strength.exercise')}>
            <div id="exercise-chart">
              <Chart
                kind="line"
                categories={oldestFirst.map((entry) => dayText(entry.date))}
                series={[
                  {
                    name: t('connectPage.strength.colBestSet'),
                    colour: 'var(--colour-chart-series)',
                    values: oldestFirst.map((entry) => entry.bestSet.weight ?? null),
                  },
                  {
                    name: t('connectPage.strength.colOneRepMax'),
                    colour: 'var(--colour-chart-muted)',
                    values: oldestFirst.map((entry) => entry.estimatedOneRepMax ?? null),
                  },
                ]}
                x={{ values: oldestFirst.map((entry) => entry.date * 1000), kind: 'time' }}
                format={(value) => `${Math.round(value * 10) / 10} ${symbol}`}
                yTitle={symbol}
                label={detail?.exerciseName ?? t('connectPage.strength.exercise')}
                empty={t('connectPage.strength.unknownExercise')}
                none="–"
              />
            </div>
          </Card>
          <div id="exercise-aside">
            <Card label={t('connectPage.strength.muscles')}>
              <CardHeader title={t('connectPage.strength.muscles')} />
              <ul id="exercise-muscles">
                {muscles.map((muscle) => (
                  <li key={muscle.slug} data-primary={muscle.primary}>
                    <strong>{muscleName(muscle.slug, t)}</strong>
                    <span>
                      {t(muscle.primary ? 'activityDetail.primary' : 'activityDetail.secondary')}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card label={t('connectPage.strength.records')}>
              <CardHeader title={t('connectPage.strength.records')} />
              <dl id="exercise-records">
                {records.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>
        </div>
      ) : null}
      <DataTable
        label={t('connectPage.strength.exercise')}
        tableId="exercise-sessions"
        exportName={tableFileName('exercise-sessions', detail?.exerciseName)}
        labels={labels}
        columns={columns}
        rows={orderRows(sessions, order, sessionValue)}
        sort={sortProp(order)}
        onSort={(key) =>
          go(
            writeTableOrder(
              route,
              'exercise-sessions',
              nextOrder(order, key as SessionColumn, sessionFirstDescending(key)),
              SESSION_DEFAULT
            )
          )
        }
        rowKey={(row) => row.activityId}
        rowAction="open"
        href={(row) => write({ screen: 'activity', id: row.activityId, query: [] })}
      />
    </section>
  );
}

export function ExercisePage({ route }: PageProps) {
  const category = exerciseOf(route.id);
  const read = useRead(
    'strength.exercise',
    category === null ? null : { exerciseCategory: category }
  );
  usePageName(read.data?.exerciseName);
  // The muscles an exercise works are the engine's own lists on the strength screen, read over the
  // longest period so an exercise not done lately still shows them.
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const screen = useRead(
    'strength.screen',
    category === null ? null : { nowWallSeconds, periodDays: strengthPeriodDays('1y') }
  );
  const muscles = category === null ? [] : exerciseMuscles(screen.data?.exercises ?? [], category);
  if (category === null)
    return (
      <ExercisePane
        route={route}
        category={category}
        known={false}
        detail={undefined}
        muscles={[]}
      />
    );
  return (
    <>
      {read.data === undefined ? (
        <ExercisePane
          route={route}
          category={category}
          known
          detail={undefined}
          muscles={muscles}
        />
      ) : null}
      <Reading read={read} subject="connectPage.read.subject.exercise">
        {(detail) => (
          <ExercisePane route={route} category={category} known detail={detail} muscles={muscles} />
        )}
      </Reading>
    </>
  );
}
