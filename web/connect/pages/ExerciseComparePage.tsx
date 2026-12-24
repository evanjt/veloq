// The exercises compare view: two to four strength exercises named by the address as chips with an
// Add menu, one chart of the figure the address names (the one-rep estimate, the best set or the
// session volume) for each exercise on shared axes, a table of each exercise's records, and their
// sessions in one table interleaved by date with the exercise named on each row.

import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { compareLineColour } from '../charts/colours';
import { CompareExport, CompareLegend } from '../CompareLegend';
import { compareColour, droppedPast, withAdded, withoutCompared, writeIds } from '../compare';
import {
  COMPARE_METRICS,
  MAX_EXERCISES,
  compareMetricValue,
  exerciseSeries,
  interleaveSessions,
  readCompareMetric,
  readExerciseIds,
  writeCompareMetric,
  type CompareMetric,
  type ComparedSession,
  type ExerciseHistory,
} from '../exerciseCompare';
import { queryValue, replaceRoute, withQuery, write } from '../router';
import { exerciseId, exerciseOf } from '../strengthView';
import type { Methods } from '../schema';
import { useSheet } from '../sheets';
import { ReadNotice } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import {
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  LinkButton,
  Menu,
  SegmentedControl,
  type Column,
} from '../ui';
import { settledNow, wallSeconds } from '../fitness';
import { useRead, useReads, useRetryFailed } from '../useRead';
import { bestSetText } from './Exercise';
import { dayText, groupedNumber } from '../format';
import type { PageProps } from './types';

type Detail = Methods['strength.exercise']['result'];

/** One compared exercise's records, a row of the records table. */
type RecordRow = { id: string; name: string; detail: Detail | undefined };

export function ExerciseComparePage({ route }: PageProps) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const styled = useSheet('strength');
  const ids = readExerciseIds(queryValue(route, 'ids'));
  const dropped = droppedPast(queryValue(route, 'ids'), MAX_EXERCISES);
  const asks = ids.map((id) => {
    const exercise = exerciseOf(id);
    return {
      method: 'strength.exercise',
      args: { exerciseCategory: exercise?.category ?? 0, exerciseNameId: exercise?.name ?? null },
    };
  });
  const reads = useReads(asks);
  const retry = useRetryFailed(asks, reads);

  // The candidates are the exercises done before, most recent first, as the picker ranks them.
  const matches = useRead('strength.picker', {
    equipment: [],
    region: null,
    muscle: null,
    query: '',
    afterCategory: null,
    afterName: null,
    nowWallSeconds: wallSeconds(settledNow()),
  });
  const seen = new Set<string>(ids);
  const candidates = (matches.data?.rows ?? []).flatMap((row) => {
    const id = exerciseId({ category: row.category, name: row.name });
    if (row.lastDoneDays === null || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label: row.displayName }];
  });
  const adder =
    ids.length >= MAX_EXERCISES || candidates.length === 0 ? null : (
      <Menu
        size="sm"
        label={t('connectPage.compare.addExercise')}
        trigger={t('connectPage.compare.addExercise')}
        items={candidates.map((candidate) => ({
          id: candidate.id,
          label: candidate.label,
          onSelect: () =>
            replaceRoute(
              withQuery(route, { ids: writeIds(withAdded(ids, candidate.id, MAX_EXERCISES)) })
            ),
        }))}
      />
    );

  // The page's rules sit in the strength pages' sheet, which the compare route does not fetch.
  if (!styled) return null;

  if (ids.length < 2) {
    return (
      <section id="compare-page">
        <EmptyState
          title={t('connectPage.compare.needTwoExercises')}
          action={
            <LinkButton href={write({ screen: 'strength', id: null, query: [] })}>
              {t('connectPage.compare.chooseExercises')}
            </LinkButton>
          }
        />
        <div id="compare-add">{adder}</div>
      </section>
    );
  }

  const history: ExerciseHistory[] = ids.map((id, at) => {
    const detail = reads[at]?.data as Detail | undefined;
    return { id, name: detail?.exerciseName ?? null, sessions: detail?.sessions ?? [] };
  });
  // Every read answers for the same athlete, so the first to arrive names the unit.
  const symbol = (reads.find((read) => read?.data)?.data as Detail | undefined)?.weightSymbol ?? '';
  const colourOf = new Map(ids.map((id, at) => [id, compareLineColour(compareColour(at))]));
  const metric = readCompareMetric(queryValue(route, 'metric'));
  const metricName = (value: CompareMetric) =>
    value === 'oneRepMax'
      ? t('connectPage.strength.colOneRepMax')
      : value === 'bestSet'
        ? t('connectPage.strength.colBestSet')
        : t('connectPage.strength.colVolume', { unit: symbol });
  const data = exerciseSeries(history, (session) => compareMetricValue(session, metric));
  const failed = reads.find((read) => read?.error);
  const sessions = interleaveSessions(history);
  const activities = [...new Map(sessions.map((row) => [row.activityId, row])).values()];
  const title = metricName(metric);

  const chart = (
    <Card id="compare-chart" label={title}>
      <CardHeader
        title={title}
        actions={
          <SegmentedControl
            id="compare-metric"
            label={t('connectPage.compare.metric')}
            hideLabel
            value={metric}
            options={COMPARE_METRICS.map((value) => ({
              value,
              label: value === 'volume' ? t('connectPage.compare.volume') : metricName(value),
            }))}
            onChange={(value) =>
              replaceRoute(withQuery(route, { metric: writeCompareMetric(value) }))
            }
          />
        }
      />
      {data.dates.length === 0 ? (
        <EmptyState title={t('connectPage.strength.unknownExercise')} />
      ) : (
        <Chart
          kind="scatter"
          categories={data.dates.map((date) => dayText(date))}
          series={data.series.map((line) => ({
            name: line.name ?? line.id,
            colour: colourOf.get(line.id) ?? compareLineColour('line-0'),
            values: line.values,
          }))}
          x={{ values: data.dates.map((date) => date * 1000), kind: 'time' }}
          format={(value) => `${Math.round(value * 10) / 10} ${symbol}`}
          yTitle={symbol}
          label={title}
          empty={t('connectPage.strength.unknownExercise')}
          none="–"
        />
      )}
    </Card>
  );

  const records: RecordRow[] = ids.map((id, at) => ({
    id,
    name: history[at]?.name ?? id,
    detail: reads[at]?.data as Detail | undefined,
  }));
  const recordColumns: Column<RecordRow>[] = [
    {
      key: 'exercise',
      header: t('connectPage.strength.exercise'),
      clip: true,
      cell: (row) => row.name,
    },
    {
      key: 'best',
      header: t('strength.bestSet'),
      numeric: true,
      cell: (row) =>
        row.detail?.records.bestSet
          ? bestSetText(
              row.detail.records.bestSet.bestSet,
              (count) => t('connectPage.strength.bestSetReps', { count }),
              symbol
            )
          : '',
    },
    {
      key: 'max',
      header: t('strength.estimatedOneRepMax'),
      numeric: true,
      cell: (row) =>
        row.detail?.records.oneRepMax
          ? `${groupedNumber(row.detail.records.oneRepMax.value)} ${symbol}`
          : '',
    },
    {
      key: 'volume',
      header: t('strength.bestVolume'),
      numeric: true,
      cell: (row) =>
        row.detail?.records.bestVolume
          ? `${groupedNumber(row.detail.records.bestVolume.value)} ${symbol}`
          : '',
    },
    {
      key: 'sessions',
      header: t('connectPage.strength.colSessions'),
      numeric: true,
      cell: (row) => (row.detail ? String(row.detail.sessions.length) : ''),
    },
  ];

  const columns: Column<ComparedSession>[] = [
    { key: 'date', header: t('connectPage.strength.colDate'), cell: (row) => dayText(row.date) },
    {
      key: 'exercise',
      header: t('connectPage.strength.exercise'),
      clip: true,
      cell: (row) => row.exerciseName ?? row.exerciseId,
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
      cell: (row) =>
        row.estimatedOneRepMax == null ? '' : `${Math.round(row.estimatedOneRepMax)} ${symbol}`,
    },
  ];

  return (
    <section id="compare-page" data-compare-kind="exercises">
      {dropped.length ? (
        <p id="compare-note" role="status">
          {t('connectPage.compare.droppedItems', { names: dropped.join(', '), max: MAX_EXERCISES })}
        </p>
      ) : null}
      <div id="compare-chosen">
        <CompareLegend
          entries={ids.map((id, at) => ({
            id,
            name: history[at]?.name ?? id,
            colour: compareColour(at),
            href: write({ screen: 'exercise', id, query: [] }),
          }))}
          onRemove={(id) =>
            replaceRoute(withQuery(route, { ids: writeIds(withoutCompared(ids, [], id).ids) }))
          }
        />
        <div id="compare-add">{adder}</div>
        <CompareExport
          kind="activity"
          rows={activities.map((row) => ({ id: row.activityId, label: row.activityName }))}
        />
      </div>
      {failed?.error ? (
        <ReadNotice error={failed.error} subject={t('connectPage.compare.title')} onRetry={retry} />
      ) : null}
      {chart}
      <Card label={t('connectPage.strength.exercises')}>
        <CardHeader title={t('connectPage.strength.exercises')} />
        <DataTable
          label={t('connectPage.strength.exercises')}
          labels={labels}
          columns={recordColumns}
          rows={records}
          rowKey={(row) => row.id}
          href={(row) => write({ screen: 'exercise', id: row.id, query: [] })}
        />
      </Card>
      <Card label={t('connectPage.compare.figures')}>
        <DataTable
          label={t('connectPage.compare.figures')}
          tableId="exercise-compare-sessions"
          labels={labels}
          columns={columns}
          rows={sessions}
          rowKey={(row) => `${row.exerciseId}:${row.activityId}`}
          href={(row) => write({ screen: 'activity', id: row.activityId, query: [] })}
        />
      </Card>
    </section>
  );
}
