// One section: its line and passes on the map beside the primary chart with its three views,
// the laps table below with its bulk edits, then the ledger of what changed and the sections it
// could merge with in tabs. The address holds the sport, range, direction, chart view and tab. The
// engine computes every figure; this places it and sends the athlete's edits.

import type { TFunction } from 'i18next';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { changeCopy } from '@/features/routes/lib/sectionChangeCopy';

import { Chart } from '../charts/Chart';
import { Histogram } from '../charts/Histogram';
import { ACHIEVEMENT_COLOUR, compareLineColour, directionColour } from '../charts/colours';
import {
  attemptTime,
  distanceUnit,
  distanceValue,
  km,
  speedOf,
  dayText,
  dayTextOf,
  metricUnits,
  signedDuration,
  climb,
} from '../format';
import { pointsOf as trackPoints } from '../preview';
import { compareHref, compareSet, MAX_COMPARED, readIds, writeSelection } from '../compare';
import { compareAction } from '../compareAction';
import { SectionMap } from '../map/SectionMap';
import { refusalText } from '../notices';
import { go, queryValue, withQuery, type Route } from '../router';
import { binText, CHART_HEIGHT, viewOf, viewsOf, type View } from '../views';
import { nextOrder, orderRows, readTableOrder, sortProp, writeTableOrder } from '../tableOrder';
import { deltaLinesOf, directionOf, overTimeOf } from '../detailChart';
import { historyRowsOf, trendBandOf } from '../routesDetail';
import {
  binsOf,
  candidatesByOverlap,
  deltasOf,
  recordStepsOf,
  pointsOf,
  sectionPageAsks,
  SECTION_PERIOD,
  statsOf,
  trendTimeOf,
  type Candidate,
  type Direction,
  type Performance,
} from '../sectionDetail';
import { periodChanges, readPeriod } from '../period';
import {
  excludeActivities,
  excludeLaps,
  includeActivities,
  includeLaps,
  lapActions,
  lapRows,
  LAP_COLUMNS,
  LAP_DEFAULT,
  lapFirstDescending,
  lapValue,
  undoOf,
  type LapColumn,
  type LapRow,
  type LapWrite,
} from '../sectionLaps';
import {
  liftWrites,
  mergeWithUndo,
  previewMerge,
  resetReferenceWrite,
  setReferenceWrite,
  undoOfEdit,
} from '../sectionBounds';
import { callOf } from '../routesEdits';
import { useSelectionExport } from '../useSelectionExport';
import { usePageName } from '../shell/pageName';
import { Reading } from '../shell/StatePanes';
import { useTableLabels } from '../tableLabels';
import {
  Alert,
  Badge,
  Button,
  ChartControls,
  Card,
  ConfirmDialog,
  DataTable,
  DetailHeader,
  DetailPage,
  EmptyState,
  ManagePanel,
  NameField,
  SegmentedControl,
  Skeleton,
  Tabs,
  useToast,
  type BulkAction,
  type Column,
  type ButtonVariant,
  type ManageRow,
  ExportMenu,
  type MenuItem,
} from '../ui';
import { PeriodPicker } from '../ui/PeriodPicker';
import { useBatch, type Batch, type Write } from '../useBatch';
import { useQueries, useRead } from '../useRead';
import type { QueryClient } from '../query';
import type { Methods } from '../schema';
import { useBoundsEditing } from './SectionBoundsEditor';
import { EffortOverlay, useOverlayKeys } from './EffortOverlay';
import { lapKey, seriesOf, type ChosenLap, type OverlaySeries } from '../effortOverlay';
import type { MapOverlay } from '../map/overlayLayers';
import { courseMenu } from './CourseExports';
import { useSingleExport } from '../useSingleExport';
import { MergeDialog } from './MergeDialog';
import { StatusBadges } from './SectionParts';
import { DetailPanels } from './DetailPanels';
import { statusOf } from '../sectionsList';

type Detail = Methods['section.detail']['result'];
type Section = NonNullable<Detail['section']>;

const NO_NAME = 'connectPage.routes.unnamedSection';

/** The read the overlay view draws from; a phone that does not list it has three views. */
const SERIES_READ = 'section.series';

/** A lap row as the overlay names it: its activity, where it starts, and its date and name. */
const chosenOf = (row: LapRow): ChosenLap => ({
  activityId: row.activityId,
  startIndex: row.startIndex,
  name: `${dayText(row.date)} ${row.activityName}`,
});

/** The activities of the chosen laps, each once, in the order the laps were chosen. */
const activitiesOf = (laps: readonly ChosenLap[]): string[] => {
  const found: string[] = [];
  for (const lap of laps) if (!found.includes(lap.activityId)) found.push(lap.activityId);
  return found;
};

export function SectionDetailPage({ route }: { route: Route }) {
  if (!route.id) return null;
  return <SectionDetail route={route} id={route.id} />;
}

function SectionDetail({ route, id }: { route: Route; id: string }) {
  const { t } = useTranslation();
  const phone = useQueries();
  const sportParam = queryValue(route, 'sport');
  const period = readPeriod((key) => queryValue(route, key)) ?? SECTION_PERIOD;
  const asks = sectionPageAsks(id, period, sportParam, new Date());
  const detail = useRead('section.detail', asks.detail);
  const section = detail.data?.section ?? null;
  usePageName(section?.name);
  const batch = useBatch(phone, t('connectPage.routes.editFailed'));
  const editing = useBoundsEditing({
    id,
    section,
    hasOriginalBounds: detail.data?.hasOriginalBounds ?? false,
    phone,
    batch,
  });

  const performance = useRead('section.performance', asks.performance);
  const [hoveredActivity, setHoveredActivity] = useState<string | null>(null);
  const [litCandidate, setLitCandidate] = useState<string | null>(null);
  // Versions belong to the section they were chosen on, so another section starts with none.
  const [chosen, setChosen] = useState<{
    id: string;
    versions: readonly number[];
  }>({
    id,
    versions: [],
  });
  const shownVersions = chosen.id === id ? chosen.versions : [];
  const toggleVersion = (version: number) =>
    setChosen({
      id,
      versions: shownVersions.includes(version)
        ? shownVersions.filter((n) => n !== version)
        : [...shownVersions, version],
    });

  const candidates = useMemo(
    () => candidatesByOverlap(detail.data?.mergeCandidates ?? []),
    [detail.data?.mergeCandidates]
  );
  const lines = useMemo(
    () =>
      candidates.map((candidate) => ({
        id: candidate.sectionId,
        points: trackPoints(candidate.encodedPolyline),
      })),
    [candidates]
  );
  const change = (changes: Record<string, string | null>) => go(withQuery(route, changes));
  const asked = queryValue(route, 'dir');
  const chooseDirection = (next: Direction) => change({ dir: next === 'forward' ? null : next });
  const overlayListed = phone.lists(SERIES_READ);
  const views = viewsOf(overlayListed);
  const view = viewOf(route, views);
  const series = seriesOf(queryValue(route, 'series'));
  // The laps selected in the table: the overlay draws them, and their activities are drawn on the
  // map in their own colours.
  const [selected, setSelected] = useState<{
    id: string;
    laps: readonly ChosenLap[];
  }>({
    id,
    laps: [],
  });
  const chosenLaps = useMemo(() => (selected.id === id ? selected.laps : []), [selected, id]);
  const compared = useMemo(() => activitiesOf(chosenLaps), [chosenLaps]);
  const [mapOverlay, setMapOverlay] = useState<MapOverlay | null>(null);
  // The chosen laps the overlay's series is missing from, which the table marks with a dash.
  const [missingLaps, setMissingLaps] = useState<readonly string[]>([]);
  const openOverlay = (next: OverlaySeries | null) =>
    change({
      view: 'overlay',
      ...(next === null ? {} : { series: next === 'speed' ? null : next }),
    });
  useOverlayKeys(overlayListed && !editing.active, openOverlay);
  const [managing, setManaging] = useState(false);
  const onlyCompared = compared.length === 1 ? (compared[0] ?? null) : null;
  const referenceActivity = useMemo(() => {
    const record = performance.data?.lapRecords.find((entry) => entry.activityId === onlyCompared);
    return record ? { id: record.activityId, name: record.activityName } : null;
  }, [performance.data?.lapRecords, onlyCompared]);

  if (detail.data && !detail.data.section) {
    return (
      <section id="section-page">
        <Retired detail={detail.data} id={id} batch={batch} marked={eventOf(route)} />
      </section>
    );
  }
  const data = detail.data;
  const sports = performance.data?.sportCounts ?? [];
  const chosenSport = sportParam ?? performance.data?.sportType ?? sports[0]?.sportType ?? null;
  const viewNames: Record<View, string> = {
    time: t('connectPage.sections.overTime'),
    spread: t('connectPage.sections.spread'),
    delta: t('connectPage.sections.aheadBehind'),
    overlay: t('connectPage.overlay.view'),
  };
  return (
    <DetailPage
      id="section-page"
      mapLabel={t('connectPage.activity.map')}
      header={
        <Reading read={detail} subject="connectPage.read.subject.section">
          {(loaded) =>
            loaded.section ? (
              <>
                <Header
                  id={id}
                  section={loaded.section}
                  queries={phone}
                  batch={batch}
                  onEditBounds={editing.active ? null : editing.begin}
                  sport={chosenSport}
                  onManage={() => setManaging(true)}
                  onMerge={() => change({ tab: 'merge' })}
                />
                {managing ? (
                  <SectionManage
                    id={id}
                    section={loaded.section}
                    phone={phone}
                    batch={batch}
                    referenceActivity={referenceActivity}
                    onClose={() => setManaging(false)}
                  />
                ) : null}
                {batch.refusal ? <Alert tone="error">{batch.refusal}</Alert> : null}
              </>
            ) : null
          }
        </Reading>
      }
      map={
        <SectionMap
          queries={phone}
          id={id}
          hoveredActivity={hoveredActivity}
          selected={compared}
          candidates={lines}
          versions={shownVersions}
          litCandidate={litCandidate}
          onHoverActivity={setHoveredActivity}
          onHoverCandidate={setLitCandidate}
          onPickCandidate={(candidateId) => change({ tab: 'merge', candidate: candidateId })}
          editor={editing.map}
          overlay={view === 'overlay' ? mapOverlay : null}
        />
      }
      chart={
        editing.active ? (
          editing.panel
        ) : (
          <>
            <ChartControls>
              <SegmentedControl
                id="section-views"
                label={t('connectPage.sections.views')}
                value={view}
                options={views.map((key) => ({
                  value: key,
                  label: viewNames[key],
                }))}
                onChange={(next) => change({ view: next === 'time' ? null : next })}
              />
              {sports.length > 1 ? (
                <SegmentedControl
                  label={t('connectPage.sections.sport')}
                  value={chosenSport ?? ''}
                  options={sports.map((entry) => ({
                    value: entry.sportType,
                    label: `${t(`activityTypes.${entry.sportType}` as never, { defaultValue: entry.sportType })} (${entry.count})`,
                  }))}
                  onChange={(sport) => change({ sport })}
                />
              ) : null}
              <PeriodPicker
                value={period}
                onChange={(next) => change(periodChanges(next, SECTION_PERIOD))}
              />
            </ChartControls>
            {view === 'overlay' ? (
              <EffortOverlay
                method={SERIES_READ}
                id={id}
                sportType={chosenSport}
                chosen={chosenLaps}
                series={series}
                onSeries={(next) => openOverlay(next)}
                onMap={setMapOverlay}
                onMissing={(laps) => setMissingLaps(laps.map(lapKey))}
                switchId="section-series"
                xTitle={t('connectPage.sections.alongSection', {
                  unit: distanceUnit(),
                })}
              />
            ) : (
              <Reading read={performance} subject="connectPage.read.subject.section">
                {(loaded) => {
                  const props = {
                    performance: loaded,
                    asked,
                    choose: chooseDirection,
                  };
                  if (view === 'spread') return <Spread {...props} />;
                  if (view === 'delta') {
                    return (
                      <AheadBehind
                        {...props}
                        selected={compared}
                        onChangeReference={() => setManaging(true)}
                      />
                    );
                  }
                  return <OverTime {...props} onAt={setHoveredActivity} />;
                }}
              </Reading>
            )}
          </>
        )
      }
    >
      {section ? (
        <>
          <Reading read={performance} subject="connectPage.read.subject.section">
            {(loaded) => (
              <>
                <Stats performance={loaded} />
                <DetailPanels
                  performance={loaded}
                  direction={directionOf(loaded, asked)[0]}
                  onYear={(next) => change(periodChanges(next, SECTION_PERIOD))}
                />
              </>
            )}
          </Reading>
          <Tabs
            nowrap
            // An activity's change link carries the event, so it opens on the ledger that holds it.
            fallback={eventOf(route) === null ? undefined : 'history'}
            label={t('connectPage.sections.tabs')}
            items={[
              {
                id: 'laps',
                label: t('connectPage.sections.laps'),
                // The read's loading and failure are told once, above the tabs.
                panel: performance.data ? (
                  <Laps
                    id={id}
                    performance={performance.data}
                    excluded={data?.excludedActivityIds ?? []}
                    batch={batch}
                    phone={phone}
                    onHover={setHoveredActivity}
                    route={route}
                    onSelect={(laps) => setSelected({ id, laps: laps.map(chosenOf) })}
                    onOverlay={overlayListed ? () => openOverlay(null) : null}
                    missingLaps={missingLaps}
                  />
                ) : null,
              },
              {
                id: 'history',
                label: t('connectPage.sections.history'),
                panel: (
                  <History
                    id={id}
                    shown={shownVersions}
                    onToggle={toggleVersion}
                    marked={eventOf(route)}
                  />
                ),
              },
              {
                id: 'merge',
                label: t('connectPage.sections.mergeCandidates', {
                  count: candidates.length,
                }),
                panel: (
                  <MergeCandidates
                    id={id}
                    kept={section}
                    candidates={candidates}
                    selected={queryValue(route, 'candidate')}
                    lit={litCandidate}
                    phone={phone}
                    onLit={setLitCandidate}
                    onSelect={(candidate) => change({ candidate })}
                  />
                ),
              },
            ]}
          />
        </>
      ) : null}
    </DetailPage>
  );
}

/** A section's type in words. */
function typeName(t: TFunction, type: string): string {
  if (type === 'auto') return t('connectPage.sections.typeAuto');
  if (type === 'custom') return t('connectPage.sections.typeCustom');
  return t('connectPage.sections.typeOther');
}

function Header({
  id,
  section,
  queries,
  batch,
  sport,
  onEditBounds,
  onManage,
  onMerge,
}: {
  id: string;
  section: Section;
  queries: QueryClient;
  batch: Batch;
  /** The sport the section's course exports are written under. */
  sport: string | null;
  /** Opens the bounds editor; null while it is open. */
  onEditBounds: (() => void) | null;
  onManage: () => void;
  /** Shows the sections this one could merge with. */
  onMerge: () => void;
}) {
  const { t } = useTranslation();
  const name = section.name ?? '';
  const { run: exportRun } = useSingleExport();
  const exports = courseMenu(t, queries, 'section', id, sport, exportRun);
  const items: MenuItem[] = [
    {
      id: 'manage',
      label: t('connectPage.activity.manage'),
      onSelect: onManage,
    },
    { id: 'merge', label: t('connectPage.sections.merge'), onSelect: onMerge },
  ];
  return (
    <DetailHeader
      id="section-header"
      glyph={<StatusBadges status={statusOf(section)} />}
      meta={[
        typeName(t, section.sectionType),
        km(section.distanceMeters),
        section.avgGradePercent === null ? null : `${section.avgGradePercent.toFixed(1)} %`,
        section.elevationGainM === null ? null : climb(section.elevationGainM),
        t('sections.traversalsCount', { count: section.visitCount }),
      ]
        .filter(Boolean)
        .join(' · ')}
      note={exports.needsUpdate ? t('connectPage.routes.exportNeedsUpdate') : undefined}
      actionsLabel={t('connectPage.sections.actions')}
      exportItems={exports.items}
      exports={<ExportMenu label={t('connectPage.exportMenu.label')} items={exports.items} />}
      primary={[
        section.isUserDefined ? null : (
          <Button
            size="sm"
            variant="primary"
            disabledReason={batch.blocked ? t(batch.blocked) : undefined}
            onClick={() =>
              void batch.run(
                [{ method: 'section.accept', params: { id } }],
                t('connectPage.sections.accepted', {
                  name: name || t(NO_NAME),
                }),
                [{ method: 'section.unaccept', params: { ids: [id] } }],
                t('connectPage.sections.undo')
              )
            }
          >
            {t('connectPage.routes.actionAccept')}
          </Button>
        ),
        <Button
          key="edit-bounds"
          size="sm"
          // While the editor is open the button is held, and the editor says why.
          disabled={onEditBounds === null}
          disabledReason={
            section.disabled ? t('connectPage.sections.editBoundsDisabled') : undefined
          }
          onClick={onEditBounds ?? undefined}
        >
          {t('connectPage.sections.editBounds')}
        </Button>,
      ]}
      menu={{
        label: t('connectPage.sections.actions'),
        trigger: t('connectPage.activity.more'),
        groups: { manage: items },
      }}
    />
  );
}

type EditWrite = ReturnType<typeof resetReferenceWrite>;
type Confirming = 'unflag';

/**
 * Every setting of one section: its name, whether it is lift ground and whether it counts, which
 * ride is the reference, and deleting a section the athlete made. A change that cannot be taken
 * back, or that moves every figure, asks first.
 */
function SectionManage({
  id,
  section,
  phone,
  batch,
  referenceActivity,
  onClose,
}: {
  id: string;
  section: Section;
  phone: QueryClient;
  batch: Batch;
  /** The one ride selected in the laps table, which the reference can be set to. */
  referenceActivity: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const name = section.name ?? '';
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const run = (writes: Write[], message: string, undo: Write[]): Promise<boolean> =>
    batch.run(writes, message, undo, t('connectPage.sections.undo'));
  const lift = (on: boolean) => {
    const { writes, undo } = liftWrites(id, on);
    return run(writes, t('connectPage.sections.liftChanged'), undo);
  };
  const setCounted = (on: boolean) =>
    run(
      [{ method: on ? 'section.enable' : 'section.disable', params: { id } }],
      t(on ? 'connectPage.sections.restoredShort' : 'connectPage.sections.hidden'),
      [{ method: on ? 'section.disable' : 'section.enable', params: { id } }]
    );
  const edit = (write: EditWrite, message: string) =>
    undoOfEdit(phone, id).then((undo) =>
      batch.run([write], message, undo, t('connectPage.sections.undo'))
    );
  const retire = async () => {
    const done = await run(
      [callOf({ kind: 'deleteSection', id })],
      t('connectPage.sections.retiredToast', { name: name || t(NO_NAME) }),
      [{ method: 'section.restore', params: { id } }]
    );
    if (done) go({ screen: 'sections', id: null, query: [] });
  };
  const deletable = section.isUserDefined && !section.disabled;
  const writeReason = batch.blocked ? t(batch.blocked) : undefined;
  const dialogs: Record<
    Confirming,
    {
      title: string;
      body: string;
      confirm: string;
      variant?: ButtonVariant;
      run: () => void;
    }
  > = {
    unflag: {
      title: t('connectPage.sections.unflagLift'),
      body: t('connectPage.sections.unflagLiftBody'),
      confirm: t('connectPage.sections.unflag'),
      run: () => void lift(false),
    },
  };
  const dialog = confirming ? dialogs[confirming] : null;
  const rows: ManageRow[] = [
    {
      id: 'lift',
      label: t('connectPage.sections.liftGround'),
      on: section.isLift,
      disabled: batch.blocked !== null,
      onChange: (on) => (on ? void lift(true) : setConfirming('unflag')),
    },
  ];
  if (!deletable) {
    rows.push({
      id: 'counted',
      label: t('connectPage.sections.counted'),
      on: !section.disabled,
      disabled: batch.blocked !== null,
      onChange: (on) => void setCounted(on),
    });
  }
  return (
    <>
      <ManagePanel
        id="section-manage"
        title={t('connectPage.activity.manage')}
        closeLabel={t('common.close')}
        fields={
          <NameField
            key={name}
            label={t('connectPage.routes.name')}
            saveLabel={t('connectPage.routes.actionRename')}
            value={name}
            disabledReason={writeReason}
            placeholder={t(NO_NAME)}
            onSave={(next) =>
              void run(
                [{ method: 'section.rename', params: { id, name: next } }],
                t('connectPage.sections.renamed', { name: next }),
                [{ method: 'section.rename', params: { id, name } }]
              )
            }
          />
        }
        groups={[{ id: 'settings', title: t('connectPage.sections.settings'), rows }]}
        actions={
          <>
            <Button
              size="sm"
              disabled={referenceActivity === null}
              disabledReason={writeReason}
              onClick={() =>
                referenceActivity &&
                void edit(
                  setReferenceWrite(id, referenceActivity.id),
                  t('connectPage.sections.referenceSet', { name: referenceActivity.name })
                )
              }
            >
              {t('connectPage.sections.useAsReference')}
            </Button>
            <Button
              size="sm"
              disabledReason={writeReason}
              onClick={() =>
                void edit(resetReferenceWrite(id), t('connectPage.sections.referenceReset'))
              }
            >
              {t('connectPage.sections.resetReference')}
            </Button>
            {deletable ? (
              <Button size="sm" disabledReason={writeReason} onClick={() => void retire()}>
                {t('connectPage.sections.retire')}
              </Button>
            ) : null}
          </>
        }
        onClose={onClose}
      />
      <ConfirmDialog
        open={dialog !== null}
        title={dialog?.title ?? ''}
        description={dialog?.body ?? ''}
        confirmLabel={dialog?.confirm ?? ''}
        cancelLabel={t('connectPage.sections.cancel')}
        {...(dialog?.variant ? { variant: dialog.variant } : {})}
        onConfirm={() => dialog?.run()}
        onClose={() => setConfirming(null)}
      />
    </>
  );
}

/** What the engine has of each direction in the range: laps, best, average and the latest. */
function Stats({ performance }: { performance: Performance }) {
  const { t } = useTranslation();
  const rows = statsOf(performance);
  if (rows.length === 0) return null;
  return (
    <table className="section-stats">
      <caption className="visually-hidden">{t('connectPage.sections.stats')}</caption>
      <thead>
        <tr>
          <th scope="col">{t('connectPage.sections.direction')}</th>
          <th scope="col">{t('connectPage.sections.laps')}</th>
          <th scope="col">{t('connectPage.sections.best')}</th>
          <th scope="col">{t('connectPage.sections.average')}</th>
          <th scope="col">{t('connectPage.sections.latest')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.direction}>
            <th scope="row">{t(`connectPage.sections.${row.direction}`)}</th>
            <td data-numeric>{row.count}</td>
            <td data-numeric>
              {row.best === null ? null : attemptTime(row.best)}
              {row.record ? (
                <Badge tone="record">{t('connectPage.sections.statusRecord')}</Badge>
              ) : null}
            </td>
            <td data-numeric>{row.avgTime === null ? null : attemptTime(row.avgTime)}</td>
            <td>{row.last === null ? null : dayText(row.last)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const DIRECTION_COLOURS: Record<Direction, string> = {
  forward: directionColour('forward'),
  reverse: directionColour('reverse'),
};

export function DirectionControl({
  direction,
  directions,
  onChange,
}: {
  direction: Direction;
  directions: Direction[];
  onChange: (next: Direction) => void;
}) {
  const { t } = useTranslation();
  if (directions.length < 2) return null;
  return (
    <SegmentedControl
      label={t('connectPage.sections.direction')}
      value={direction}
      options={directions.map((entry) => ({
        value: entry,
        label: t(`connectPage.sections.${entry}`),
      }))}
      onChange={onChange}
    />
  );
}

function OverTime({
  performance,
  asked,
  choose,
  onAt,
}: {
  performance: Performance;
  asked: string | null;
  choose: (next: Direction) => void;
  /** Told the activity under the chart's crosshair, or null when it leaves. */
  onAt: (activityId: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const [direction, directions] = directionOf(performance, asked);
  const [picked, setPicked] = useState<number | null>(null);
  const points = pointsOf(performance, direction);
  const steps = overTimeOf([], recordStepsOf(performance, direction)).steps;
  const named = picked === null ? null : points[picked];
  return (
    <div className="section-view">
      <DirectionControl direction={direction} directions={directions} onChange={choose} />
      <Chart
        kind="scatter"
        label={t('connectPage.routes.performanceChart')}
        empty={t('connectPage.routes.noAttempts')}
        none={t('connectPage.sections.noValue')}
        categories={points.map((point) => dayText(point.date))}
        x={{
          values: points.map((point) => point.date * 1000),
          kind: 'time',
          locale: i18n.language,
        }}
        series={[
          {
            name: t(`connectPage.sections.${direction}`),
            colour: DIRECTION_COLOURS[direction],
            values: points.map((point) => point.seconds),
          },
        ]}
        format={attemptTime}
        unit={{ kind: 'duration' }}
        xTitle={t('connectPage.strength.colDate')}
        yTitle={t('connectPage.routes.axisTime')}
        curveBand={{ points: trendBandOf(trendTimeOf(performance, direction)) }}
        steps={{
          name: t('connectPage.routes.records'),
          colour: ACHIEVEMENT_COLOUR,
          points: steps,
        }}
        picked={picked}
        onPick={setPicked}
        onAt={(at) => onAt(at === null ? null : (points[at]?.activityId ?? null))}
        height={CHART_HEIGHT}
      />
      {named ? (
        <p className="meta" role="status">
          <a href={`#/activity/${encodeURIComponent(named.activityId)}`}>{named.name}</a>
          {` · ${dayText(named.date)} · ${attemptTime(named.seconds)}`}
        </p>
      ) : null}
    </div>
  );
}

function Spread({
  performance,
  asked,
  choose,
}: {
  performance: Performance;
  asked: string | null;
  choose: (next: Direction) => void;
}) {
  const { t } = useTranslation();
  const [direction, directions] = directionOf(performance, asked);
  const bins = binsOf(performance, direction);
  return (
    <div className="section-view">
      <DirectionControl direction={direction} directions={directions} onChange={choose} />
      {bins.length === 0 ? (
        <EmptyState title={t('connectPage.routes.noAttempts')} />
      ) : (
        <Histogram
          binned={bins}
          label={t('connectPage.sections.spreadChart')}
          empty={t('connectPage.routes.noAttempts')}
          format={attemptTime}
          count={(n) => String(Math.round(n))}
          binText={binText}
          xTitle={t('connectPage.facts.time')}
          yTitle={t('connectPage.sections.laps')}
          colour={DIRECTION_COLOURS[direction]}
          height={CHART_HEIGHT}
        />
      )}
    </div>
  );
}

function AheadBehind({
  performance,
  asked,
  choose,
  selected,
  onChangeReference,
}: {
  performance: Performance;
  asked: string | null;
  choose: (next: Direction) => void;
  /** The activities selected in the laps table, in selection order. */
  selected: readonly string[];
  /** Opens the reference action in Manage. */
  onChangeReference: () => void;
}) {
  const { t } = useTranslation();
  const [direction, directions] = directionOf(performance, asked);
  const found = deltasOf(performance, direction);
  const series = deltaLinesOf(found?.direction ?? null, selected, found?.gridStepM ?? 0);
  const known = performance.chartData.points.find(
    (point) => point.activityId === series.referenceId
  );
  const nameOf = (activityId: string) => {
    const point = performance.chartData.points.find((entry) => entry.activityId === activityId);
    return point ? `${dayText(point.activityDate)} ${point.activityName}` : activityId;
  };
  return (
    <div className="section-view">
      <DirectionControl direction={direction} directions={directions} onChange={choose} />
      {performance.curvesPending ? (
        <Skeleton lines={1} label={t('connectPage.sections.curvesPending')} />
      ) : null}
      {series.metres.length === 0 ? (
        <EmptyState title={t('connectPage.sections.noCurves')} />
      ) : (
        <>
          <p className="reference" data-testid="delta-reference">
            {series.referenceId !== null ? (
              <a href={`#/activity/${encodeURIComponent(series.referenceId)}`}>
                {known
                  ? t('connectPage.routes.referenceIs', {
                      date: dayText(known.activityDate),
                      time: attemptTime(known.sectionTime),
                    })
                  : t('connectPage.sections.behindReference')}
              </a>
            ) : (
              t('connectPage.routes.referenceNone')
            )}{' '}
            <Button size="sm" variant="ghost" onClick={onChangeReference}>
              {t('connectPage.sections.referenceConfirm')}
            </Button>
          </p>
          <Chart
            kind="line"
            label={t('connectPage.sections.deltaChart')}
            empty={t('connectPage.sections.noCurves')}
            none={t('connectPage.sections.noValue')}
            categories={series.metres.map((metres) => `${distanceValue(metres)} ${distanceUnit()}`)}
            x={{
              values: series.metres,
              kind: 'number',
              format: (metres) => `${distanceValue(metres)} ${distanceUnit()}`,
            }}
            series={[
              ...series.lines.map((line) => ({
                id: line.id,
                name: nameOf(line.id),
                colour: compareLineColour(line.colour),
                values: line.values,
              })),
              ...(series.typical
                ? [
                    {
                      name: t('connectPage.routes.typicalAttempt'),
                      colour: 'var(--colour-chart-reference)',
                      values: series.typical,
                    },
                  ]
                : []),
            ]}
            format={signedDuration}
            unit={{ kind: 'duration', signed: true }}
            xTitle={t('connectPage.sections.alongSection', {
              unit: distanceUnit(),
            })}
            yTitle={t('connectPage.sections.behindReference')}
            height={CHART_HEIGHT}
          />
        </>
      )}
    </div>
  );
}

/** The laps with these ids, in the order they were chosen. */
function rowsOf(rows: readonly LapRow[], ids: readonly string[]): LapRow[] {
  return ids.flatMap((id) => rows.filter((row) => row.id === id));
}

/** The activities of the laps with these ids, each once, in the order the laps were chosen. */
function rowActivities(rows: readonly LapRow[], ids: readonly string[]): string[] {
  return activitiesOf(rowsOf(rows, ids).map(chosenOf));
}

function Laps({
  id,
  performance,
  excluded,
  batch,
  phone,
  onHover,
  route,
  onSelect,
  onOverlay,
  missingLaps,
}: {
  id: string;
  performance: Performance;
  excluded: readonly string[];
  batch: Batch;
  phone: QueryClient;
  onHover: (activityId: string | null) => void;
  /** Its `ids` query value holds the selected laps, so a reload or a shared link keeps them. */
  route: Route;
  /** Told the selected laps, in selection order, for the overlay and the map to draw. */
  onSelect: (laps: readonly LapRow[]) => void;
  /** Opens the overlay view of the selected laps; null where the phone has no such read. */
  onOverlay: (() => void) | null;
  /** The laps, by key, the overlay's chosen series is missing from. */
  missingLaps: readonly string[];
}) {
  const { t } = useTranslation();
  const labels = useTableLabels('traversals');
  // The laps chosen in the table, which the address holds up to MAX_COMPARED of; until the table
  // changes them they are the address's.
  const [held, setHeld] = useState<{
    id: string;
    keys: readonly string[];
  } | null>(null);
  const chosen = held?.id === id ? held.keys : readIds(queryValue(route, 'ids'));
  const order = readTableOrder(route, 'section-laps', LAP_COLUMNS, LAP_DEFAULT);
  const built = useMemo(() => lapRows(performance.lapRecords), [performance.lapRecords]);
  const rows = useMemo(
    () => orderRows(built, order, lapValue),
    // `order` is read afresh from the address each render; its two fields are what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [built, order.column, order.descending]
  );
  useEffect(() => {
    if (chosen.length > 0) onSelect(rowsOf(rows, chosen));
    // Told once, when the page opens with laps already in its address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const together =
    chosen.length >= 2 && chosen.length <= MAX_COMPARED
      ? compareSet(rowActivities(rows, chosen))
      : [];
  const excludedActivities = new Set(excluded);
  const send = (writes: LapWrite[], message: string) =>
    batch.run(
      writes as Write[],
      message,
      // Only the writes the phone accepted are taken back, from the laps as they stood before.
      (answers) => undoOf(writes.slice(0, answers.length), built) as Write[],
      t('connectPage.sections.undo')
    );
  const exports = useSelectionExport<LapRow>('activity', (row) => ({
    id: row.activityId,
    label: row.activityName,
  }));
  const writeReason = batch.blocked ? t(batch.blocked) : undefined;
  const bulk: BulkAction<LapRow>[] = [
    compareAction<LapRow>(t, {
      label: t('connectPage.overlay.compareActivities'),
      max: MAX_COMPARED,
      href: (picked) => {
        const found = new Map<string, number>();
        for (const row of picked)
          if (!found.has(row.activityId)) found.set(row.activityId, row.time);
        return compareHref([...found.keys()], [...found.values()]);
      },
    }),
    ...(onOverlay
      ? [
          {
            key: 'overlay',
            label: t('connectPage.overlay.show'),
            max: MAX_COMPARED,
            run: () => onOverlay(),
          },
        ]
      : []),
    {
      key: 'setReference',
      disabledReason: writeReason,
      label: t('connectPage.sections.useAsReference'),
      when: (chosen) => chosen.length === 1,
      run: ([lap]) => {
        if (!lap) return;
        void undoOfEdit(phone, id).then((undo) =>
          batch.run(
            [setReferenceWrite(id, lap.activityId)],
            t('connectPage.sections.referenceSet', { name: lap.activityName }),
            undo,
            t('connectPage.sections.undo')
          )
        );
      },
    },
    {
      key: 'resetReference',
      disabledReason: writeReason,
      label: t('connectPage.sections.resetReference'),
      when: (chosen) => chosen.length === 1,
      run: () =>
        void undoOfEdit(phone, id).then((undo) =>
          batch.run(
            [resetReferenceWrite(id)],
            t('connectPage.sections.referenceReset'),
            undo,
            t('connectPage.sections.undo')
          )
        ),
    },
    {
      key: 'exclude',
      disabledReason: writeReason,
      label: t('connectPage.sections.excludeLaps'),
      when: (chosen) => lapActions(chosen).exclude,
      run: (chosen) => {
        const writes = excludeLaps(id, chosen);
        void send(writes, t('connectPage.sections.lapsExcluded', { count: writes.length }));
      },
    },
    {
      key: 'include',
      disabledReason: writeReason,
      label: t('connectPage.sections.includeLaps'),
      when: (chosen) => lapActions(chosen).include,
      run: (chosen) => {
        const writes = includeLaps(id, chosen);
        void send(writes, t('connectPage.sections.lapsIncluded', { count: writes.length }));
      },
    },
    {
      key: 'excludeActivities',
      disabledReason: writeReason,
      label: t('connectPage.sections.excludeActivities'),
      secondary: true,
      run: (chosen) => {
        const writes = excludeActivities(id, chosen);
        void send(
          writes,
          t('connectPage.sections.activitiesExcluded', {
            count: writes.length,
          })
        );
      },
    },
    {
      key: 'includeActivities',
      disabledReason: writeReason,
      label: t('connectPage.sections.includeActivities'),
      secondary: true,
      run: (chosen) => {
        const writes = includeActivities(id, chosen);
        void send(
          writes,
          t('connectPage.sections.activitiesIncluded', {
            count: writes.length,
          })
        );
      },
    },
    ...exports,
  ];
  const columns: Column<LapRow>[] = [
    {
      key: 'date',
      header: t('connectPage.strength.colDate'),
      sortable: true,
      cell: (row) => dayText(row.date),
    },
    {
      key: 'name',
      header: t('connectPage.routes.sortName'),
      clip: true,
      cell: (row) => row.activityName,
    },
    {
      key: 'direction',
      header: t('connectPage.sections.direction'),
      cell: (row) =>
        t(`connectPage.sections.${row.direction === 'reverse' ? 'reverse' : 'forward'}`),
    },
    {
      key: 'time',
      header: t('connectPage.facts.time'),
      numeric: true,
      sortable: true,
      cell: (row) => attemptTime(row.time),
    },
    {
      key: 'speed',
      header: t('connectPage.routes.speed'),
      numeric: true,
      sortable: true,
      cell: (row) =>
        speedOf(
          performance.sportType,
          row.pace,
          row.paceText?.metricText,
          row.paceText?.imperialText
        ),
    },
    {
      key: 'power',
      header: t('connectPage.sections.power'),
      numeric: true,
      defaultHidden: true,
      cell: (row) => (row.avgPower === null ? null : `${Math.round(row.avgPower)} W`),
    },
    {
      key: 'hr',
      header: t('connectPage.columns.hr'),
      numeric: true,
      defaultHidden: true,
      cell: (row) => (row.avgHr === null ? null : `${Math.round(row.avgHr)}`),
    },
    {
      key: 'match',
      header: t('connectPage.sections.match'),
      numeric: true,
      defaultHidden: true,
      cell: (row) => (row.match === null ? null : `${Math.round(row.match)} %`),
    },
    {
      key: 'status',
      header: t('connectPage.sections.status'),
      cell: (row) => (
        <span className="section-badges">
          {row.excluded || excludedActivities.has(row.activityId) ? (
            <Badge tone="warning">{t('connectPage.routes.excluded')}</Badge>
          ) : null}
          {row.isRecord ? (
            <Badge tone="record">{t('connectPage.sections.statusRecord')}</Badge>
          ) : null}
          {row.outsideBand ? <Badge>{t('connectPage.sections.outsideBand')}</Badge> : null}
        </span>
      ),
    },
  ];
  if (rows.length === 0) return <EmptyState title={t('connectPage.routes.noAttempts')} />;
  return (
    <>
      <DataTable
        label={t('connectPage.sections.laps')}
        tableId="section-laps"
        data-testid="section-laps"
        labels={labels}
        columns={columns}
        rows={rows}
        sort={sortProp(order)}
        onSort={(key) =>
          go(
            writeTableOrder(
              route,
              'section-laps',
              nextOrder(order, key as LapColumn, lapFirstDescending(key)),
              LAP_DEFAULT
            )
          )
        }
        rowKey={(row) => row.id}
        rowProps={(row) => ({ 'data-excluded': row.excluded || undefined })}
        href={(row) => `#/activity/${encodeURIComponent(row.activityId)}`}
        marker={{
          header: null,
          label: t('connectPage.table.colour'),
          cell: (row) => {
            if (missingLaps.includes(lapKey(row))) return '–';
            const colour = together.find((entry) => entry.id === row.activityId)?.colour;
            return colour ? <span className={`swatch ${colour}`} /> : null;
          },
        }}
        selectable
        selectedKeys={chosen}
        onSelectionChange={(picked) => {
          const keys = picked.map((row) => row.id);
          setHeld({ id, keys });
          onSelect(rowsOf(rows, keys));
          go(
            withQuery(route, {
              ids: writeSelection(keys.slice(0, MAX_COMPARED)),
            })
          );
        }}
        bulkActions={bulk}
        rowActions={() => []}
        rowName={(row) => row.activityName}
        onRowHover={(row) => onHover(row?.activityId ?? null)}
      />
    </>
  );
}

/** The ledger row the address names with `event`, when it names a whole number. */
function eventOf(route: Route): number | null {
  const value = queryValue(route, 'event');
  return value !== null && /^\d+$/.test(value) ? Number(value) : null;
}

function History({
  id,
  shown,
  onToggle,
  marked = null,
}: {
  id: string;
  shown: readonly number[];
  /** Without it the versions are listed with no map to show them on, as for a section that has left. */
  onToggle: ((version: number) => void) | null;
  /** The row the address names, drawn marked. */
  marked?: number | null;
}) {
  const { t } = useTranslation();
  const read = useRead(
    'section.history',
    sectionPageAsks(id, SECTION_PERIOD, null, new Date()).history
  );
  return (
    <Reading read={read} subject="connectPage.read.subject.section">
      {(data) => {
        const rows = historyRowsOf(data);
        return (
          <div className="section-view">
            <h3 className="panel-title">{t('connectPage.sections.ledger')}</h3>
            {rows.length === 0 ? (
              <EmptyState title={t('connectPage.sections.noHistory')} />
            ) : (
              <ol className="history">
                {rows.map((row) => (
                  <li
                    key={row.id}
                    data-pinned={row.pinned}
                    aria-current={row.id === marked ? 'true' : undefined}
                    ref={
                      row.id === marked
                        ? (node) => node?.scrollIntoView?.({ block: 'nearest' })
                        : undefined
                    }
                  >
                    <time dateTime={row.at}>{dayTextOf(row.at)}</time>{' '}
                    <HistoryHeadline event={data.history.find((event) => event.id === row.id)} />
                    {row.activities.length ? ' · ' : ''}
                    {row.activities.map((activity, at) => (
                      <Fragment key={activity.id}>
                        {at ? ', ' : ''}
                        <a href={`#/activity/${encodeURIComponent(activity.id)}`}>
                          {activity.name}
                        </a>
                      </Fragment>
                    ))}
                  </li>
                ))}
              </ol>
            )}
            <h3 className="panel-title">{t('connectPage.sections.geometryVersions')}</h3>
            <ul className="history">
              {data.geometryVersions.map((version) => (
                <li key={version.version} data-pinned={version.pinned}>
                  {t('connectPage.routes.version', { n: version.version })} ·{' '}
                  {dayTextOf(version.createdAt)}
                  {version.pinned ? ` · ${t('connectPage.routes.pinned')}` : ''}{' '}
                  {onToggle ? (
                    <Button size="sm" onClick={() => onToggle(version.version)}>
                      {shown.includes(version.version)
                        ? t('connectPage.sections.hideFromMap')
                        : t('connectPage.sections.showOnMap')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      }}
    </Reading>
  );
}

function HistoryHeadline({
  event,
}: {
  event: Methods['section.history']['result']['history'][number] | undefined;
}) {
  const { t } = useTranslation();
  if (!event) return null;
  const details = event.details;
  const copy = changeCopy(
    t as never,
    {
      kind: event.kind,
      summary: details?.summary,
      siblingCount: details?.siblings.length ?? 0,
      version: details?.version ?? event.geometryVersion ?? undefined,
      anchoredInPlace: details?.moved === false,
      rideCount: details?.around.length ?? 0,
    } as never,
    metricUnits()
  );
  const lines = [copy.reason, ...copy.records].filter((line): line is string => line != null);
  return (
    <>
      {copy.headline ?? t('connectPage.sections.changed')}
      {lines.map((line) => (
        <span key={line} className="history-reason">
          {' · '}
          {line}
        </span>
      ))}
    </>
  );
}

function MergeCandidates({
  id,
  kept,
  candidates,
  selected,
  lit,
  phone,
  onLit,
  onSelect,
}: {
  id: string;
  /** The section the merge keeps. */
  kept: Section;
  candidates: Candidate[];
  selected: string | null;
  lit: string | null;
  phone: QueryClient;
  onLit: (id: string | null) => void;
  onSelect: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const toast = useToast();
  const [pending, setPending] = useState<{
    candidate: Candidate;
    dropped: Methods['section.mergePreview']['result']['dropped'];
    laps: number;
  } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    onLit(selected);
  }, [selected, onLit]);
  if (candidates.length === 0) return <EmptyState title={t('connectPage.sections.noCandidates')} />;
  const columns: Column<Candidate>[] = [
    {
      key: 'name',
      header: t('connectPage.routes.sortName'),
      clip: true,
      cell: (row) => row.name ?? t(NO_NAME),
    },
    {
      key: 'overlap',
      header: t('connectPage.sections.overlap'),
      numeric: true,
      cell: (row) => `${Math.round(row.overlapPct)} %`,
    },
    {
      key: 'distance',
      header: t('connectPage.routes.sortDistance'),
      numeric: true,
      cell: (row) => km(row.distanceMeters),
    },
    {
      key: 'passes',
      header: t('connectPage.routes.traversals'),
      numeric: true,
      cell: (row) => String(row.visitCount),
    },
    {
      key: 'merge',
      header: null,
      label: t('connectPage.sections.merge'),
      cell: (row) => (
        <Button
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            void previewMerge(phone, id, row.sectionId).then(
              (preview) =>
                setPending({
                  candidate: row,
                  dropped: preview.dropped,
                  laps: preview.lapsRemeasured,
                }),
              (error: unknown) =>
                setRefusal(
                  error instanceof Error
                    ? refusalText(error, t)
                    : t('connectPage.routes.editFailed')
                )
            );
          }}
        >
          {t('connectPage.sections.merge')}
        </Button>
      ),
    },
  ];
  return (
    <div className="section-view">
      {refusal ? <Alert tone="error">{refusal}</Alert> : null}
      <DataTable
        label={t('connectPage.sections.mergeCandidatesLabel')}
        tableId="section-candidates"
        labels={labels}
        columns={columns}
        rows={candidates}
        rowKey={(row) => row.sectionId}
        selectedKey={selected ?? lit}
        onRowClick={(row) => onSelect(row.sectionId)}
        onRowHover={(row) => onLit(row?.sectionId ?? selected)}
        href={(row) => `#/section/${encodeURIComponent(row.sectionId)}`}
      />
      <MergeDialog
        kept={kept}
        pending={pending}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const candidate = pending?.candidate;
          setPending(null);
          if (!candidate) return;
          void mergeWithUndo(phone, id, candidate.sectionId).then(
            ({ outcome, undo }) => {
              toast(
                t('connectPage.sections.mergeDone', {
                  name: candidate.name ?? t(NO_NAME),
                }),
                {
                  label: t('connectPage.sections.undo'),
                  run: () => {
                    void undo().catch((error: unknown) =>
                      toast(
                        error instanceof Error
                          ? refusalText(error, t)
                          : t('connectPage.routes.editFailed')
                      )
                    );
                  },
                }
              );
              go({ screen: 'section', id: outcome.sectionId, query: [] });
            },
            (error: unknown) =>
              setRefusal(
                error instanceof Error ? refusalText(error, t) : t('connectPage.routes.editFailed')
              )
          );
        }}
      />
    </div>
  );
}

/** A section no longer in the list: when and how it left, and the way back when the engine keeps one. */
function Retired({
  detail,
  id,
  batch,
  marked,
}: {
  detail: Detail;
  id: string;
  batch: Batch;
  marked: number | null;
}) {
  const { t } = useTranslation();
  const retirement = detail.retirement;
  if (!retirement) return <EmptyState title={t('connectPage.routes.sectionFailed')} />;
  return (
    <>
      <Card>
        <h2 className="panel-title">{t('connectPage.sections.retiredHeading')}</h2>
        <p>
          {t('connectPage.sections.retiredBody', {
            date: dayTextOf(retirement.at),
          })}
          {retirement.into ? (
            <>
              {' '}
              <a href={`#/section/${encodeURIComponent(retirement.into)}`}>
                {retirement.intoName ?? t(NO_NAME)}
              </a>
            </>
          ) : null}
        </p>
        <Button
          disabledReason={batch.blocked ? t(batch.blocked) : undefined}
          onClick={() =>
            void batch.run(
              [{ method: 'section.restore', params: { id } }],
              t('connectPage.sections.restoredShort'),
              [],
              ''
            )
          }
        >
          {t('connectPage.sections.restore')}
        </Button>
      </Card>
      <Card>
        <History id={id} shown={[]} onToggle={null} marked={marked} />
      </Card>
    </>
  );
}
