// The sections page: the engine's list as a table beside the map of every
// section, a panel for the selected one, and the retired sections and the names
// given to ground as views of their own. The address holds the sort, search,
// filters, selection and view; the engine orders, filters and counts, and this
// draws its answer.

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { registerShortcuts } from '../shortcuts';
import { useTranslation } from 'react-i18next';
import { routePalette } from '@/theme/colors';

import { attemptTime, dayText, dayTextOf, km } from '../format';
import { TraceMap } from '../map/TraceMap';
import { CompareAdd } from '../CompareAdd';
import { feedPageAsk } from '../feedReads';
import { refusalText } from '../notices';
import { compareAction } from '../compareAction';
import { MAX_SECTIONS, sectionCompareHref } from '../sectionCompare';
import { MapLayersPanel, useMapStyle } from '../map/MapControls';
import { RoutesMap } from '../map/RoutesMap';
import { go, type Route } from '../router';
import {
  OPENING,
  listRows,
  namesRows,
  newSectionRoute,
  queryOf,
  recentRecordWindow,
  retiredRows,
  routeOf,
  viewOf,
  type ListRow,
  type NameRow,
  type RetiredRow,
  type SectionsView,
  type SectionsViewKind,
} from '../sectionsList';
import { CHIPS, COLUMNLESS_SORTS, opening, sortedBy, toggled, type Chip } from '../routesList';
import { Reading } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import { filterCount } from '../ui/filterText';
import { useFilterDraft, useLastAnswered } from '../useFilterDraft';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ListFilter,
  Menu,
  PageHeader,
  SegmentedControl,
  SplitPane,
  useToast,
  type Column,
} from '../ui';
import { LIST_PANE_PROPS } from '../ui/listPane';
import { useRoving } from '../ui/roving';
import { useBatch } from '../useBatch';
import { useQueries, useRead } from '../useRead';
import { useEdit } from '../useEdit';
import { useSelectionExport } from '../useSelectionExport';
import { useWholeScreen } from '../useWholeScreen';
import { Preview } from '../ObjectPreview';
import { mergeWithUndo, previewMerge } from '../sectionBounds';
import { mergeAvailability, retireUndoWrites, retireWrites, toggleChosen } from '../sectionsBulk';
import type { QueryClient } from '../query';
import { MergeDialog, type MergePending } from './MergeDialog';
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
  // A phone that does not list the names method has no Names view: an address asking for one shows the list.
  const namesListed = phone.lists('sections.names');
  const mode: SectionsViewKind = view.view === 'names' && !namesListed ? 'sections' : view.view;
  const change = (next: Partial<SectionsView>) => go(routeOf({ ...view, ...next }));
  const read = useWholeScreen('sections', mode === 'sections' ? (at) => queryOf(view, at) : null);
  // A new filter's rows are on their way: the table, and the field in its toolbar, stay mounted
  // with the answer already held, so typing is not interrupted.
  const list = { ...read, data: useLastAnswered(read.data) };
  // The names table reads the section each name is on from the whole list, unfiltered.
  const named = useWholeScreen('sections', mode === 'names' ? (at) => queryOf(OPENING, at) : null);
  const retired = useRead('sections.retired', mode === 'retired' ? ({} as never) : null);
  const names = useRead('sections.names', mode === 'names' ? ({} as never) : null);
  const [hovered, setHovered] = useState<string | null>(null);
  // The name whose footprint the map draws: the hovered row's, else the clicked row's.
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const style = useMapStyle();
  const [withRoutes, setWithRoutes] = useState(false);
  const batch = useBatch(phone, t('connectPage.routes.editFailed'));
  const filters = useRef<HTMLDivElement>(null);
  useRoving(filters);
  const toReview = list.data?.unacceptedAutoCount ?? 0;
  const [draft, setDraft] = useFilterDraft(view.search, (search) =>
    change({ search, selected: null })
  );
  const sortBy = (sort: string) => {
    const next = sortedBy(view, sort);
    change({ sort: next.sort, descending: next.descending, selected: null });
  };

  const reviewNotice =
    toReview > 0 ? (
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
    ) : null;

  const header = (
    <PageHeader
      start={
        <div
          ref={filters}
          className="filter-bar"
          data-roving
          role="search"
          aria-label={t('connectPage.filter.sections')}
        >
          <SegmentedControl
            hideLabel
            label={t('connectPage.sections.view')}
            value={mode}
            options={[
              { value: 'sections', label: t('connectPage.routes.sections') },
              { value: 'retired', label: t('connectPage.sections.retired') },
              ...(namesListed
                ? [{ value: 'names' as const, label: t('connectPage.sections.names') }]
                : []),
            ]}
            onChange={(value) => change({ view: value, selected: null })}
          />
          {mode !== 'sections' ? null : (
            <>
              <ListFilter
                id="search"
                label={t('connectPage.filter.sections')}
                landmark={false}
                clearLabel={t('connectPage.filter.clear')}
                value={draft}
                onChange={setDraft}
              />
              <ShowMenu view={view} onChange={change} />
              <Menu
                label={t('connectPage.routes.sort')}
                trigger={t('connectPage.routes.sort')}
                items={COLUMNLESS_SORTS.sections.map((sort) => ({
                  id: sort,
                  label: t(SORT_KEYS[sort as keyof typeof SORT_KEYS]),
                  onSelect: () => sortBy(sort),
                }))}
              />
            </>
          )}
        </div>
      }
      primary={
        mode !== 'sections' ? undefined : batch.blocked ? (
          <Button size="sm" variant="primary" disabledReason={t(batch.blocked)}>
            {t('connectPage.sections.newSection')}
          </Button>
        ) : (
          <NewSectionPicker />
        )
      }
    />
  );

  const listPane = (
    <div id="sections-list" className="pane">
      <Card label={t('connectPage.routes.sections')} className="list-card">
        {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
        {mode === 'retired' ? (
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
        ) : mode === 'names' ? (
          <Reading read={names} subject="connectPage.read.subject.section">
            {(data) => (
              <NamesTable
                rows={namesRows(data, named.data ?? null)}
                onHover={(row) => {
                  setHovered(row?.section?.id ?? null);
                  setHoveredName(row?.footprint ?? null);
                }}
                onOpen={(row) => {
                  setPickedName(row.footprint);
                  if (row.section) change({ selected: row.section.id });
                }}
                phone={phone}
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
                onSort={sortBy}
                onHover={setHovered}
                lit={hovered}
                chosen={chosen}
                onChoose={setChosen}
                phone={phone}
                notice={reviewNotice}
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
        onToggle={(id) => setChosen((held) => toggleChosen(held, id))}
        withOther={withRoutes}
        onOpenOther={(id) => go({ screen: 'routes', id: null, query: [['selected', id]] })}
        onPickPass={() => undefined}
        footprint={mode === 'names' ? (hoveredName ?? pickedName) : null}
      />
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
    <section id="sections-page" data-view={mode}>
      {header}
      {mode === 'retired' ? (
        listPane
      ) : (
        <SplitPane
          label={t('connectPage.routes.sections')}
          storageKey="connect.sections.listWidth"
          {...LIST_PANE_PROPS}
          fill
          stackBelow={1100}
          first={listPane}
          second={
            <div className="map-and-preview">
              {mapPane}
              {view.selected ? (
                <SelectionCard
                  id="sections-selection"
                  label={t('connectPage.sections.selected')}
                  open={{ screen: 'section', id: view.selected }}
                  onClose={() => change({ selected: null })}
                >
                  {(() => {
                    const row = listRows((mode === 'names' ? named : list).data ?? null).find(
                      (held) => held.id === view.selected
                    );
                    return row ? (
                      <p className="badge-row">
                        <StatusBadges status={row.status} />
                      </p>
                    ) : null;
                  })()}
                  <Preview kind="section" id={view.selected} />
                </SelectionCard>
              ) : null}
            </div>
          }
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
      <Badge>{t('connectPage.sections.reviewNotice', { count })}</Badge>
      {showing ? null : (
        <Button size="sm" variant="ghost" onClick={onShow}>
          {t('connectPage.sections.showThem')}
        </Button>
      )}
      <Button size="sm" variant="ghost" disabledReason={blockedReason} onClick={onAcceptAll}>
        {t('connectPage.sections.acceptAll')}
      </Button>
    </div>
  );
}

/**
 * New section: a menu of the recent activities with a track, from which a new section is cut on
 * the activity page.
 */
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
      menu={{ trigger: t('connectPage.sections.newSection'), primary: true }}
      onAdd={(id) => go(newSectionRoute(id))}
    />
  );
}

/** What the list holds besides the sections in use: the removed, the chips and the recent records. */
function ShowMenu({
  view,
  onChange,
}: {
  view: SectionsView;
  onChange: (next: Partial<SectionsView>) => void;
}) {
  const { t } = useTranslation();
  return (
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
  );
}

const MERGE_HINTS = {
  needTwo: 'connectPage.sections.mergeNeedsTwo',
  tooMany: 'connectPage.sections.mergeTooMany',
} as const;

type Pair = { kept: ListRow; merged: ListRow };

/**
 * Merging two chosen sections: the preview the engine gives, the choice of which one stays
 * (the first chosen by default), its refusal, and the write with the undo the section page uses.
 */
function useMergePair(phone: QueryClient, onDone: () => void) {
  const { t } = useTranslation();
  const toast = useToast();
  const [pair, setPair] = useState<Pair | null>(null);
  const [pending, setPending] = useState<MergePending | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const failed = (error: unknown) =>
    error instanceof Error ? refusalText(error, t) : t('connectPage.routes.editFailed');
  const ask = (next: Pair) => {
    setPair(next);
    setRefusal(null);
    const candidate = { sectionId: next.merged.id, name: next.merged.name };
    void previewMerge(phone, next.kept.id, next.merged.id).then(
      (preview) =>
        setPending({ candidate, dropped: preview.dropped, laps: preview.lapsRemeasured }),
      (error: unknown) => {
        setPending({ candidate, dropped: [], laps: 0 });
        setRefusal(failed(error));
      }
    );
  };
  const close = () => {
    setPair(null);
    setPending(null);
    setRefusal(null);
  };
  return {
    pending,
    refusal,
    kept: {
      name: pair?.kept.name ?? null,
      distanceMeters: pair?.kept.distance ?? 0,
      visitCount: pair?.kept.passes ?? 0,
    },
    open(rows: readonly ListRow[]) {
      const [first, second] = rows;
      if (rows.length === 2 && first && second) ask({ kept: first, merged: second });
    },
    swap() {
      if (pair) ask({ kept: pair.merged, merged: pair.kept });
    },
    close,
    confirm() {
      if (!pair) return;
      const { kept, merged } = pair;
      void mergeWithUndo(phone, kept.id, merged.id).then(
        ({ undo }) => {
          close();
          onDone();
          toast(
            t('connectPage.sections.mergeDoneInto', {
              merged: merged.name ?? t(NO_NAME),
              kept: kept.name ?? t(NO_NAME),
            }),
            {
              label: t('connectPage.sections.undo'),
              run: () => {
                void undo().catch((error: unknown) => toast(failed(error)));
              },
            }
          );
        },
        (error: unknown) => setRefusal(failed(error))
      );
    },
  };
}

const OPENING_STATE = { ...opening('sections') };

/** The sections the engine listed, in its order: a click selects, the name opens the page. */
function SectionTable({
  view,
  rows,
  total,
  held,
  onChange,
  onSort,
  onHover,
  lit,
  chosen,
  onChoose,
  phone,
  notice,
}: {
  view: SectionsView;
  rows: ListRow[];
  total: number;
  /** The sections the catalogue holds before the text and the chips narrow them. */
  held: number;
  onChange: (next: Partial<SectionsView>) => void;
  onSort: (sort: string) => void;
  onHover: (id: string | null) => void;
  /** The row whose line the pointer is on in the map. */
  lit: string | null;
  /** The ids of the chosen rows: the table's own choice, and the map's ctrl-clicks. */
  chosen: readonly string[];
  onChoose: (ids: string[]) => void;
  phone: QueryClient;
  /** The review notice, drawn in the table bar above the rows it acts on. */
  notice: ReactNode;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const editor = useEdit();
  const batch = useBatch(phone, t('connectPage.routes.editFailed'));
  const merge = useMergePair(phone, () => onChoose([]));
  const mergeState = mergeAvailability(chosen.length);
  const blockedReason = editor.blocked ? t(editor.blocked) : undefined;
  const exports = useSelectionExport<ListRow>('section', (row) => ({
    id: row.id,
    label: row.name ?? t(NO_NAME),
  }));
  // The list pane opens on the name, the distance and the traversals, which fit its width beside
  // a name column of its own minimum; the rest are under Columns.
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
      defaultHidden: true,
      cell: (row) => (row.best === null ? null : attemptTime(row.best)),
    },
    {
      key: 'last',
      header: t('connectPage.sections.lastTraversal'),
      numeric: true,
      sortable: true,
      defaultHidden: true,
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
      defaultHidden: true,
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
        header={{ count: t('connectPage.filter.count', filterCount(total, held)) }}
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
        toolbar={notice}
        rowKey={(row) => row.id}
        rowAction="preview"
        onActiveChange={(row) => onChange({ selected: row.id })}
        href={(row) => `#/section/${encodeURIComponent(row.id)}`}
        sort={{ key: view.sort, direction: view.descending ? 'desc' : 'asc' }}
        onSort={onSort}
        selectedKey={view.selected}
        selectable
        selectedKeys={chosen}
        onSelectionChange={(picked) => onChoose(picked.map((row) => row.id))}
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
          {
            key: 'merge',
            disabledReason:
              blockedReason ?? (mergeState.reason ? t(MERGE_HINTS[mergeState.reason]) : undefined),
            label: t('connectPage.sections.merge'),
            run: (picked) => merge.open(picked),
          },
          {
            key: 'retire',
            disabledReason: blockedReason,
            label: t('connectPage.sections.retireSelected'),
            run: async (picked) => {
              const ids = picked.map((row) => row.id);
              const done = await batch.run(
                retireWrites(ids),
                t('connectPage.sections.retiredMany', { count: ids.length }),
                retireUndoWrites(ids),
                t('connectPage.sections.undo'),
                undefined,
                (accepted) =>
                  t('connectPage.sections.retireLeft', {
                    count: ids.length - accepted,
                    names: picked
                      .slice(accepted)
                      .map((row) => row.name ?? t(NO_NAME))
                      .join(', '),
                  })
              );
              if (done) onChoose([]);
            },
          },
          ...exports,
        ]}
        onRowHover={(row) => onHover(row?.id ?? null)}
        litKey={lit}
      />
      <MergeDialog
        kept={merge.kept}
        pending={merge.pending}
        refusal={merge.refusal}
        onCancel={merge.close}
        onConfirm={merge.confirm}
        swap={{ onSwap: merge.swap }}
      />
      {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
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

/** The names given to ground: each with the section showing it now, and Remove, asked for first. */
function NamesTable({
  rows,
  onHover,
  onOpen,
  phone,
}: {
  rows: NameRow[];
  onHover: (row: NameRow | null) => void;
  onOpen: (row: NameRow) => void;
  phone: QueryClient;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const batch = useBatch(phone, t('connectPage.routes.editFailed'));
  const [asking, setAsking] = useState<NameRow | null>(null);
  if (rows.length === 0) return <EmptyState title={t('connectPage.sections.noNames')} />;
  const columns: Column<NameRow>[] = [
    {
      key: 'name',
      header: t('connectPage.routes.sortName'),
      clip: true,
      cell: (row) => row.name,
    },
    {
      key: 'footprint',
      header: t('connectPage.sections.footprint'),
      cell: (row) => <FootprintThumb track={row.footprint} />,
    },
    { key: 'sport', header: t('connectPage.sections.sport'), cell: (row) => row.sport ?? '' },
    {
      key: 'given',
      header: t('connectPage.sections.nameGiven'),
      cell: (row) => dayTextOf(row.date),
    },
    {
      key: 'showing',
      header: t('connectPage.sections.nameShowing'),
      clip: true,
      cell: (row) =>
        row.section === null ? (
          t('connectPage.sections.nameDormant')
        ) : (
          <a href={`#/section/${encodeURIComponent(row.section.id)}`}>
            {row.section.name ?? t(NO_NAME)}
          </a>
        ),
    },
    {
      key: 'remove',
      header: null,
      label: t('connectPage.sections.removeName'),
      cell: (row) => (
        <Button
          size="sm"
          disabledReason={batch.blocked ? t(batch.blocked) : undefined}
          onClick={() => setAsking(row)}
        >
          {t('connectPage.sections.removeName')}
        </Button>
      ),
    },
  ];
  const remove = (row: NameRow) => {
    setAsking(null);
    void batch.run(
      [{ method: 'section.removeName', params: { intentId: row.id } }],
      t('connectPage.sections.nameRemoved', { name: row.name }),
      [],
      ''
    );
  };
  return (
    <>
      <DataTable
        label={t('connectPage.sections.names')}
        tableId="sections-names"
        labels={labels}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onRowHover={onHover}
        onRowClick={onOpen}
      />
      <ConfirmDialog
        open={asking !== null}
        title={t('connectPage.sections.removeNameTitle')}
        description={t('connectPage.sections.removeNameBody', { name: asking?.name ?? '' })}
        confirmLabel={t('connectPage.sections.removeName')}
        cancelLabel={t('connectPage.sections.cancel')}
        onConfirm={() => {
          if (asking) remove(asking);
        }}
        onClose={() => setAsking(null)}
      />
      {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
    </>
  );
}

/** The footprint on the page's base, as a list row draws its line. */
function FootprintThumb({ track }: { track: string }) {
  return <TraceMap track={track} size="row" />;
}
