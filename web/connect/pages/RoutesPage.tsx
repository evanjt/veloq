// The routes and sections pages: the list on the left, a slot for the map in
// the centre and the selected row's detail on the right. The list is the
// engine's own read for the sort, search and chips in the address; nothing
// here orders or counts what the engine did.

import type { ParseKeys } from 'i18next';
import { useEffect, useState } from 'react';

import { registerShortcuts } from '../shortcuts';
import { useTranslation } from 'react-i18next';
import { sectionPalette } from '@/theme/colors';

import { attemptTime, km } from '../format';
import { MapLayersPanel, useMapStyle } from '../map/MapControls';
import { RoutesMap } from '../map/RoutesMap';
import { useTableLabels } from '../tableLabels';
import { filterCount } from '../ui/filterText';
import { useFilterDraft, useLastAnswered } from '../useFilterDraft';
import { sportMark, THUMB, trackShape } from '../preview';
import {
  Card,
  Chip as ChipToggle,
  ChipGroup,
  DataTable,
  ListFilter,
  Menu,
  PageHeader,
  SegmentedControl,
  Skeleton,
  SplitPane,
  type Column,
} from '../ui';
import {
  CHIPS,
  COLUMNLESS_SORTS,
  ROUTE_FAMILIES,
  STATUSES,
  fromRoute,
  queryFor,
  sortedBy,
  toRoute,
  toggled,
  withFamily,
  type Chip,
  type ListState,
} from '../routesList';
import { go, queryValue, write, type Route } from '../router';
import { useQueries } from '../useRead';
import { useSelectionExport } from '../useSelectionExport';
import { useWholeScreen } from '../useWholeScreen';
import type { ReadError } from '../query';
import type { Methods } from '../schema';
import { Preview } from '../ObjectPreview';
import { SelectionCard } from '../SelectionCard';
import { RoutePage } from './RouteDetail';
import { Refused } from './routePanes';

import { LIST_PANE_PROPS } from '../ui/listPane';

type Screen = Methods['routes.screen']['result'];

const SORT_NAMES: Record<string, ParseKeys> = {
  nearby: 'connectPage.routes.sortNearby',
  activities: 'connectPage.routes.sortActivities',
  visits: 'connectPage.routes.sortVisits',
  signature: 'connectPage.routes.sortRelevance',
  distance: 'connectPage.routes.sortDistance',
  name: 'connectPage.routes.sortName',
};

const sortName = (key: string): ParseKeys => SORT_NAMES[key] ?? 'connectPage.routes.sortRelevance';

const CHIP_NAMES: Record<Chip, ParseKeys> = {
  custom: 'connectPage.routes.chipCustom',
  accepted: 'connectPage.routes.chipAccepted',
  review: 'connectPage.routes.chipReview',
};

type Row = {
  id: string;
  name: string;
  distance: string | null;
  count: number;
  bestTime: number | null;
  sports: string;
  /** The engine's encoded line, drawn small beside the name. */
  polyline: string;
};

/** The row's line fitted to a small square in its first sport's colour, or that sport's mark with no line. */
function RowThumb({ polyline, sports }: { polyline: string; sports: string }) {
  const sport = sportMark(sports.split(',')[0]);
  const shape = polyline ? trackShape(polyline) : null;
  if (!shape) {
    return (
      <span className="row-thumb" data-sport={sport.family} aria-hidden="true">
        {sport.mark}
      </span>
    );
  }
  return (
    <svg
      className="row-thumb"
      data-sport={sport.family}
      viewBox={`0 0 ${THUMB} ${THUMB}`}
      aria-hidden="true"
    >
      <path d={shape.path} className="thumb-line" />
    </svg>
  );
}

/** One list: its own search, sort and chips over the rows the engine answered for it. */
function ListColumn({
  state,
  read,
  onChange,
  onHover,
  lit,
}: {
  state: ListState;
  read: { value: Screen | null; failed: boolean; error: ReadError | null; retry: () => void };
  onChange: (next: Partial<ListState>) => void;
  onHover: (id: string | null) => void;
  /** The row whose line the pointer is on in the map. */
  lit: string | null;
}) {
  const { t } = useTranslation();
  const tableLabels = useTableLabels();
  const sections = state.kind === 'sections';
  const exports = useSelectionExport<Row>(sections ? 'section' : 'route', (row) => ({
    id: row.id,
    label: row.name,
  }));
  const answered = useLastAnswered(read.value ?? undefined);
  const filtering = state.search.trim() !== '' || state.chips.length > 0 || state.family !== null;

  const rows: Row[] = sections
    ? (answered?.sections ?? []).map((row) => ({
        id: row.id,
        name: row.name ?? t('connectPage.routes.unnamedSection'),
        distance: km(row.distanceMeters),
        count: row.visitCount,
        bestTime: null,
        sports: row.sportTypes.join(', '),
        polyline: row.encodedPolyline,
      }))
    : (answered?.groups ?? []).map((row) => ({
        id: row.groupId,
        name: row.customName ?? t('connectPage.routes.unnamedRoute'),
        distance: km(row.distanceMeters),
        count: row.activityCount,
        bestTime: row.bestTime,
        sports: row.sportTypes.join(', '),
        polyline: row.encodedPolyline,
      }));
  const total = sections ? answered?.filteredSectionCount : answered?.filteredGroupCount;
  const held = sections ? answered?.sectionCount : answered?.groupCount;
  const countSort = sections ? 'visits' : 'activities';
  const label = sections ? t('connectPage.routes.sections') : t('connectPage.routes.routes');
  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t(sortName('name')),
      sortable: true,
      clip: true,
      cell: (row) => row.name,
    },
    {
      key: 'distance',
      header: t(sortName('distance')),
      numeric: true,
      sortable: true,
      cell: (row) => row.distance,
    },
    {
      key: countSort,
      header: t(sortName(countSort)),
      numeric: true,
      sortable: true,
      cell: (row) => String(row.count),
    },
    ...(sections
      ? []
      : [
          {
            key: 'bestTime',
            header: t('connectPage.routes.bestTime'),
            numeric: true,
            defaultHidden: true,
            cell: (row: Row) => (row.bestTime === null ? null : attemptTime(row.bestTime)),
          },
        ]),
    {
      key: 'sports',
      header: t('connectPage.routes.type'),
      clip: true,
      defaultHidden: true,
      cell: (row) => row.sports,
    },
  ];
  const sortBy = (sort: string) => {
    const next = sortedBy(state, sort);
    onChange({ sort: next.sort, descending: next.descending, selected: null });
  };
  const columnless = COLUMNLESS_SORTS[state.kind].map((sort) => ({
    id: sort,
    label: t(sortName(sort)),
    onSelect: () => sortBy(sort),
  }));

  return (
    <div id={`${state.kind}-list`} className="pane">
      <Card label={label} className="list-card">
        {sections ? (
          <div className="filter-bar">
            <>
              <SegmentedControl
                label={t('connectPage.routes.statusLabel')}
                value={state.status}
                options={STATUSES.map((status) => ({
                  value: status,
                  label: t(
                    status === 'removed'
                      ? 'connectPage.routes.chipRemoved'
                      : 'connectPage.routes.statusActive'
                  ),
                }))}
                onChange={(status) => onChange({ ...state, status, selected: null })}
              />
              <ChipGroup label={t('connectPage.routes.show')}>
                {CHIPS.map((chip) => (
                  <ChipToggle
                    key={chip}
                    selected={state.chips.includes(chip)}
                    onToggle={() => onChange({ ...toggled(state, chip), selected: null })}
                  >
                    {t(CHIP_NAMES[chip])}
                  </ChipToggle>
                ))}
              </ChipGroup>
            </>
          </div>
        ) : (
          <div className="filter-bar">
            <ChipGroup label={t('connectPage.library.sportLabel')}>
              {ROUTE_FAMILIES.map((family) => (
                <ChipToggle
                  key={family}
                  selected={state.family === family}
                  onToggle={() =>
                    onChange({ family: withFamily(state, family).family, selected: null })
                  }
                >
                  {t(`connectPage.families.${family}`)}
                </ChipToggle>
              ))}
            </ChipGroup>
          </div>
        )}
        {read.failed && read.error ? (
          <Refused
            error={read.error}
            title={t('connectPage.routes.listFailed')}
            onRetry={read.retry}
          />
        ) : !answered ? (
          <Skeleton shape="rows" label={t('connectPage.routes.reading')} />
        ) : (
          <DataTable
            label={label}
            tableId={`${state.kind}-list`}
            labels={tableLabels}
            header={{
              count:
                total === undefined || held === undefined
                  ? ''
                  : t('connectPage.filter.count', filterCount(total, held)),
            }}
            marker={{
              header: null,
              label: t('connectPage.table.preview'),
              cell: (row) => <RowThumb polyline={row.polyline} sports={row.sports} />,
            }}
            columns={columns}
            rows={rows}
            empty={{
              title: t(
                sections ? 'connectPage.sections.noSections' : 'connectPage.routes.noRoutes'
              ),
              detail: t(
                sections ? 'connectPage.sections.noneDetail' : 'connectPage.routes.noRoutesDetail'
              ),
              ...(filtering
                ? {
                    filtered: {
                      title: t('connectPage.table.noMatch'),
                      detail: t('connectPage.table.noMatchDetail'),
                      clearLabel: t('connectPage.filter.clearAll'),
                      onClear: () =>
                        onChange({ search: '', chips: [], family: null, selected: null }),
                    },
                  }
                : {}),
            }}
            rowKey={(row) => row.id}
            sort={{ key: state.sort, direction: state.descending ? 'desc' : 'asc' }}
            onSort={sortBy}
            toolbar={
              columnless.length > 0 ? (
                <Menu
                  label={t('connectPage.routes.sort')}
                  trigger={t('connectPage.routes.sort')}
                  items={columnless}
                />
              ) : undefined
            }
            selectedKey={state.selected}
            rowAction="preview"
            onActiveChange={(row) => onChange({ selected: row.id })}
            selectable
            bulkActions={exports}
            rowActions={() => []}
            rowName={(row) => row.name}
            href={(row) =>
              write({
                screen: sections ? 'section' : 'route',
                id: row.id,
                query: [],
              })
            }
            onRowHover={(row) => onHover(row?.id ?? null)}
            litKey={lit}
          />
        )}
      </Card>
    </div>
  );
}

/**
 * The address with the selected route: `selected` names the route whose panel is open over the map.
 * A change to the list that is not the selection drops it, as a new sort or search does for the
 * other list's rows.
 */
function selectedRoute(route: Route, id: string | null, next: Partial<ListState>): Route {
  const kept = 'selected' in next ? (next.selected ?? null) : id;
  const query = route.query.filter(([key]) => key !== 'selected');
  return { ...route, query: kept ? [...query, ['selected', kept]] : query };
}

/** The routes list beside its map; one route, named by the address, is its own page. */
export function RoutesPage({ route }: { route: Route }) {
  if (route.screen === 'route') return <RoutePage key={route.id ?? ''} route={route} />;
  return <RoutesList route={route} />;
}

function RoutesList({ route }: { route: Route }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const page = fromRoute(route);
  const [hovered, setHovered] = useState<string | null>(null);
  const whole = useWholeScreen('routes', page ? (at) => queryFor(page, at) : null);
  const list = {
    value: whole.data ?? null,
    failed: whole.error !== null && whole.data === undefined,
    error: whole.error,
    retry: whole.retry,
  };
  const style = useMapStyle();
  const [withSections, setWithSections] = useState(false);
  // A new search drops the selection, as any change to the list does.
  const [draft, setDraft] = useFilterDraft(page?.routes.search ?? '', (search) => {
    if (page) go(toRoute({ ...page, routes: { ...page.routes, search } }));
  });
  useEffect(
    () => registerShortcuts([{ keys: ['Esc'], label: 'connectPage.keys.close', group: 'page' }]),
    []
  );
  if (!page) return null;
  const selected = queryValue(route, 'selected');
  const change = (next: Partial<ListState>) =>
    go(selectedRoute(toRoute({ ...page, routes: { ...page.routes, ...next } }), selected, next));
  const select = (id: string | null) => go(selectedRoute(toRoute(page), id, {}));

  return (
    <section id="routes-page" data-kind="routes">
      <PageHeader
        start={
          <ListFilter
            id="search"
            label={t('connectPage.filter.routes')}
            clearLabel={t('connectPage.filter.clear')}
            value={draft}
            onChange={setDraft}
          />
        }
      />
      <SplitPane
        label={t('connectPage.routes.routes')}
        storageKey="connect.routes.listWidth"
        {...LIST_PANE_PROPS}
        fill
        stackBelow={900}
        first={
          <ListColumn
            state={{ ...page.routes, selected }}
            read={list}
            onChange={change}
            onHover={setHovered}
            lit={hovered}
          />
        }
        second={
          <div className="map-and-preview">
            <div id="map-slot" className="pane map-host" aria-label={t('connectPage.activity.map')}>
              <RoutesMap
                base={style.base}
                terrain={style.terrain}
                queries={queries}
                target={{ kind: 'routes' }}
                hoveredRow={hovered}
                onHoverRow={setHovered}
                askedTracks={[]}
                selected={[]}
                focused={selected}
                onOpen={select}
                withOther={withSections}
                onOpenOther={(id) =>
                  go({ screen: 'sections', id: null, query: [['selected', id]] })
                }
                onPickPass={() => undefined}
              />
              <MapLayersPanel
                base={style.base}
                onBase={style.setBase}
                terrain={style.terrain}
                onTerrain={style.setTerrain}
                show={[
                  {
                    id: 'sections',
                    label: t('maps.layerSections'),
                    swatch: sectionPalette[0],
                    on: withSections,
                    onToggle: setWithSections,
                  },
                ]}
              />
            </div>
            {selected ? (
              <SelectionCard
                id="routes-selection"
                label={t('connectPage.routes.selected')}
                open={{ screen: 'route', id: selected }}
                onClose={() => select(null)}
              >
                <Preview kind="route" id={selected} />
              </SelectionCard>
            ) : null}
          </div>
        }
      />
    </section>
  );
}
