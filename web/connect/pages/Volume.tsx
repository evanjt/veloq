// The Volume page: totals per week, month or year by sport family over a range. The bucket, the
// measure, the view, the period and the families live in the address; one `fitness.totals` read
// names them, and the bars, the table under them and the running lines all draw its answer. A
// bucket opened lists its activities from `feed.page` for the bucket's days and families.

import type { ParseKeys } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SPORT_FAMILIES, familyLabel } from '../families';
import { Chart } from '../charts/Chart';
import { compareLineColour } from '../charts/colours';
import { monthTickLabels } from '../dashboard';
import { settledNow } from '../fitness';
import {
  totalClock,
  dayTextOf,
  groupedNumber,
  km,
  longKm,
  metresOfDistance,
  monthTitleOf,
  plainNumber,
  climb,
} from '../format';
import type { Card } from '../feedReads';
import { periodSlug } from '../period';
import { go } from '../router';
import { Reading } from '../shell/StatePanes';
import { tableFileName } from '../ui/tableCsv';
import { useTableLabels } from '../tableLabels';
import {
  Alert,
  Button,
  Chip,
  ChipGroup,
  DataTable,
  EmptyState,
  PageHeader,
  PreviewFrame,
  SegmentedControl,
  type Column,
} from '../ui';
import { PeriodPicker } from '../ui/PeriodPicker';
import { useRead } from '../useRead';
import {
  BUCKETS,
  MEASURES,
  VIEWS,
  bucketActivitiesHref,
  bucketFeedAsk,
  bucketRange,
  measureValue,
  runningLines,
  sortRows,
  stackSeries,
  volumeAsk,
  volumeChoices,
  volumeQuery,
  volumeRows,
  type Answer,
  type Bucket,
  type Figures,
  type Measure,
  type SortKey,
  type VolumeChoices,
  type VolumeRow,
} from '../volume';
import type { PageProps } from './types';

/** A measure's value as the page writes it, in the athlete's units. */
export function measureText(measure: Measure, value: number): string {
  switch (measure) {
    case 'time':
      return totalClock(value) ?? '';
    case 'distance':
      return km(value) ?? '';
    case 'climb':
      return climb(value) ?? '';
    default:
      return groupedNumber(Math.round(value));
  }
}

/** A measure's value on the chart's value axis: hours, then the distance unit, then the figure itself. */
const chartValue = (measure: Measure, value: number): number =>
  measure === 'time' ? value / 3600 : measure === 'distance' ? value / metresOfDistance(1) : value;

const chartText = (measure: Measure, value: number): string =>
  measure === 'time'
    ? `${plainNumber(value)} h`
    : measure === 'distance'
      ? (longKm(value * metresOfDistance(1)) ?? '')
      : measure === 'climb'
        ? (climb(value) ?? '')
        : groupedNumber(Math.round(value));

export function VolumePage({ route }: PageProps) {
  const choices = volumeChoices(route);
  const now = useMemo(() => settledNow(), []);
  const key = JSON.stringify(choices);
  const ask = useMemo(
    () => volumeAsk(choices, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now]
  );
  const read = useRead('fitness.totals', ask);
  const choose = (next: Partial<VolumeChoices>) => go(volumeQuery(route, { ...choices, ...next }));
  return (
    <div id="volume" className="volume">
      <Header choices={choices} choose={choose} />
      <Reading read={read} subject="connectPage.read.subject.fitness">
        {(answer) => <Body answer={answer} choices={choices} ask={ask} />}
      </Reading>
    </div>
  );
}

function Header({
  choices,
  choose,
}: {
  choices: VolumeChoices;
  choose: (next: Partial<VolumeChoices>) => void;
}) {
  const { t } = useTranslation();
  return (
    <PageHeader
      start={
        <>
          <SegmentedControl
            id="volume-bucket"
            label={t('connectPage.volume.bucketLabel')}
            value={choices.bucket}
            options={BUCKETS.map((value) => ({
              value,
              label: t(`connectPage.volume.bucket.${value}` as ParseKeys),
            }))}
            onChange={(bucket) => choose({ bucket })}
          />
          <SegmentedControl
            id="volume-measure"
            label={t('connectPage.volume.measureLabel')}
            value={choices.measure}
            options={MEASURES.map((value) => ({
              value,
              label: t(`connectPage.volume.measure.${value}` as ParseKeys),
            }))}
            onChange={(measure) => choose({ measure })}
          />
          <SegmentedControl
            id="volume-view"
            label={t('connectPage.volume.viewLabel')}
            value={choices.view}
            options={VIEWS.map((value) => ({
              value,
              label: t(`connectPage.volume.view.${value}` as ParseKeys),
            }))}
            onChange={(view) => choose({ view })}
          />
          <PeriodPicker value={choices.period} onChange={(period) => choose({ period })} />
          <ChipGroup label={t('connectPage.library.sportLabel')}>
            {SPORT_FAMILIES.map((family) => {
              const on = choices.families.includes(family);
              return (
                <Chip
                  key={family}
                  selected={on}
                  onToggle={() =>
                    choose({
                      families: on
                        ? choices.families.filter((held) => held !== family)
                        : [...choices.families, family],
                    })
                  }
                >
                  {t(familyLabel(family))}
                </Chip>
              );
            })}
          </ChipGroup>
        </>
      }
    />
  );
}

/** What a bucket is called: its week's first day, its month or its year. */
function bucketName(day: string, bucket: Bucket): string {
  return bucket === 'year'
    ? day.slice(0, 4)
    : bucket === 'month'
      ? monthTitleOf(day)
      : dayTextOf(day);
}

function Body({
  answer,
  choices,
  ask,
}: {
  answer: Answer;
  choices: VolumeChoices;
  ask: ReturnType<typeof volumeAsk>;
}) {
  const { t, i18n } = useTranslation();
  const { bucket, measure, view } = choices;
  const [opened, setOpened] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({
    key: 'date',
    dir: 'asc',
  });
  const rows = useMemo(() => volumeRows(answer), [answer]);
  const days = rows.map((row) => row.day);
  const soFar = (row: VolumeRow) => (row.partial ? ` ${t('connectPage.volume.soFar')}` : '');
  const measureName = t(`connectPage.volume.measure.${measure}` as ParseKeys);
  const bucketNamed = t(`connectPage.volume.bucket.${bucket}` as ParseKeys);
  const openedRow = rows.find((row) => row.day === opened) ?? null;

  const notFetched = answer.coverage === 'notFetched' && rows.every((row) => row.total.count === 0);
  // Some of the range is held and the rest is not, so the months not on the phone read short.
  const partlyFetched = answer.coverage === 'notFetched' && !notFetched;
  const empty = t('connectPage.volume.empty');

  return (
    <div className="volume-body">
      <div className="volume-main">
        {partlyFetched ? (
          <Alert tone="info" id="volume-not-fetched-part">
            {t('connectPage.volume.notFetchedPart')}
          </Alert>
        ) : null}
        {notFetched ? (
          <EmptyState
            title={t('connectPage.volume.notFetched')}
            detail={t('connectPage.volume.notFetchedDetail')}
          />
        ) : view === 'bars' ? (
          <Chart
            kind="stacked"
            categories={rows.map((row) => `${bucketName(row.day, bucket)}${soFar(row)}`)}
            tickLabels={
              bucket === 'year'
                ? days.map((day) => day.slice(0, 4))
                : monthTickLabels(days, i18n.language)
            }
            series={stackSeries(answer, measure).map((stack) => ({
              name: t(familyLabel(stack.family)),
              colour: `var(--colour-sport-${stack.family})`,
              values: stack.values.map((value) => chartValue(measure, value)),
            }))}
            format={(value) => chartText(measure, value)}
            label={t('connectPage.volume.chartLabel', {
              measure: measureName,
              bucket: bucketNamed,
            })}
            xTitle={bucketNamed}
            yTitle={measureName}
            empty={empty}
            none={t('connectPage.volume.none')}
            picked={openedRow ? rows.indexOf(openedRow) : null}
            onPick={(at) => setOpened(rows[at]?.day ?? null)}
            exportAs={['volume', bucket, measure]}
          />
        ) : (
          <Running answer={answer} measure={measure} empty={empty} />
        )}
        <VolumeTable
          rows={rows}
          answer={answer}
          choices={choices}
          sort={sort}
          opened={opened}
          onSort={(key) =>
            setSort((was) => ({ key, dir: was.key === key && was.dir === 'asc' ? 'desc' : 'asc' }))
          }
          onOpen={setOpened}
          soFar={soFar}
        />
      </div>
      <PreviewFrame id="volume-bucket-panel" label={t('connectPage.volume.panel')}>
        {openedRow ? (
          <BucketPanel
            title={`${bucketName(openedRow.day, bucket)}${soFar(openedRow)}`}
            range={bucketRange(openedRow.day, bucket, ask)}
            families={choices.families}
            onClose={() => setOpened(null)}
          />
        ) : null}
      </PreviewFrame>
    </div>
  );
}

function Running({ answer, measure, empty }: { answer: Answer; measure: Measure; empty: string }) {
  const { t, i18n } = useTranslation();
  const lines = useMemo(() => runningLines(answer.cumulative, measure), [answer, measure]);
  const dayLabel = (day: number) =>
    new Date(Date.UTC(2001, 0, day)).toLocaleDateString(i18n.language, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  const measureName = t(`connectPage.volume.measure.${measure}` as ParseKeys);
  return (
    <Chart
      kind="line"
      categories={lines.days.map(dayLabel)}
      x={{ values: lines.days, kind: 'number', format: dayLabel, locale: i18n.language }}
      series={lines.years.map((line, at) => ({
        name: String(line.year),
        colour: compareLineColour(`line-${at % 10}`),
        values: line.values.map((value) => (value === null ? null : chartValue(measure, value))),
      }))}
      format={(value) => chartText(measure, value)}
      label={t('connectPage.volume.cumulativeLabel', { measure: measureName })}
      xTitle={t('connectPage.volume.axisDay')}
      yTitle={measureName}
      empty={empty}
      none={t('connectPage.volume.none')}
      exportAs={['volume', 'cumulative', measure]}
    />
  );
}

function VolumeTable(props: {
  rows: readonly VolumeRow[];
  answer: Answer;
  choices: VolumeChoices;
  sort: { key: SortKey; dir: 'asc' | 'desc' };
  opened: string | null;
  onSort: (key: SortKey) => void;
  onOpen: (day: string) => void;
  soFar: (row: VolumeRow) => string;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const { bucket, measure } = props.choices;
  const families = [...new Set(props.rows.flatMap((row) => [...row.cells.keys()]))];
  const figure = (key: SortKey, name: ParseKeys, pick: (total: Figures) => number, as: Measure) =>
    ({
      key,
      header: t(name),
      numeric: true,
      sortable: true,
      cell: (row) => measureText(as, pick(row.total)),
      ...(key === 'load'
        ? {
            cellProps: (row: VolumeRow) =>
              row.total.loadlessCount > 0
                ? { title: t('connectPage.volume.loadless', { n: row.total.loadlessCount }) }
                : {},
          }
        : {}),
    }) satisfies Column<VolumeRow>;
  const columns: Column<VolumeRow>[] = [
    {
      key: 'date',
      header: t(`connectPage.volume.bucket.${bucket}` as ParseKeys),
      sortable: true,
      primary: true,
      cell: (row) => `${bucketName(row.day, bucket)}${props.soFar(row)}`,
    },
    figure('count', 'connectPage.volume.measure.count', (total) => total.count, 'count'),
    figure('time', 'connectPage.volume.measure.time', (total) => total.movingSeconds, 'time'),
    figure('distance', 'connectPage.volume.measure.distance', (total) => total.metres, 'distance'),
    figure('climb', 'connectPage.volume.measure.climb', (total) => total.climbMetres, 'climb'),
    figure('load', 'connectPage.volume.measure.load', (total) => total.load, 'load'),
    ...families.map((family): Column<VolumeRow> => ({
      key: `family-${family}`,
      header: t(familyLabel(family)),
      numeric: true,
      defaultHidden: true,
      cell: (row) => {
        const cell = row.cells.get(family);
        return cell ? measureText(measure, measureValue(cell, measure)) : '';
      },
    })),
  ];
  const sorted = sortRows(props.rows, props.sort.key, props.sort.dir);
  return (
    <DataTable
      label={t('connectPage.volume.table')}
      tableId="volume-table"
      labels={labels}
      columns={columns}
      rows={sorted}
      rowKey={(row) => row.day}
      sort={{ key: props.sort.key, direction: props.sort.dir }}
      onSort={(key) => props.onSort(key as SortKey)}
      selectedKey={props.opened}
      onRowClick={(row) => props.onOpen(row.day)}
      onOpen={(row) => props.onOpen(row.day)}
      rowProps={(row) => ({ 'data-partial': row.partial || undefined })}
      exportName={tableFileName('volume', bucket, periodSlug(props.choices.period))}
      empty={{ title: t('connectPage.volume.empty') }}
    />
  );
}

function BucketPanel({
  title,
  range,
  families,
  onClose,
}: {
  title: string;
  range: { from: string; to: string };
  families: VolumeChoices['families'];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const read = useRead('feed.page', bucketFeedAsk(range, families));
  const cards = (read.data?.cards ?? []) as Card[];
  return (
    <section className="volume-panel" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          {t('connectPage.volume.close')}
        </Button>
      </header>
      {read.data && cards.length === 0 ? <p>{t('connectPage.volume.panelEmpty')}</p> : null}
      <ul>
        {cards.map((card) => (
          <li key={card.id} data-id={card.id}>
            <a href={`#/activity/${encodeURIComponent(card.id)}`}>{card.name}</a>
            <span>{dayTextOf(card.startDateLocal ?? '')}</span>
          </li>
        ))}
      </ul>
      <a href={bucketActivitiesHref(range, families)}>{t('connectPage.volume.openInActivities')}</a>
    </section>
  );
}
