// Every exercise the athlete has ever done in one table: the name, the muscles, the sessions, when
// it was last done, the best set, the one-rep estimate with its date and the recent estimates as a
// line. The order, the search and the muscle and equipment filters are kept in the address. A row
// opens its preview, Enter opens the exercise page, and two to four rows selected can be compared.

import type { ParseKeys } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { muscleName } from '../../../src/features/strength/lib/muscleNames';
import { Sparkline, SPARK_HEIGHT } from '../charts/Sparkline';
import {
  EXERCISES_OPENING,
  equipmentByCategory,
  exerciseListRows,
  exercisesCompareAction,
  exercisesRoute,
  exercisesView,
  sortedBy,
  type ExerciseColumn,
  type ExerciseListRow,
  type ExercisesView,
} from '../exercisesList';
import { settledNow, wallSeconds } from '../fitness';
import { dayText, plainNumber } from '../format';
import { go, replaceRoute, write } from '../router';
import { Reading } from '../shell/StatePanes';
import { sortProp } from '../tableOrder';
import { useTableLabels } from '../tableLabels';
import { Card, CardHeader, DataTable, LinkButton, PageHeader, Select, type Column } from '../ui';
import { filterCount } from '../ui/filterText';
import { tableFileName } from '../ui/tableCsv';
import { useFilterDraft } from '../useFilterDraft';
import { useRead } from '../useRead';
import { bestSetText } from './Exercise';
import type { PageProps } from './types';

const ANY = '';

function Preview({
  row,
  symbol,
  names,
}: {
  row: ExerciseListRow | null;
  symbol: string;
  names: (slug: string) => string;
}) {
  const { t } = useTranslation();
  if (row === null) return <p className="meta">{t('connectPage.exercises.previewHint')}</p>;
  const reps = (count: number) => t('connectPage.strength.bestSetReps', { count });
  return (
    <div id="exercises-preview" data-category={row.category}>
      <h3>{row.name}</h3>
      <dl className="progression-facts">
        <dt>{t('connectPage.strength.muscles')}</dt>
        <dd>{[...row.primary, ...row.secondary].map(names).join(', ') || '–'}</dd>
        <dt>{t('connectPage.exercises.sessions')}</dt>
        <dd>{row.sessions}</dd>
        <dt>{t('connectPage.exercises.lastDone')}</dt>
        <dd>{dayText(row.lastDone)}</dd>
        <dt>{t('connectPage.strength.colBestSet')}</dt>
        <dd>{row.bestSet ? bestSetText(row.bestSet.bestSet, reps, symbol) : '–'}</dd>
        <dt>{t('connectPage.strength.colOneRepMax')}</dt>
        <dd>{row.oneRepMax ? `${plainNumber(row.oneRepMax.value)} ${symbol}` : '–'}</dd>
      </dl>
      <LinkButton
        size="sm"
        variant="primary"
        href={write({ screen: 'exercise', id: String(row.category), query: [] })}
      >
        {t('connectPage.exercises.open')}
      </LinkButton>
    </div>
  );
}

export function ExercisesPage({ route }: PageProps) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const view = exercisesView(route);
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const index = useRead('strength.exercises', { unused: null });
  const vocabulary = useRead('strength.picker', {
    equipment: [],
    region: null,
    muscle: null,
    query: '',
    afterCategory: null,
    afterName: null,
    nowWallSeconds,
  });
  const names = (slug: string) => muscleName(slug, t);
  const equipmentName = (slug: string) => t(`strength.picker.equipment.${slug}` as ParseKeys);
  const write_ = (next: ExercisesView) => go(exercisesRoute(next));
  const [draft, setDraft] = useFilterDraft(view.search, (search) =>
    replaceRoute(exercisesRoute({ ...exercisesView(route), search }))
  );

  const equipment = useMemo(
    () => equipmentByCategory(vocabulary.data?.rows ?? []),
    [vocabulary.data]
  );
  const muscleOptions = [
    { value: ANY, label: t('connectPage.exercises.anyMuscle') },
    ...(vocabulary.data?.muscles ?? []).map((muscle) => ({
      value: muscle.slug,
      label: names(muscle.slug),
    })),
  ];
  const equipmentOptions = [
    { value: ANY, label: t('connectPage.exercises.anyEquipment') },
    ...(vocabulary.data?.equipment ?? []).map((slug) => ({
      value: slug,
      label: equipmentName(slug),
    })),
  ];

  return (
    <section id="exercises">
      <Reading read={index} subject="connectPage.strength.exercises">
        {(answer) => {
          const symbol = answer.weightSymbol;
          const rows = exerciseListRows(answer.exercises, equipment, view, names);
          const columns: Column<ExerciseListRow>[] = [
            {
              key: 'name',
              header: t('connectPage.strength.exercise'),
              sortable: true,
              clip: true,
              freeText: true,
              cell: (row) => row.name,
            },
            {
              key: 'muscles',
              header: t('connectPage.strength.muscles'),
              sortable: true,
              clip: true,
              cell: (row) => [...row.primary, ...row.secondary].map(names).join(', '),
            },
            {
              key: 'sessions',
              header: t('connectPage.exercises.sessions'),
              numeric: true,
              sortable: true,
              cell: (row) => String(row.sessions),
            },
            {
              key: 'last',
              header: t('connectPage.exercises.lastDone'),
              numeric: true,
              sortable: true,
              cell: (row) => dayText(row.lastDone),
              text: (row) => dayText(row.lastDone),
            },
            {
              key: 'bestSet',
              header: t('connectPage.strength.colBestSet'),
              numeric: true,
              sortable: true,
              cell: (row) =>
                row.bestSet
                  ? bestSetText(
                      row.bestSet.bestSet,
                      (count) => t('connectPage.strength.bestSetReps', { count }),
                      symbol
                    )
                  : '–',
            },
            {
              key: 'oneRepMax',
              header: t('connectPage.strength.colOneRepMax'),
              numeric: true,
              sortable: true,
              cell: (row) =>
                row.oneRepMax ? `${plainNumber(row.oneRepMax.value)} ${symbol}` : '–',
            },
            {
              key: 'oneRepDate',
              header: t('connectPage.exercises.oneRepDate'),
              numeric: true,
              sortable: true,
              cell: (row) => (row.oneRepMax ? dayText(row.oneRepMax.date) : '–'),
            },
            {
              key: 'trend',
              header: t('connectPage.exercises.trend'),
              cell: (row) =>
                row.trend.length > 1 ? (
                  <Sparkline
                    className="exercises-trend"
                    range="fit"
                    height={SPARK_HEIGHT.inline}
                    lines={[{ values: row.trend }]}
                  />
                ) : (
                  '–'
                ),
              text: (row) => row.trend.map(plainNumber).join(' '),
            },
          ];
          const filtered =
            view.search.trim() !== '' || view.muscle !== null || view.equipment !== null;
          return (
            <>
              <PageHeader
                start={
                  <div className="strength-scope">
                    <Select
                      id="exercises-muscle"
                      label={t('connectPage.strength.muscles')}
                      hideLabel
                      value={view.muscle ?? ANY}
                      options={muscleOptions}
                      onChange={(value) =>
                        write_({ ...view, muscle: value === ANY ? null : value })
                      }
                    />
                    <Select
                      id="exercises-equipment"
                      label={t('connectPage.workouts.equipment')}
                      hideLabel
                      value={view.equipment ?? ANY}
                      options={equipmentOptions}
                      onChange={(value) =>
                        write_({ ...view, equipment: value === ANY ? null : value })
                      }
                    />
                  </div>
                }
              />
              <Card className="strength-table" label={t('connectPage.strength.exercises')}>
                <CardHeader title={t('connectPage.strength.exercises')} />
                <DataTable
                  label={t('connectPage.strength.exercises')}
                  tableId="exercises"
                  exportName={tableFileName('exercises', 'all')}
                  labels={labels}
                  filter={{
                    id: 'exercises-search',
                    label: t('connectPage.filter.exercises'),
                    clearLabel: t('connectPage.filter.clear'),
                    value: draft,
                    onChange: setDraft,
                    count: filterCount(rows.length, answer.exercises.length),
                    countText: (count) => t('connectPage.filter.count', count),
                  }}
                  columns={columns}
                  rows={rows}
                  rowKey={(row) => String(row.category)}
                  href={(row) => write({ screen: 'exercise', id: String(row.category), query: [] })}
                  rowAction="preview"
                  selectable
                  bulkActions={[exercisesCompareAction(t)]}
                  preview={{
                    label: t('connectPage.exercises.preview'),
                    render: (row) => <Preview row={row} symbol={symbol} names={names} />,
                  }}
                  sort={sortProp({ column: view.sort, descending: view.descending })}
                  onSort={(key) => write_(sortedBy(view, key as ExerciseColumn))}
                  empty={{
                    title: t('connectPage.exercises.none'),
                    detail: t('connectPage.exercises.noneDetail'),
                    ...(filtered
                      ? {
                          filtered: {
                            title: t('connectPage.table.noMatch'),
                            detail: t('connectPage.table.noMatchDetail'),
                            clearLabel: t('connectPage.filter.clearAll'),
                            onClear: () => {
                              setDraft('');
                              write_({
                                ...EXERCISES_OPENING,
                                sort: view.sort,
                                descending: view.descending,
                              });
                            },
                          },
                        }
                      : {}),
                  }}
                />
              </Card>
            </>
          );
        }}
      </Reading>
    </section>
  );
}
