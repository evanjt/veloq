// The Explore page: one figure against another across the activities of a range. The chosen pair,
// the period and the sport families live in the address; one `fitness.activities` read names them
// and the answer is placed as it comes. A drag boxes the dots inside it, and the selection goes to
// Compare or to the Activities list.

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FIGURES,
  applyBox,
  boxSelection,
  decodePoints,
  exploreAsk,
  exploreChoices,
  exploreQuery,
  selectionActions,
  sortRows,
  type Axis,
  type ExploreChoices,
  type Figure,
  type Point,
  type SortKey,
} from '../explore';
import { SPORT_FAMILIES, familyLabel } from '../families';
import { settledNow } from '../fitness';
import { climb, totalClock, dayText, dayTextOf, groupedNumber, km, kmh } from '../format';
import { Preview } from '../ObjectPreview';
import { go } from '../router';
import { Reading } from '../shell/StatePanes';
import { Button, Chip, ChipGroup, DataTable, PageHeader, PreviewFrame, Select } from '../ui';
import type { Column } from '../ui/DataTable';
import { useTableLabels } from '../tableLabels';
import { PeriodPicker } from '../ui/PeriodPicker';
import { useRead } from '../useRead';
import type { Methods } from '../schema';
import { ExploreChart } from './ExploreChart';
import type { PageProps } from './types';

/** A figure's value as the page writes it, in the athlete's units. */
export function figureText(axis: Axis, value: number): string {
  switch (axis) {
    case 'distance':
      return km(value) ?? '';
    case 'movingTime':
      return totalClock(value) ?? '';
    case 'averageSpeed':
      return kmh(value) ?? '';
    case 'climb':
      return climb(value) ?? '';
    case 'date':
      return dayText(value / 1000);
    case 'intensity':
      return `${Math.round(value)}%`;
    case 'efficiencyFactor':
    case 'decoupling':
      return String(Math.round(value * 100) / 100);
    default:
      return groupedNumber(Math.round(value));
  }
}

export function ExplorePage({ route }: PageProps) {
  const choices = exploreChoices(route);
  const now = useMemo(() => settledNow(), []);
  const key = JSON.stringify(choices);
  const ask = useMemo(
    () => exploreAsk(choices, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now]
  );
  const read = useRead('fitness.activities', ask);
  const choose = (next: Partial<ExploreChoices>) =>
    go(exploreQuery(route, { ...choices, ...next }));
  return (
    <div id="explore" className="explore">
      <Header choices={choices} choose={choose} />
      <Reading read={read} subject="connectPage.read.subject.fitness">
        {(answer) => <Body answer={answer} choices={choices} />}
      </Reading>
    </div>
  );
}

function Header({
  choices,
  choose,
}: {
  choices: ExploreChoices;
  choose: (next: Partial<ExploreChoices>) => void;
}) {
  const { t } = useTranslation();
  const figures = FIGURES.map((figure) => ({ value: figure.id, label: t(figure.label) }));
  return (
    <PageHeader
      start={
        <>
          <Select
            id="explore-x"
            label={t('connectPage.explore.xAxis')}
            value={choices.x}
            options={[
              { value: 'date', label: t('connectPage.explore.figure.date') },
              ...figures.filter((figure) => figure.value !== choices.y),
            ]}
            onChange={(value) => choose({ x: value as Axis })}
          />
          <Select
            id="explore-y"
            label={t('connectPage.explore.yAxis')}
            value={choices.y}
            options={figures.filter((figure) => figure.value !== choices.x)}
            onChange={(value) => choose({ y: value as Figure })}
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

type Answer = Methods['fitness.activities']['result'];

function Body({ answer, choices }: { answer: Answer; choices: ExploreChoices }) {
  const { t, i18n } = useTranslation();
  const { x, y } = choices;
  const { points, noPair } = useMemo(() => decodePoints(answer, x, y), [answer, x, y]);
  const [selected, setSelected] = useState<string[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({
    key: 'date',
    dir: 'asc',
  });
  const known = new Set(points.map((p) => p.id));
  const held = selected.filter((id) => known.has(id));
  const actions = selectionActions(held);
  const rows = sortRows(points, sort.key, sort.dir);
  const figureName = (axis: Axis) =>
    t(FIGURES.find((figure) => figure.id === axis)?.label ?? 'connectPage.explore.figure.date');
  const xName = figureName(x);
  const yName = figureName(y);
  const sortBy = (key: SortKey) =>
    setSort((was) => ({ key, dir: was.key === key && was.dir === 'asc' ? 'desc' : 'asc' }));

  return (
    <div
      className="explore-body"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setSelected([]);
      }}
    >
      <div className="explore-main">
        <ExploreChart
          points={points}
          trend={x === 'date' ? null : (answer.trend ?? null)}
          time={x === 'date'}
          formatX={(value) => figureText(x, value)}
          formatY={(value) => figureText(y, value)}
          xTitle={xName}
          yTitle={yName}
          label={t('connectPage.explore.chartLabel', { y: yName, x: xName })}
          empty={t('connectPage.explore.empty')}
          locale={i18n.language}
          selected={held}
          hovered={hovered}
          onHover={setHovered}
          onOpen={setOpened}
          onToggle={(id) =>
            setSelected(held.includes(id) ? held.filter((one) => one !== id) : [...held, id])
          }
          onBox={(box, add) => setSelected(applyBox(held, boxSelection(points, box), add))}
          onClear={() => setSelected([])}
        />
        {noPair > 0 ? (
          <p className="explore-note" data-note="no-pair">
            {t('connectPage.explore.noPair', { n: noPair })}
          </p>
        ) : null}
        <div
          className="explore-actions"
          role="group"
          aria-label={t('connectPage.explore.selection')}
        >
          <span data-selection-count>{t('connectPage.explore.selected', { n: held.length })}</span>
          {actions.compare ? (
            <a href={actions.compare}>{t('connectPage.explore.compare')}</a>
          ) : null}
          {actions.compareLimit !== null ? (
            <span data-note="compare-limit">
              {t('connectPage.explore.compareLimit', { max: actions.compareLimit })}
            </span>
          ) : null}
          {actions.activities ? (
            <a href={actions.activities}>{t('connectPage.explore.openInActivities')}</a>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={held.length === 0}
            onClick={() => setSelected([])}
          >
            {t('connectPage.explore.clear')}
          </Button>
        </div>
        <ExploreTable
          rows={held.length > 0 ? rows.filter((p) => held.includes(p.id)) : rows}
          xName={xName}
          yName={yName}
          x={x}
          y={y}
          sort={sort}
          onSort={sortBy}
          hovered={hovered}
          selected={held}
          onHover={setHovered}
          onOpen={setOpened}
          onSelect={setSelected}
        />
      </div>
      <PreviewFrame id="explore-preview" label={t('connectPage.explore.preview')}>
        {opened ? <Preview kind="activity" id={opened} /> : null}
      </PreviewFrame>
    </div>
  );
}

function ExploreTable(props: {
  rows: readonly Point[];
  xName: string;
  yName: string;
  x: Axis;
  y: Figure;
  sort: { key: SortKey; dir: 'asc' | 'desc' };
  onSort: (key: SortKey) => void;
  hovered: string | null;
  selected: readonly string[];
  onHover: (id: string | null) => void;
  onOpen: (id: string) => void;
  onSelect: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const columns: Column<Point>[] = [
    {
      key: 'name',
      header: t('connectPage.explore.name'),
      primary: true,
      sortable: true,
      cell: (p) => p.name,
      text: (p) => p.name,
    },
    {
      key: 'date',
      header: t('connectPage.explore.figure.date'),
      sortable: true,
      cell: (p) => dayTextOf(p.start),
    },
    {
      key: 'x',
      header: props.xName,
      numeric: true,
      sortable: true,
      cell: (p) => figureText(props.x, p.x),
    },
    {
      key: 'y',
      header: props.yName,
      numeric: true,
      sortable: true,
      cell: (p) => figureText(props.y, p.y),
    },
  ];
  return (
    <DataTable
      label={t('connectPage.explore.chartLabel', { y: props.yName, x: props.xName })}
      tableClassName="explore-table"
      labels={labels}
      columns={columns}
      rows={props.rows}
      rowKey={(p) => p.id}
      rowProps={(p) => ({ 'data-id': p.id })}
      sort={{ key: props.sort.key, direction: props.sort.dir }}
      onSort={(key) => props.onSort(key as SortKey)}
      rowAction="select"
      selectable
      selectedKeys={props.selected}
      onSelectionChange={(rows) => props.onSelect(rows.map((p) => p.id))}
      onRowClick={(p) => props.onOpen(p.id)}
      onRowHover={(p) => props.onHover(p ? p.id : null)}
      litKey={props.hovered}
      onOpen={(p) => props.onOpen(p.id)}
    />
  );
}
