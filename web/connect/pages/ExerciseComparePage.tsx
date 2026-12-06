// The exercises compare view: two to four strength exercises named by the address, each one's
// one-rep estimate and best-set weight over time on shared axes, and their sessions in one table
// interleaved by date with the exercise named on each row.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Chart } from '../charts/Chart';
import { compareLineColour } from '../charts/colours';
import { CompareAdd } from '../CompareAdd';
import { CompareLegend } from '../CompareLegend';
import { compareColour, droppedPast, withAdded, withoutCompared, writeIds } from '../compare';
import {
  MAX_EXERCISES,
  exerciseSeries,
  interleaveSessions,
  readExerciseIds,
  type ComparedSession,
  type ExerciseHistory,
  type ExerciseLine,
} from '../exerciseCompare';
import { queryValue, replaceRoute, withQuery, write } from '../router';
import type { Methods } from '../schema';
import { ReadNotice } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import { Card, CardHeader, DataTable, EmptyState, LinkButton, type Column } from '../ui';
import { settledNow, wallSeconds } from '../fitness';
import { useRead, useReads, useRetryFailed } from '../useRead';
import { bestSetText } from './Exercise';
import { dayText } from '../format';
import type { PageProps } from './types';

type Detail = Methods['strength.exercise']['result'];

export function ExerciseComparePage({ route }: PageProps) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const ids = readExerciseIds(queryValue(route, 'ids'));
  const dropped = droppedPast(queryValue(route, 'ids'), MAX_EXERCISES);
  const asks = ids.map((id) => ({
    method: 'strength.exercise',
    args: { exerciseCategory: Number(id) },
  }));
  const reads = useReads(asks);
  const retry = useRetryFailed(asks, reads);

  const [needle, setNeedle] = useState('');
  const matches = useRead('strength.picker', {
    equipment: [],
    region: null,
    muscle: null,
    query: needle.trim(),
    afterCategory: null,
    afterName: null,
    nowWallSeconds: wallSeconds(settledNow()),
  });
  const seen = new Set<string>();
  const candidates = (matches.data?.rows ?? []).flatMap((row) => {
    const id = String(row.category);
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, name: row.displayName }];
  });
  const adder = (
    <CompareAdd
      label={t('connectPage.compare.addExercise')}
      needle={needle}
      onNeedle={setNeedle}
      candidates={candidates}
      taken={ids}
      max={MAX_EXERCISES}
      onAdd={(id) =>
        replaceRoute(withQuery(route, { ids: writeIds(withAdded(ids, id, MAX_EXERCISES)) }))
      }
    />
  );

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
        {adder}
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
  const oneRep = exerciseSeries(history, (session) => session.estimatedOneRepMax);
  const weight = exerciseSeries(history, (session) => session.bestSet.weight);
  const failed = reads.find((read) => read?.error);

  const chart = (title: string, data: { dates: number[]; series: ExerciseLine[] }) => {
    if (data.dates.length === 0) return null;
    return (
      <Card label={title}>
        <CardHeader title={title} />
        <Chart
          kind="line"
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
      </Card>
    );
  };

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
      {adder}
      {failed?.error ? (
        <ReadNotice error={failed.error} subject={t('connectPage.compare.title')} onRetry={retry} />
      ) : null}
      {chart(t('connectPage.strength.colOneRepMax'), oneRep)}
      {chart(t('connectPage.strength.colBestSet'), weight)}
      <Card label={t('connectPage.compare.figures')}>
        <DataTable
          label={t('connectPage.compare.figures')}
          tableId="exercise-compare-sessions"
          labels={labels}
          columns={columns}
          rows={interleaveSessions(history)}
          rowKey={(row) => `${row.exerciseId}:${row.activityId}`}
          href={(row) => write({ screen: 'activity', id: row.activityId, query: [] })}
        />
      </Card>
    </section>
  );
}
