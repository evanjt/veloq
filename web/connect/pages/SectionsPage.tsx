// The sections page: the engine's list as a table beside the map of every
// section, a panel for the selected one, and the retired sections as a view of
// their own. The address holds the sort, search, filters, selection and view;
// the engine orders, filters and counts, and this draws its answer.

import { useEffect, useState } from 'react';

import { registerShortcuts } from '../shortcuts';
import { useTranslation } from 'react-i18next';
import { routePalette } from '@/theme/colors';

import { attemptTime, dayText, dayTextOf, km } from '../format';
import { CompareAdd } from '../CompareAdd';
import { feedPageAsk } from '../link';
import { compareAction } from '../compareAction';
import { MAX_SECTIONS, sectionCompareHref } from '../sectionCompare';
import { MapLayersPanel, useMapStyle } from '../map/MapControls';
import { RoutesMap } from '../map/RoutesMap';
import { go, type Route } from '../router';
import {
  listRows,
  newSectionRoute,
  queryOf,
  recentRecordWindow,
  retiredRows,
  routeOf,
  viewOf,
  type ListRow,
  type RetiredRow,
  type SectionsView,
} from '../sectionsList';
import { CHIPS, COLUMNLESS_SORTS, opening, sortedBy, toggled, type Chip } from '../routesList';
import { Reading } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import { filterCount } from '../ui/filterText';
import { useFilterDraft, useLastAnswered } from '../useFilterDraft';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  Menu,
  SegmentedControl,
  SplitPane,
  type Column,
} from '../ui';
import { LIST_PANE_PROPS } from '../ui/listPane';
import { useBatch } from '../useBatch';
import { useQueries, useRead } from '../useRead';
import { useEdit } from '../useEdit';
import { useSelectionExport } from '../useSelectionExport';
import { useWholeScreen } from '../useWholeScreen';
import { Preview } from '../ObjectPreview';
import { SelectionCard } from '../SelectionCard';
import { StatusBadges, Trend } from './SectionParts';

const CHIP_KEYS = {
  custom: 'connectPage.routes.chipCustom',
  accepted: 'connectPage.routes.chipAccepted',
  review: 'connectPage.routes.chipReview',
} as const satisfies Record<Chip, string>;

const SORT_KEYS = {
  visits: 'connectPage.routes.sortVisits',
  signature: 'connectPage.routes.sortRelevance',
  distance: 'connectPage.routes.sortDistance',
  name: 'connectPage.routes.sortName',
} as const;

const NO_NAME = 'connectPage.routes.unnamedSection';

export function SectionsPage({ route }: { route: Route }) {
  return <Sections view={viewOf(route)} />;
}

function Sections({ view }: { view: SectionsView }) {
  useEffect(
    () => registerShortcuts([{ keys: ['Esc'], label: 'connectPage.keys.close', group: 'page' }]),
    []
  );
  const { t } = useTranslation();
  const phone = useQueries();
  const change = (next: Partial<SectionsView>) => go(routeOf({ ...view, ...next }));
  const read = useWholeScreen('sections', (at) => queryOf(view, at));
  // A new filter's rows are on their way: the table, and the field in its toolbar, stay mounted
  // with the answer already held, so typing is not interrupted.
  const list = { ...read, data: useLastAnswered(read.data) };
  const retired = useRead('sections.retired', view.retired ? ({} as never) : null);
  const [hovered, setHovered] = useState<string | null>(null);
  const style = useMapStyle();
  const [withRoutes, setWithRoutes] = useState(false);
  const batch = useBatch(phone, t('connectPage.routes.editFailed'));
  const [picking, setPicking] = useState(false);
  const toReview = list.data?.unacceptedAutoCount ?? 0;

  const listPane = (
    <div id="sections-list" className="pane">
      <Card label={t('connectPage.routes.sections')}>
        <CardHeader
          title={t('connectPage.routes.sections')}
          actions={
            view.retired ? null : (
              <Button
                size="sm"
                disabledReason={batch.blocked ? t(batch.blocked) : undefined}
                onClick={() => setPicking(!picking)}
              >
                {t('connectPage.sections.newSection')}
              </Button>
            )
          }
        />
        {picking && !view.retired ? <NewSectionPicker /> : null}
        {toReview > 0 && !view.retired ? (
          <ReviewNotice
            count={toReview}
            blockedReason={batch.blocked ? t(batch.blocked) : undefined}
            showing={view.chips.includes('review')}
            onShow={() =>
              change({
                chips: toggled({ ...OPENING_STATE, chips: view.chips }, 'review').chips,
                selected: null,
              })
            }
            onAcceptAll={() =>
              void batch.run(
                [{ method: 'section.acceptAll', params: {} }],
                t('connectPage.sections.acceptedAll', { count: toReview }),
                ([accepted]) => {
                  const { ids } = accepted as { ids: string[] };
                  return ids.length === 0 ? [] : [{ method: 'section.unaccept', params: { ids } }];
                },
                t('connectPage.sections.undo')
              )
            }
          />
        ) : null}
        <Toolbar view={view} onChange={change} />
        {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
        {view.retired ? (
          <Reading read={retired} subject="connectPage.read.subject.section">
            {(data) => (
              <RetiredTable
                rows={retiredRows(data)}
                blockedReason={batch.blocked ? t(batch.blocked) : undefined}
                onRestore={(row) =>
                  void batch.run(
                    [{ method: 'section.restore', params: { id: row.id } }],
                    t('connectPage.sections.restored', { name: row.name ?? t(NO_NAME) }),
                    [],
                    ''
                  )
                }
              />
            )}
          </Reading>
        ) : (
          <Reading read={list} subject="connectPage.read.subject.routes">
            {(data) => (
              <SectionTable
                view={view}
                rows={listRows(data)}
                total={data.filteredSectionCount}
                held={data.sectionCount}
                onChange={change}
                onHover={setHovered}
                lit={hovered}
              />
            )}
          </Reading>
        )}
      </Card>
    </div>
  );
  const mapPane = (
    <div id="sections-map" className="pane map-host" aria-label={t('connectPage.activity.map')}>
      <RoutesMap
        base={style.base}
        terrain={style.terrain}
        queries={phone}
        target={{ kind: 'sections' }}
        hoveredRow={hovered ?? view.selected}
        onHoverRow={setHovered}
        askedTracks={[]}
        selected={[]}
        focused={view.selected}
        onOpen={(id) => change({ selected: id })}
        withOther={withRoutes}
        onOpenOther={(id) => go({ screen: 'routes', id: null, query: [['selected', id]] })}
        onPickPass={() => undefined}
      />
      {view.selected ? (
        <SelectionCard
          id="sections-selection"
          label={t('connectPage.sections.selected')}
          open={{ screen: 'section', id: view.selected }}
          onClose={() => change({ selected: null })}
        >
          {(() => {
            const row = listRows(list.data ?? null).find((held) => held.id === view.selected);
            return row ? (
              <p className="badge-row">
                <StatusBadges status={row.status} />
              </p>
            ) : null;
          })()}
          <Preview kind="section" id={view.selected} />
        </SelectionCard>
      ) : null}
      <MapLayersPanel
        base={style.base}
        onBase={style.setBase}
        terrain={style.terrain}
        onTerrain={style.setTerrain}
        show={[
          {
            id: 'routes',
            label: t('maps.layerRoutes'),
            swatch: routePalette[0],
            on: withRoutes,
            onToggle: setWithRoutes,
          },
        ]}
      />
    </div>
  );

  return (
    <section id="sections-page" data-view={view.retired ? 'retired' : 'sections'}>
      {view.retired ? (
        listPane
      ) : (
        <SplitPane
          label={t('connectPage.routes.sections')}
          storageKey="connect.sections.listWidth"
          {...LIST_PANE_PROPS}
          fill
          stackBelow={1100}
          first={listPane}
          second={mapPane}
        />
      )}
    </section>
  );
}

/** The sections waiting for review: how many, a way to list them, and the bulk accept. */
function ReviewNotice({
  count,
  showing,
  onShow,
  onAcceptAll,
  blockedReason,
}: {
  count: number;
  blockedReason: string | undefined;
  showing: boolean;
  onShow: () => void;
  onAcceptAll: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="review-notice" role="status" data-kit="review-notice">
      <span>{t('connectPage.sections.reviewNotice', { count })}</span>
      {showing ? null : (
        <Button size="sm" variant="ghost" onClick={onShow}>
          {t('connectPage.sections.showThem')}
        </Button>
      )}
      <Button size="sm" disabledReason={blockedReason} onClick={onAcceptAll}>
        {t('connectPage.sections.acceptAll')}
      </Button>
    </div>
  );
}

/** The recent activities with a track, from which a new section is cut on the activity page. */
function NewSectionPicker() {
  const { t } = useTranslation();
  const [needle, setNeedle] = useState('');
  const matches = useRead('feed.page', feedPageAsk({ families: [], needle: needle.trim() }, 0));
  return (
    <CompareAdd
      label={t('connectPage.sections.pickActivity')}
      needle={needle}
      onNeedle={setNeedle}
      candidates={(matches.data?.cards ?? [])
        .filter((card) => card.hasGps)
        .map((card) => ({ id: card.id, name: card.name }))}
      taken={[]}
      max={1}
      onAdd={(id) => go(newSectionRoute(id))}
    />
  );
}

/** The filters, sort, search and views of the list. */
function Toolbar({
  view,
  onChange,
}: {
  view: SectionsView;
  onChange: (next: Partial<SectionsView>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="filter-bar">
      <SegmentedControl
        hideLabel
        label={t('connectPage.sections.view')}
        value={view.retired ? 'retired' : 'sections'}
        options={[
          { value: 'sections', label: t('connectPage.routes.sections') },
          { value: 'retired', label: t('connectPage.sections.retired') },
        ]}
        onChange={(value) => onChange({ retired: value === 'retired', selected: null })}
      />
      {view.retired ? null : (
        <>
          <Menu
            label={t('connectPage.routes.show')}
            trigger={t('connectPage.routes.show')}
            items={[
              {
                id: 'removed',
                label: t('connectPage.routes.chipRemoved'),
                checked: view.status === 'removed',
                onSelect: () =>
                  onChange({
                    status: view.status === 'removed' ? 'active' : 'removed',
                    selected: null,
                  }),
              },
              ...CHIPS.map((chip) => ({
                id: chip,
                label: t(CHIP_KEYS[chip]),
                checked: view.chips.includes(chip),
                onSelect: () =>
                  onChange({
                    chips: toggled({ ...OPENING_STATE, chips: view.chips }, chip).chips,
                    selected: null,
                  }),
              })),
              {
                id: 'recent',
                label: t('connectPage.insights.recentRecords'),
                checked: view.recent > 0,
                onSelect: () =>
                  onChange({
                    recent: view.recent > 0 ? 0 : recentRecordWindow(),
                    selected: null,
                  }),
              },
            ]}
          />
        </>
      )}
    </div>
  );
}

const OPENING_STATE = { ...opening('sections') };

/** The sections the engine listed, in its order: a click selects, the name opens the page. */
function SectionTable({
  view,
  rows,
  total,
  held,
  onChange,
  onHover,
  lit,
}: {
  view: SectionsView;
  rows: ListRow[];
  total: number;
  /** The sections the catalogue holds before the text and the chips narrow them. */
  held: number;
  onChange: (next: Partial<SectionsView>) => void;
  onHover: (id: string | null) => void;
  /** The row whose line the pointer is on in the map. */
  lit: string | null;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const editor = useEdit();
  const blockedReason = editor.blocked ? t(editor.blocked) : undefined;
  const exports = useSelectionExport<ListRow>('section', (row) => ({
    id: row.id,
    label: row.name ?? t(NO_NAME),
  }));
  const [draft, setDraft] = useFilterDraft(view.search, (search) =>
    onChange({ search, selected: null })
  );
  const sortBy = (sort: string) => {
    const next = sortedBy(view, sort);
    onChange({ sort: next.sort, descending: next.descending, selected: null });
  };
  const columns: Column<ListRow>[] = [
    {
      key: 'name',
      header: t('connectPage.routes.sortName'),
      sortable: true,
      clip: true,
      cell: (row) => row.name ?? t(NO_NAME),
    },
    {
      key: 'distance',
      header: t('connectPage.routes.sortDistance'),
      numeric: true,
      sortable: true,
      cell: (row) => km(row.distance),
    },
    {
      key: 'grade',
      header: t('connectPage.sections.grade'),
      numeric: true,
      defaultHidden: true,
      cell: (row) => (row.grade === null ? null : `${row.grade.toFixed(1)} %`),
    },
    {
      key: 'visits',
      header: t('connectPage.routes.traversals'),
      numeric: true,
      sortable: true,
      cell: (row) => String(row.passes),
    },
    {
      key: 'best',
      header: t('connectPage.sections.best'),
      numeric: true,
      sortable: true,
      cell: (row) => (row.best === null ? null : attemptTime(row.best)),
    },
    {
      key: 'last',
      header: t('connectPage.sections.lastTraversal'),
      numeric: true,
      sortable: true,
      cell: (row) => (row.last === null ? null : dayText(row.last)),
    },
    {
      key: 'trend',
      header: t('connectPage.sections.trend'),
      defaultHidden: true,
      cell: (row) => <Trend value={row.trend} />,
    },
    {
      key: 'status',
      header: t('connectPage.sections.status'),
      cell: (row) => <StatusBadges status={row.status} />,
    },
  ];
  const filtering = view.search.trim() !== '' || view.chips.length > 0 || view.recent > 0;
  return (
    <>
      <DataTable
        label={t('connectPage.routes.sections')}
        tableId="sections"
        labels={labels}
        filter={{
          id: 'search',
          label: t('connectPage.filter.sections'),
          clearLabel: t('connectPage.filter.clear'),
          value: draft,
          onChange: setDraft,
          count: filterCount(total, held),
          countText: (count) => t('connectPage.filter.count', count),
        }}
        columns={columns}
        rows={rows}
        empty={{
          title: t('connectPage.sections.noSections'),
          detail: t('connectPage.sections.noneDetail'),
          ...(filtering
            ? {
                filtered: {
                  title: t('connectPage.table.noMatch'),
                  detail: t('connectPage.table.noMatchDetail'),
                  clearLabel: t('connectPage.filter.clearAll'),
                  onClear: () => onChange({ search: '', chips: [], recent: 0, selected: null }),
                },
              }
            : {}),
        }}
        rowKey={(row) => row.id}
        rowAction="preview"
        onActiveChange={(row) => onChange({ selected: row.id })}
        href={(row) => `#/section/${encodeURIComponent(row.id)}`}
        sort={{ key: view.sort, direction: view.descending ? 'desc' : 'asc' }}
        onSort={sortBy}
        toolbar={
          <Menu
            label={t('connectPage.routes.sort')}
            trigger={t('connectPage.routes.sort')}
            items={COLUMNLESS_SORTS.sections.map((sort) => ({
              id: sort,
              label: t(SORT_KEYS[sort as keyof typeof SORT_KEYS]),
              onSelect: () => sortBy(sort),
            }))}
          />
        }
        selectedKey={view.selected}
        selectable
        rowActions={() => []}
        rowName={(row) => row.name ?? t(NO_NAME)}
        bulkActions={[
          compareAction<ListRow>(t, {
            max: MAX_SECTIONS,
            href: (chosen) => sectionCompareHref(chosen.map((row) => row.id)),
          }),
          {
            key: 'accept',
            disabledReason: blockedReason,
            label: t('connectPage.sections.acceptSelected'),
            run: (chosen) =>
              void editor.run({ kind: 'acceptMany', ids: chosen.map((row) => row.id) }),
          },
          {
            key: 'hide',
            disabledReason: blockedReason,
            label: t('connectPage.sections.hideFromMap'),
            run: (chosen) =>
              void editor.run({
                kind: 'setEnabledMany',
                ids: chosen.map((row) => row.id),
                enabled: false,
              }),
          },
          {
            key: 'show',
            disabledReason: blockedReason,
            label: t('connectPage.sections.showOnMap'),
            run: (chosen) =>
              void editor.run({
                kind: 'setEnabledMany',
                ids: chosen.map((row) => row.id),
                enabled: true,
              }),
          },
          ...exports,
        ]}
        onRowHover={(row) => onHover(row?.id ?? null)}
        litKey={lit}
      />
    </>
  );
}

/** The sections that left the list and the sections that took their ground. */
function RetiredTable({
  rows,
  blockedReason,
  onRestore,
}: {
  rows: RetiredRow[];
  blockedReason: string | undefined;
  onRestore: (row: RetiredRow) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  if (rows.length === 0) return <EmptyState title={t('connectPage.sections.noneRetired')} />;
  const columns: Column<RetiredRow>[] = [
    {
      key: 'name',
      header: t('connectPage.routes.sortName'),
      clip: true,
      cell: (row) => row.name ?? t(NO_NAME),
    },
    {
      key: 'kind',
      header: t('connectPage.sections.how'),
      cell: (row) =>
        t(`sectionHistory.kind_${row.kind}` as never, {
          defaultValue: t('connectPage.sections.typeOther'),
        }),
    },
    { key: 'date', header: t('connectPage.sections.left'), cell: (row) => dayTextOf(row.date) },
    {
      key: 'distance',
      header: t('connectPage.routes.sortDistance'),
      numeric: true,
      cell: (row) => km(row.distance),
    },
    {
      key: 'passes',
      header: t('connectPage.routes.traversals'),
      numeric: true,
      cell: (row) => (row.passes === null ? null : String(row.passes)),
    },
    {
      key: 'took',
      header: t('connectPage.sections.tookGround'),
      cell: (row) =>
        row.tookGround.map((taken, at) => (
          <span key={taken.id}>
            {at > 0 ? ', ' : ''}
            <a href={`#/section/${encodeURIComponent(taken.id)}`}>{taken.name ?? t(NO_NAME)}</a>
            {taken.overlap === null ? '' : ` ${Math.round(taken.overlap * 100)} %`}
          </span>
        )),
    },
    {
      key: 'restore',
      header: null,
      label: t('connectPage.sections.restore'),
      cell: (row) =>
        row.restorable ? (
          <Button size="sm" disabledReason={blockedReason} onClick={() => onRestore(row)}>
            {t('connectPage.sections.restore')}
          </Button>
        ) : null,
    },
  ];
  return (
    <DataTable
      label={t('connectPage.sections.retired')}
      tableId="sections-retired"
      labels={labels}
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
    />
  );
}
