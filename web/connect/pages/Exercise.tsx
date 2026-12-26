// One strength exercise: its facts line, its records as a strip of tiles, the best set and the
// one-rep estimate of each session as a chart beside the muscles it works, and the sessions as a
// table.

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { muscleName } from '../../../src/features/strength/lib/muscleNames';
import { Chart } from '../charts/Chart';
import type { Methods } from '../schema';
import { strengthPeriodDays } from '../link';
import { go, queryValue, replaceRoute, withQuery, write, type Route } from '../router';
import { Reading } from '../shell/StatePanes';
import { usePageName } from '../shell/pageName';
import { settledNow, wallSeconds } from '../fitness';
import {
  COMPARE_METRICS,
  readCompareMetric,
  writeCompareMetric,
  type CompareMetric,
} from '../exerciseCompare';
import { exerciseChartSeries, exerciseRecordMarks, sessionSets } from '../exerciseView';
import {
  exerciseMuscles,
  exerciseId,
  exerciseOf,
  SESSION_COLUMNS,
  SESSION_DEFAULT,
  sessionFirstDescending,
  sessionValue,
  type SessionColumn,
} from '../strengthView';
import { nextOrder, orderRows, readTableOrder, sortProp, writeTableOrder } from '../tableOrder';
import { useTableLabels } from '../tableLabels';
import {
  Card,
  CardHeader,
  DataTable,
  DetailHeader,
  EmptyState,
  SegmentedControl,
  StatStrip,
  StatTile,
  type Column,
} from '../ui';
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
  category: string | null;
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
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const metric = readCompareMetric(queryValue(route, 'metric'));
  const metricName = (value: CompareMetric) =>
    value === 'oneRepMax'
      ? t('connectPage.strength.colOneRepMax')
      : value === 'bestSet'
        ? t('connectPage.strength.colBestSet')
        : t('connectPage.strength.colVolume', { unit: symbol });
  const series = exerciseChartSeries(sessions, metric);
  const marks = exerciseRecordMarks(sessions, metric);
  const reps = (count: number) => t('connectPage.strength.bestSetReps', { count });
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
      freeText: true,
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
    {
      key: 'volume',
      header: t('connectPage.strength.colVolume', { unit: symbol }),
      numeric: true,
      sortable: true,
      cell: (row) => (row.volume > 0 ? groupedNumber(row.volume) : ''),
    },
    {
      key: 'sets',
      header: t('connectPage.strength.colSets'),
      numeric: true,
      sortable: true,
      cell: (row) => groupedNumber(row.setCount),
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
  // The records strip owns the best set, so the facts line does not repeat it.
  const facts = [
    sessions.length === 0 ? null : `${t('connectPage.strength.colSessions')}: ${sessions.length}`,
    sessions[0] ? dayText(sessions[0].date) : null,
  ];
  const compareIds = writeSelection(category === null ? [] : [category]);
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
      {records.length > 0 ? (
        <StatStrip id="exercise-records" label={t('connectPage.strength.records')}>
          {records.map(([label, value]) => (
            <StatTile key={label} label={label} value={value} />
          ))}
        </StatStrip>
      ) : null}
      {sessions.length > 0 ? (
        <div id="exercise-overview">
          <Card label={detail?.exerciseName ?? t('connectPage.strength.exercise')}>
            <CardHeader
              title={metricName(metric)}
              actions={
                <SegmentedControl
                  id="exercise-metric"
                  label={t('connectPage.compare.metric')}
                  hideLabel
                  value={metric}
                  options={COMPARE_METRICS.map((value) => ({
                    value,
                    label: metricName(value),
                  }))}
                  onChange={(value) =>
                    replaceRoute(withQuery(route, { metric: writeCompareMetric(value) }))
                  }
                />
              }
            />
            <div id="exercise-chart">
              <Chart
                kind="scatter"
                categories={series.dates.map((date) => dayText(date))}
                series={[
                  {
                    name: metricName(metric),
                    colour: 'var(--colour-chart-series)',
                    values: series.values,
                  },
                ]}
                x={{ values: series.dates.map((date) => date * 1000), kind: 'time' }}
                marks={{
                  name: t('connectPage.strength.records'),
                  colour: 'var(--colour-chart-muted)',
                  points: marks,
                }}
                format={(value) => `${Math.round(value * 10) / 10} ${symbol}`}
                yTitle={symbol}
                label={detail?.exerciseName ?? t('connectPage.strength.exercise')}
                empty={t('connectPage.strength.unknownExercise')}
                none="–"
              />
            </div>
          </Card>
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
        </div>
      ) : null}
      <Card label={t('connectPage.strength.colSessions')}>
        <CardHeader title={t('connectPage.strength.colSessions')} />
        <DataTable
          label={t('connectPage.strength.colSessions')}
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
          expand={{
            isOpen: (row) => open.has(row.activityId),
            onToggle: (row, next) =>
              setOpen((held) => {
                const kept = new Set(held);
                if (next) kept.add(row.activityId);
                else kept.delete(row.activityId);
                return kept;
              }),
            render: (row) => (
              <ol className="exercise-sets">
                {sessionSets(row).map((set) => (
                  <li key={set.setOrder}>
                    {bestSetText(set, reps, symbol)}
                    {set.estimatedOneRepMax == null
                      ? ''
                      : ` · ${groupedNumber(set.estimatedOneRepMax)} ${symbol}`}
                  </li>
                ))}
              </ol>
            ),
          }}
        />
      </Card>
    </section>
  );
}

export function ExercisePage({ route }: PageProps) {
  const exercise = exerciseOf(route.id);
  const category = exercise === null ? null : exerciseId(exercise);
  const read = useRead(
    'strength.exercise',
    exercise === null
      ? null
      : { exerciseCategory: exercise.category, exerciseNameId: exercise.name }
  );
  usePageName(read.data?.exerciseName);
  // The muscles an exercise works are the engine's own lists on the strength screen, read over the
  // longest period so an exercise not done lately still shows them.
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const screen = useRead(
    'strength.screen',
    exercise === null ? null : { nowWallSeconds, periodDays: strengthPeriodDays('1y'), endTs: null }
  );
  const muscles = exercise === null ? [] : exerciseMuscles(screen.data?.exercises ?? [], exercise);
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
