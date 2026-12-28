// The strength page, one dashboard: the period and Build a workout in its header, then the period's
// volume on a body, its weeks and the balance of opposing muscles side by side, then the exercises
// and muscles tables, the weeks table and each muscle's progression over the trailing weeks. A
// muscle chosen on the body or in its table narrows the exercise table to it. The volumes,
// verdicts and trends are the engine's; the page arranges them.

import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { balancePairName, muscleName } from '../../../src/features/strength/lib/muscleNames';
import { BodyFigure } from '../BodyFigure';
import { dayText, groupedNumber } from '../format';
import { Chart } from '../charts/Chart';
import { Sparkline, SPARK_HEIGHT } from '../charts/Sparkline';
import { compareAction } from '../compareAction';
import { exerciseCompareHref, MAX_EXERCISES } from '../exerciseCompare';
import { settledNow, wallSeconds } from '../fitness';
import {
  periodChanges,
  periodSlug,
  preset,
  rangeDays,
  readPeriod,
  windowOf,
  type Period,
} from '../period';
import { go, queryValue, replaceRoute, withQuery, write, type Route } from '../router';
import type { Methods } from '../schema';
import { Reading } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import { nextOrder, orderRows, readTableOrder, sortProp, writeTableOrder } from '../tableOrder';
import {
  chosenMuscle,
  exerciseRows,
  mostWorkedMuscle,
  muscleSplit,
  pairShares,
  splitText,
  type ExerciseRow,
} from '../strengthView';
import {
  Button,
  Card,
  CardHeader,
  Chip,
  DataTable,
  LinkButton,
  PageHeader,
  type Column,
} from '../ui';
import { PeriodPicker } from '../ui/PeriodPicker';
import { useRoving } from '../ui/roving';
import { tableFileName } from '../ui/tableCsv';
import { filterCount, matchesFilter, readFilterText, withFilterText } from '../ui/filterText';
import { useFilterDraft } from '../useFilterDraft';
import { useRead } from '../useRead';
import { SavedViews } from '../ViewsControl';
import type { PageProps } from './types';

type Screen = Methods['strength.screen']['result'];
type Volume = Screen['summary']['muscleVolumes'][number];
type Week = Screen['weekly'][number];
type Progression = Screen['progressions'][number];

/** Sets, which may be a half where a secondary muscle counts half. */
export const setCount = (sets: number) => String(Math.round(sets * 10) / 10);

/** The period the strength page opens on when its address names none. */
const STRENGTH_PERIOD: Period = preset('last7Days');

/** The window the page's address holds. */
const periodOf = (route: Route): Period =>
  readPeriod((key) => queryValue(route, key)) ?? STRENGTH_PERIOD;

/** The strength page's own address, keeping the period and the muscle but not the phone's old `type`. */
const pageRoute = (route: Route): Route => ({
  screen: 'strength',
  id: null,
  query: route.query.filter(([key]) => key !== 'type'),
});

type MuscleColumn = 'muscle' | 'sets' | 'reps' | 'volume';
type WeekColumn = 'week' | 'sessions' | 'sets' | 'most';
type ExerciseColumn = 'name' | 'muscles' | 'sets' | 'reps' | 'volume';

/** The legend's labels before the engine has answered. */
const NO_SHADE_CEILINGS: readonly number[] = [];

const MUSCLE_ORDER = { column: 'sets', descending: true } as const;
const WEEK_ORDER = { column: 'week', descending: true } as const;
const EXERCISE_ORDER = { column: 'volume', descending: true } as const;

function ProgressionCard({ progression, name }: { progression: Progression; name: string }) {
  const { t } = useTranslation();
  const change = progression.changePct;
  return (
    <li className="progression" data-trend={progression.trend} data-muscle={progression.muscleSlug}>
      <div className="progression-head">
        <strong>{name}</strong>
        {change === null ? null : (
          <span className="progression-change">
            {change > 0 ? '+' : ''}
            {Math.round(change)}%
          </span>
        )}
      </div>
      <Sparkline
        className="progression-line"
        range="zero"
        height={SPARK_HEIGHT.card}
        lines={[{ values: progression.weeklyWeightedSets }]}
      />
      <dl className="progression-facts">
        <dt>{t('strength.recentAvg')}</dt>
        <dd>{setCount(progression.recentAverage)}</dd>
        <dt>{t('strength.earlierAvg')}</dt>
        <dd>{setCount(progression.baselineAverage)}</dd>
        <dt>{t('strength.peakWeek')}</dt>
        <dd>{setCount(progression.peakWeightedSets)}</dd>
      </dl>
    </li>
  );
}

/** One opposing pair as a bar split between its two sides, wider for the side that carries more. */
function BalanceRow({
  pair,
  names,
}: {
  pair: Screen['summary']['balance'][number];
  names: (slug: string) => string;
}) {
  const { t } = useTranslation();
  const shares = pairShares(pair);
  return (
    <li className="balance-pair" data-status={pair.status} data-pair={pair.id}>
      <div className="balance-title">
        <strong>{balancePairName(pair.id, t)}</strong>
        <span className="balance-ratio">
          {pair.ratio === null ? pair.status : `${(Math.round(pair.ratio * 10) / 10).toFixed(1)}×`}
        </span>
      </div>
      <div
        className="balance-bar"
        role="img"
        aria-label={`${names(pair.leftSlug)} ${setCount(pair.leftWeightedSets)}, ${names(pair.rightSlug)} ${setCount(pair.rightWeightedSets)}`}
      >
        <span className="balance-left" style={{ flexGrow: shares.left }} />
        <span className="balance-right" style={{ flexGrow: shares.right }} />
      </div>
      <div className="balance-sides">
        <span>
          {names(pair.leftSlug)} · {setCount(pair.leftWeightedSets)}
        </span>
        <span>
          {setCount(pair.rightWeightedSets)} · {names(pair.rightSlug)}
        </span>
      </div>
    </li>
  );
}

/** The strength page with the engine's screen, or without it while it is read. */
function StrengthPane({
  route,
  screen,
  sex,
}: {
  route: Route;
  screen: Screen | undefined;
  sex: string | null | undefined;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const scope = useRef<HTMLDivElement>(null);
  useRoving(scope);
  const base = pageRoute(route);
  const period = periodOf(route);
  const names = (slug: string) => muscleName(slug, t);
  const symbol = screen?.weightSymbol ?? '';
  const volumes = screen?.summary.muscleVolumes ?? [];
  const muscle = chosenMuscle(queryValue(route, 'muscle'), volumes);
  const choose = (slug: string) => go(withQuery(base, { muscle: slug === muscle ? null : slug }));
  const split = muscleSplit(screen?.exercises ?? [], muscle);
  const exercisesTitle =
    muscle === null
      ? t('connectPage.strength.exercises')
      : t('strength.exercisesTargeting', { muscle: names(muscle) });
  const owed = screen?.owedCount ?? 0;

  const muscleOrder = readTableOrder<MuscleColumn>(
    route,
    'strength-muscles',
    ['muscle', 'sets', 'reps', 'volume'],
    MUSCLE_ORDER
  );
  const weekOrder = readTableOrder<WeekColumn>(
    route,
    'strength-weeks',
    ['week', 'sessions', 'sets', 'most'],
    WEEK_ORDER
  );
  const exerciseOrder = readTableOrder<ExerciseColumn>(
    route,
    'strength-exercises',
    ['name', 'muscles', 'sets', 'reps', 'volume'],
    EXERCISE_ORDER
  );

  const muscleRows = orderRows(volumes, muscleOrder, (row, column) =>
    column === 'muscle'
      ? names(row.slug)
      : column === 'sets'
        ? row.weightedSets
        : column === 'reps'
          ? row.totalReps
          : row.volume
  );
  // The engine lists the newest week first; the chart reads oldest to newest.
  const weeksOldestFirst = [...(screen?.weekly ?? [])].sort((a, b) => a.startTs - b.startTs);
  const weekRows = orderRows(screen?.weekly ?? [], weekOrder, (row, column) =>
    column === 'week'
      ? row.startTs
      : column === 'sessions'
        ? row.activityCount
        : column === 'sets'
          ? row.totalSets
          : row.maxWeightedSets
  );
  const exercises = exerciseRows(screen?.exercises ?? [], muscle);
  const filterText = readFilterText(route);
  const [filterDraft, setFilterDraft] = useFilterDraft(filterText, (next) =>
    replaceRoute(withFilterText(route, next))
  );
  const exercisesShown = exercises.filter((row) =>
    matchesFilter(filterText, [row.name, ...row.muscles.map(names)])
  );
  const exerciseSorted = orderRows(exercisesShown, exerciseOrder, (row, column) =>
    column === 'name'
      ? row.name
      : column === 'muscles'
        ? row.muscles.length
        : column === 'sets'
          ? row.sets
          : column === 'reps'
            ? row.reps
            : row.volume
  );

  const muscleColumns: Column<Volume>[] = [
    {
      key: 'muscle',
      header: t('connectPage.strength.colMuscle'),
      sortable: true,
      clip: true,
      cell: (row) => names(row.slug),
    },
    {
      key: 'sets',
      header: t('connectPage.strength.colWeightedSets'),
      numeric: true,
      sortable: true,
      cell: (row) => setCount(row.weightedSets),
    },
    {
      key: 'reps',
      header: t('connectPage.strength.colReps'),
      numeric: true,
      sortable: true,
      cell: (row) => groupedNumber(row.totalReps),
    },
    {
      key: 'volume',
      header: t('connectPage.strength.colVolume', { unit: symbol }),
      numeric: true,
      sortable: true,
      cell: (row) => groupedNumber(row.volume),
    },
  ];
  const weekColumns: Column<Week>[] = [
    {
      key: 'week',
      header: t('connectPage.strength.colWeekOf'),
      sortable: true,
      cell: (row) => dayText(row.startTs),
    },
    {
      key: 'sessions',
      header: t('connectPage.strength.colSessions'),
      numeric: true,
      sortable: true,
      cell: (row) => String(row.activityCount),
    },
    {
      key: 'sets',
      header: t('connectPage.strength.colSets'),
      numeric: true,
      sortable: true,
      cell: (row) => String(row.totalSets),
    },
    {
      key: 'most',
      header: t('connectPage.strength.colMostWorked'),
      sortable: true,
      cell: (row) => {
        const top = mostWorkedMuscle(row);
        return top === null
          ? setCount(row.maxWeightedSets)
          : `${names(top.slug)} · ${setCount(top.weightedSets)}`;
      },
    },
  ];
  const exerciseColumns: Column<ExerciseRow>[] = [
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
      cell: (row) => row.muscles.map(names).join(', '),
    },
    {
      key: 'sets',
      header: t('connectPage.strength.colSets'),
      numeric: true,
      sortable: true,
      cell: (row) => String(row.sets),
    },
    {
      key: 'reps',
      header: t('connectPage.strength.colReps'),
      numeric: true,
      sortable: true,
      cell: (row) => groupedNumber(row.reps),
    },
    {
      key: 'volume',
      header: t('connectPage.strength.colVolume', { unit: symbol }),
      numeric: true,
      sortable: true,
      cell: (row) => groupedNumber(row.volume),
    },
  ];

  const sorted = <C extends string>(
    table: string,
    order: { column: C; descending: boolean },
    fallback: { column: C; descending: boolean },
    numeric: readonly C[]
  ) => ({
    sort: sortProp(order),
    onSort: (key: string) =>
      go(
        writeTableOrder(
          route,
          table,
          nextOrder(order, key as C, numeric.includes(key as C)),
          fallback
        )
      ),
  });

  return (
    <section id="strength">
      <PageHeader
        views={<SavedViews route={route} />}
        start={
          <div
            ref={scope}
            className="strength-scope"
            data-roving
            role="group"
            aria-label={t('connectPage.strength.heading')}
          >
            <PeriodPicker
              value={period}
              onChange={(next) => go(withQuery(base, periodChanges(next, STRENGTH_PERIOD)))}
            />
            {muscle === null ? null : (
              <Chip selected onToggle={() => choose(muscle)}>
                {names(muscle)}
              </Chip>
            )}
            <LinkButton
              id="strength-all-exercises"
              variant="ghost"
              size="sm"
              href={write({ screen: 'exercises', id: null, query: [] })}
            >
              {t('connectPage.strength.allExercises')}
            </LinkButton>
          </div>
        }
        primary={
          <LinkButton
            id="strength-workouts"
            variant="primary"
            size="sm"
            href={write({ screen: 'workout', id: 'new', query: [] })}
          >
            {t('connectPage.workouts.open')}
          </LinkButton>
        }
      />
      {owed > 0 ? (
        <p id="strength-owed" className="notice" role="status">
          {t('connectPage.strength.owed', { count: owed })}
        </p>
      ) : null}

      <div className="strength-overview">
        <Card label={t('strength.muscleGroupVolume')}>
          <CardHeader
            title={t('strength.muscleGroupVolume')}
            actions={
              muscle === null ? null : (
                <Button size="sm" variant="ghost" onClick={() => choose(muscle)}>
                  {t('strength.clearMuscle', { muscle: names(muscle) })}
                </Button>
              )
            }
          />
          <BodyFigure
            volumes={volumes}
            shadeCeilings={screen?.summary.shadeCeilings ?? NO_SHADE_CEILINGS}
            sex={sex}
            names={names}
            chosen={muscle}
            onChoose={choose}
          />
          <p className="meta">{t('strength.relativeWeightedSets')}</p>
        </Card>

        <Card label={t('connectPage.strength.weeks')}>
          <CardHeader
            title={t('connectPage.strength.weeks')}
            actions={<span className="meta">{t('connectPage.strength.setsPerWeek')}</span>}
          />
          <div id="strength-volume-chart">
            <Chart
              kind="bar"
              categories={weeksOldestFirst.map((week) => dayText(week.startTs))}
              series={[
                {
                  name: t('connectPage.strength.colSets'),
                  colour: 'var(--colour-chart-series)',
                  values: weeksOldestFirst.map((week) => week.totalSets),
                },
              ]}
              format={(value) => String(Math.round(value))}
              yTitle={t('connectPage.strength.colSets')}
              label={t('connectPage.strength.weeks')}
              empty={t('connectPage.strength.weeks')}
              none="–"
            />
          </div>
        </Card>

        <Card label={t('connectPage.strength.balance')}>
          <CardHeader title={t('connectPage.strength.balance')} />
          <ul id="strength-balance" className="balance-list">
            {(screen?.summary.balance ?? []).map((pair) => (
              <BalanceRow key={pair.id} pair={pair} names={names} />
            ))}
          </ul>
          <p className="meta">{t('strength.balanceFootnote')}</p>
        </Card>
      </div>

      <div className="strength-tables">
        <Card className="strength-table" label={exercisesTitle}>
          <CardHeader title={exercisesTitle} />
          {split === null ? null : (
            <p id="strength-muscle-split" className="meta" data-primary={split.primary}>
              {splitText(t, split)}
            </p>
          )}
          <DataTable
            label={t('connectPage.strength.exercises')}
            tableId="strength-exercises"
            exportName={tableFileName('strength-exercises', periodSlug(period))}
            labels={labels}
            filter={{
              id: 'strength-exercises-search',
              label: t('connectPage.filter.exercises'),
              clearLabel: t('connectPage.filter.clear'),
              value: filterDraft,
              onChange: setFilterDraft,
              count: filterCount(exercisesShown.length, exercises.length),
              countText: (count) => t('connectPage.filter.count', count),
            }}
            columns={exerciseColumns}
            rows={exerciseSorted}
            rowKey={(row) => row.id}
            href={(row) => write({ screen: 'exercise', id: row.id, query: [] })}
            selectable
            bulkActions={[
              compareAction<ExerciseRow>(t, {
                max: MAX_EXERCISES,
                href: (chosen) => exerciseCompareHref(chosen.map((row) => row.id)),
              }),
            ]}
            {...sorted('strength-exercises', exerciseOrder, EXERCISE_ORDER, [
              'sets',
              'reps',
              'volume',
            ])}
          />
        </Card>
        <Card className="strength-table" label={t('connectPage.strength.muscles')}>
          <CardHeader title={t('connectPage.strength.muscles')} />
          <DataTable
            label={t('connectPage.strength.muscles')}
            tableId="strength-muscles"
            exportName={tableFileName('strength-muscles', periodSlug(period))}
            labels={labels}
            columns={muscleColumns}
            rows={muscleRows}
            rowKey={(row) => row.slug}
            selectedKey={muscle}
            onRowClick={(row) => choose(row.slug)}
            {...sorted('strength-muscles', muscleOrder, MUSCLE_ORDER, ['sets', 'reps', 'volume'])}
          />
        </Card>
      </div>
      <Card className="strength-table">
        <CardHeader title={t('connectPage.strength.weeks')} />
        <DataTable
          label={t('connectPage.strength.weeks')}
          tableId="strength-weeks"
          exportName={tableFileName('strength-weeks', periodSlug(period))}
          labels={labels}
          columns={weekColumns}
          rows={weekRows}
          rowKey={(row) => String(row.startTs)}
          {...sorted('strength-weeks', weekOrder, WEEK_ORDER, ['week', 'sessions', 'sets', 'most'])}
        />
      </Card>
      <Card label={t('connectPage.strength.progressions')}>
        <CardHeader title={t('connectPage.strength.progressions')} />
        <ul id="strength-progressions" className="progression-list">
          {(screen?.progressions ?? []).map((progression) => (
            <ProgressionCard
              key={progression.muscleSlug}
              progression={progression}
              name={names(progression.muscleSlug)}
            />
          ))}
        </ul>
      </Card>
    </section>
  );
}

export function StrengthPage({ route }: PageProps) {
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const today = new Date();
  const period = periodOf(route);
  // A period that closed before today names its last day, so the engine ends there; one that
  // reaches today asks for the days back from today, all time for a library's worth.
  const { days, endTs } = windowOf(period, today);
  const read = useRead(
    'strength.screen',
    endTs === null
      ? { nowWallSeconds, periodDays: rangeDays(period, today), endTs: null }
      : { nowWallSeconds, periodDays: days, endTs }
  );
  const sex = useRead('settings.profile', { unused: null }).data?.sex;
  return (
    // Until the first answer the pane draws its own empty figures inside the box the answer
    // will fill, so nothing moves when the answer lands.
    read.data === undefined && !read.error ? (
      <div className="reading">
        <StrengthPane route={route} screen={undefined} sex={sex} />
      </div>
    ) : (
      <Reading read={read} subject="connectPage.strength.heading">
        {(screen) => <StrengthPane route={route} screen={screen} sex={sex} />}
      </Reading>
    )
  );
}
