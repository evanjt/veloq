// The activity page at `#/activity/<id>`, on the component and chart kits: a
// hero with the map slot beside the headline stat cards, the series in lanes
// that share one crosshair, then zones, laps and sections as dense tables. The
// page holds what it is given and asks nothing.

import { ActivityLabels } from '../ActivityLabels';
import type { ParseKeys } from 'i18next';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Alert,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  DetailHeader,
  GridCell,
  ExternalLink,
  ManagePanel,
  PageGrid,
  SegmentedControl,
  Select,
  TextField,
  SplitPane,
  StatStrip,
  StatTile,
  Tabs,
  type Column,
  type ManageGroup,
  ExportMenu,
  type MenuItem,
} from '../ui';
import type { FfiActivityRecord, FfiExerciseSession, FfiPoolSwim, Methods } from '../schema';
import { ActivityLanes, withPace, type Position } from '../charts/ActivityLanes';
import { Sparkline, SPARK_HEIGHT } from '../charts/Sparkline';
import type { IndexRange } from '../charts/scale';
import type { ChartData } from '../chart';
import {
  chartDataOf,
  activityPageAsks,
  factsOfDetail,
  portionHolds,
  rowsInRange,
  sourceTextOf,
  statGroups,
  rangeGroups,
  keyFigures,
  type DetailData,
  type StatGroup,
  type StatGroupKey,
  type StatKey,
} from '../activity';
import { activityExportItems } from '../activityExportItems';
import { useSingleExport } from '../useSingleExport';
import { SportGlyph } from '../SportGlyph';
import { sportMark } from '../preview';
import { attemptTime, dayTextOf, unitSystemNow, weight } from '../format';
import { PACKED_STREAMS_FROM } from '../link';
import type { Detail } from '../feedReads';
import type { QueryClient, ReadError } from '../query';
import { ReadNotice } from '../shell/StatePanes';
import { useQueries, useRead, useReads, useRetryFailed } from '../useRead';
import { useEdit } from '../useEdit';
import {
  activityEditForm,
  activityEditOf,
  activityFormDiffers,
  changedFields,
  presentFields,
  refusedField,
  type ActivityEditField,
  type ActivityEditForm,
} from '../activityEdit';
import { useLeaveGuard } from '../useLeaveGuard';
import { SPORT_FAMILY_MEMBERS } from '@/shared/native/sportTaxonomy.generated';
import { CompareAdd } from '../CompareAdd';
import { settledNow, wallSeconds } from '../fitness';
import { exerciseKey, type PickerRow } from '../workoutBuilder';
import { usePageName } from '../shell/pageName';
import type { PageProps } from './types';
import { ActivityMap } from '../map/ActivityMap';
import { newSectionPoint } from '../sectionsList';
import { CreateSectionPanel } from './CreateSection';
import { numberSections, type TrackColour } from '../map/activityLayers';
import { CompareFigures, useCompareLanes, useCompareReads } from '../CompareFigures';
import {
  compareSet,
  lastAttemptIds,
  readCompareView,
  readIds,
  writeIds,
  type Compared,
} from '../compare';
import { registerNeighbours } from '../listHandle';
import { registerShortcuts } from '../shortcuts';
import { go, leavesPage, queryValue, replaceRoute, withQuery, write, type Route } from '../router';
import {
  LAP_COLUMNS,
  lapSpans,
  lapsRange,
  readLapOrder,
  readLaps,
  readRange,
  writeLapOrder,
  writeSelection,
  type LapColumn,
} from '../lapSelection';
import { nextOrder, orderRows, sortProp } from '../tableOrder';
import { attemptsAsk, type RouteAttempts } from '../routesDetail';

/** A row in the right column that opens another page. */
export type LinkedRow = { id: string; name: string; detail?: string };

/** What the right column shows beyond the summary strip; a missing part is left out. */
export type Facts = {
  sections?: (LinkedRow & { portion?: { from: number; to: number } })[];
  routes?: LinkedRow[];
  /** One row per pass over a section, in track order. */
  passes?: {
    key?: string;
    id: string;
    name: string;
    lapTime: string;
    rank: number | null;
    pr: boolean;
    /** The section's lap times in date order. */
    history: number[];
    /** The index in `history` of this pass. */
    current: number;
    /** The athlete left the activity out of this section: the row has no pass. */
    excluded?: boolean;
  }[];
  /** Every route and section the activity matched, and whether it is left out of each. */
  memberships?: { kind: 'route' | 'section'; id: string; name: string; excluded: boolean }[];
  /** Where the activity stands on each route it belongs to. */
  standing?: {
    id: string;
    name: string;
    rides: string;
    best: string;
    average: string;
    gap: string;
    bestActivityId: string | null;
  }[];
  intervals?: {
    name: string;
    time: string;
    distance: string;
    /** Mean power in watts, heart rate in bpm and pace or speed, each absent when the lap has none. */
    power?: string;
    heartRate?: string;
    pace?: string;
    portion?: { from: number; to: number };
    /** What the columns order by: seconds, metres and the mean speed in metres a second. */
    seconds?: number | null;
    metres?: number | null;
    speed?: number | null;
    /** The zone the row is coloured by, from its mean power or heart rate. */
    band?: number;
  }[];
  zones?: { label: string; rows: { name: string; share: number }[] }[];
  notes?: { label: string; value: string }[];
  /** The section changes that name this activity, each opening the section's history at its entry. */
  changes?: {
    key: string;
    sectionId: string;
    eventId: number;
    name: string;
    headline: string | null;
    lines: string[];
    at: string;
  }[];
};

export type { Position };

type ColourBy = 'none' | TrackColour['stream'];

/** The streams the track can be coloured by for this activity, in the order the control lists them. */
function colourChoicesOf(
  data: ChartData | null,
  detail: DetailData | undefined
): {
  value: TrackColour['stream'];
  label: ParseKeys;
  colour: (data: ChartData) => TrackColour | null;
}[] {
  if (!data) return [];
  const has = (key: string) => (data.series[key]?.length ?? 0) > 0;
  const choices: ReturnType<typeof colourChoicesOf> = [];
  if (has('watts') && detail?.powerZones?.length) {
    const zones = detail.powerZones.map((band) => ({
      zone: band.zone,
      upper: band.maxWatts ?? null,
    }));
    choices.push({
      value: 'power',
      label: 'connectPage.chart.power',
      colour: (d) => ({
        stream: 'power',
        values: d.series['watts'] ?? [],
        distance: d.distance,
        zones,
      }),
    });
  }
  if (has('heartrate') && detail?.hrZones?.length) {
    const zones = detail.hrZones.map((band) => ({
      zone: band.zone,
      upper: band.maxBpm,
    }));
    choices.push({
      value: 'heartrate',
      label: 'connectPage.chart.heartRate',
      colour: (d) => ({
        stream: 'heartrate',
        values: d.series['heartrate'] ?? [],
        distance: d.distance,
        zones,
      }),
    });
  }
  if (has('velocity')) {
    choices.push({
      value: 'speed',
      label: 'connectPage.chart.speed',
      colour: (d) => ({
        stream: 'speed',
        values: d.series['velocity'] ?? [],
        distance: d.distance,
      }),
    });
  }
  if (has('grade')) {
    choices.push({
      value: 'grade',
      label: 'connectPage.chart.grade',
      colour: (d) => ({
        stream: 'grade',
        values: d.series['grade'] ?? [],
        distance: d.distance,
      }),
    });
  }
  return choices;
}

/** The activities listed either side of one, none at an end of the feed. */
type FeedNeighbours = Methods['activity.neighbours']['result'];

const activityHref = (id: string | null) =>
  id === null ? null : write({ screen: 'activity', id, query: [] });

/**
 * Wires `j` and `k` to the older and newer activity while the page is mounted, and lists them on
 * the keys sheet.
 */
function useStepKeys(neighbours: FeedNeighbours | undefined) {
  const held = useRef(neighbours);
  useEffect(() => {
    held.current = neighbours;
  });
  useEffect(() => {
    const open = (id: string | null | undefined) => {
      if (!id) return false;
      go({ screen: 'activity', id, query: [] });
      return true;
    };
    const off = registerNeighbours({
      older: () => open(held.current?.older),
      newer: () => open(held.current?.newer),
    });
    const offKeys = registerShortcuts([
      { keys: ['j'], label: 'connectPage.keys.older', group: 'page' },
      { keys: ['k'], label: 'connectPage.keys.newer', group: 'page' },
    ]);
    return () => {
      off();
      offKeys();
    };
  }, []);
}

export function ActivityPage(props: {
  id: string;
  /** The activity as the engine stores it, read for this id whether or not the feed lists it. */
  record: FfiActivityRecord | null | undefined;
  detail: Detail | undefined;
  /** The engine's whole detail for the activity; the header, the figures and the map's presence read it. */
  detailData?: DetailData | undefined;
  data: ChartData | null;
  /** The activities either side of this one in the feed; undefined until the engine has answered. */
  neighbours?: FeedNeighbours | undefined;
  facts?: Facts;
  /** Told the samples a brush on the charts covers, or null when the zoom is reset. */
  onRange?: (range: IndexRange | null) => void;
  /** Told where the crosshair is, or null when it leaves, so the map can mark it. */
  onPosition?: (position: Position | null) => void;
  /** The activity's stored sets; strength sessions only. */
  exercises?: FfiExerciseSession | undefined;
  /** The page's address, which holds the last-attempts comparison as `compare`. */
  route?: Route;
  /** The query layer the map slot reads the phone through; without it the slot stays empty. */
  queries?: QueryClient;
  /** Changes when the library does, so the map names its track by a new url. */
  revision?: number;
  /** How the series read stands, so the charts say why they are empty. */
  series?: { loading: boolean; error: ReadError | null; retry: () => void };
}) {
  const { record, detail, detailData } = props;
  const data = useMemo(
    () => withPace(props.data, record?.sportType),
    [props.data, record?.sportType]
  );
  const { t } = useTranslation();
  usePageName(record?.name);
  useStepKeys(props.neighbours);
  const [position, setPosition] = useState<Position | null>(null);
  // A pointer over the track knows the sample and not its time or distance; the
  // streams do, so the crosshair reads the same from either side.
  const publish = (next: Position | null) => {
    const placed =
      next && data
        ? {
            index: next.index,
            time: data.time[next.index] ?? next.time,
            distance: data.distance[next.index] ?? next.distance,
          }
        : next;
    setPosition(placed);
    props.onPosition?.(placed);
  };
  const facts = props.facts ?? {};
  const [litSection, setLitSection] = useState<string | null>(null);
  const held = props.route ?? EMPTY_ROUTE;
  const [range, setRange] = useState<IndexRange | null>(() => readRange(held));
  const [chosenLaps, setChosenLaps] = useState<string[]>(() => readLaps(held));
  // While a section is being cut the range is its ends, whatever sets it.
  const [creating, setCreating] = useState(
    queryValue(props.route ?? EMPTY_ROUTE, 'create') === '1'
  );
  // The point a map entry asked to open on; read once, so dragging the grips never re-centres it.
  const [focus] = useState(() => (creating ? newSectionPoint(props.route ?? EMPTY_ROUTE) : null));
  const [managing, setManaging] = useState(false);
  // The address holds `edit=1` when a list row asked for the page in its edit state.
  const [editing, setEditing] = useState(queryValue(props.route ?? EMPTY_ROUTE, 'edit') === '1');
  // The activity against its last attempts on its route, opened in place, and why it did not open.
  // The address holds it as `compare`, so a reload or a shared link opens it again.
  const [compared, holdCompared] = useState<string[] | null>(() => {
    const named = readIds(queryValue(props.route ?? EMPTY_ROUTE, 'compare'));
    return named.length >= 2 ? named : null;
  });
  const setCompared = (ids: string[] | null) => {
    holdCompared(ids);
    if (props.route) go(withQuery(props.route, { compare: ids ? writeIds(ids) : null }));
  };
  const [compareNote, setCompareNote] = useState<ParseKeys | null>(null);
  const routeId = routeIdOf(detailData, props.id);
  const { queries } = props;
  const compareLast =
    queries && routeId !== null
      ? async () => {
          try {
            const answer = (await queries.fetch(
              'route.attempts',
              attemptsAsk(routeId, props.id)
            )) as RouteAttempts;
            const ids = lastAttemptIds(answer.performances, props.id);
            setCompared(ids.length >= 2 ? ids : null);
            setCompareNote(ids.length >= 2 ? null : 'connectPage.activity.compareNone');
          } catch {
            setCompared(null);
            setCompareNote('connectPage.activity.compareFailed');
          }
        }
      : null;
  const samples = data?.time.length ?? 0;
  // A brush or a reset on the charts is not an interval any longer.
  // The range, the chosen laps and the order are kept in the address, so a link opens the same view.
  const choose = (laps: string[], next: IndexRange | null) => {
    setChosenLaps(laps);
    setRange(next);
    props.onRange?.(next);
    if (props.route) go(writeSelection(props.route, { laps, range: next }));
  };
  const publishRange = (next: IndexRange | null) => choose([], next);
  const portions = (facts.intervals ?? []).map((lap) => lap.portion);
  const spans = lapSpans(portions, chosenLaps);
  const apart = range === null && spans.length > 1 ? spans : undefined;
  const chooseLaps = (keys: string[]) => choose(keys, lapsRange(portions, keys));
  const [colourBy, setColourBy] = useState<ColourBy>('none');
  const colourChoices = useMemo(() => colourChoicesOf(data, detailData), [data, detailData]);
  const colour = useMemo<TrackColour | null>(() => {
    const choice = colourChoices.find((entry) => entry.value === colourBy);
    return data && choice ? choice.colour(data) : null;
  }, [colourBy, colourChoices, data]);
  const hasTrack = detailData ? detailData.hasGpsTrack : undefined;
  const showMap = Boolean(props.queries) && hasTrack !== false;
  const summary = statGroups({ record, summary: detail, detail: detailData });
  return (
    <section id="activity-page">
      <ActivityHeader
        onManage={() => setManaging(true)}
        onEdit={() => setEditing(true)}
        id={props.id}
        record={record}
        detailData={detailData}
        data={data}
        neighbours={props.neighbours}
        queries={props.queries}
        onCompareLast={compareLast}
        createSectionReason={creating ? undefined : t('connectPage.activity.createNeedsTrack')}
        onCreateSection={
          props.queries && data && samples >= 5 && !creating ? () => setCreating(true) : null
        }
      />
      {/* The labels are the activity's own data, so they sit under the header, which holds only
          where the data came from and the actions. */}
      {props.queries && detailData ? (
        <ActivityLabels activityId={props.id} labels={detailData.labels ?? []} />
      ) : null}
      {editing && props.queries ? (
        <EditActivity
          id={props.id}
          route={props.route ?? EMPTY_ROUTE}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {managing && props.queries ? (
        <ManageActivity id={props.id} onClose={() => setManaging(false)} />
      ) : null}
      {showMap ? null : <KeyFigures groups={summary} />}
      <div id="activity-columns" data-map={showMap ? 'track' : 'none'}>
        <SplitPane
          label={t('connectPage.activity.map')}
          storageKey="activity-split"
          defaultRem={34}
          minRem={20}
          maxRem={60}
          stackBelow={1100}
          collapsed={!showMap}
          spaced
          first={
            <div id="activity-side">
              {showMap && props.queries ? (
                <div id="activity-map">
                  <ActivityMap
                    id={props.id}
                    revision={props.revision ?? 0}
                    queries={props.queries}
                    position={position}
                    onPosition={publish}
                    litSection={litSection}
                    onLitSection={setLitSection}
                    compare={compareSet(compared ?? [])}
                    range={range}
                    {...(apart ? { ranges: apart } : {})}
                    colour={colour}
                    colourControl={
                      colourChoices.length > 0 ? (
                        <SegmentedControl
                          hideLabel
                          id="activity-colour"
                          label={t('connectPage.activity.colourBy')}
                          value={colourBy}
                          options={[
                            {
                              value: 'none',
                              label: t('connectPage.activity.colourNone'),
                            },
                            ...colourChoices.map((entry) => ({
                              value: entry.value,
                              label: t(entry.label),
                            })),
                          ]}
                          onChange={setColourBy}
                        />
                      ) : undefined
                    }
                    focus={focus}
                    create={
                      creating
                        ? {
                            labels: {
                              start: t('connectPage.activity.createStartHandle'),
                              end: t('connectPage.activity.createEndHandle'),
                            },
                            onRange: publishRange,
                          }
                        : null
                    }
                  />
                </div>
              ) : null}
              {creating && props.queries && data ? (
                <CreateSectionPanel
                  id={props.id}
                  sport={record?.sportType ?? ''}
                  distance={data.distance}
                  range={range}
                  queries={props.queries}
                  onRange={publishRange}
                  onClose={() => setCreating(false)}
                />
              ) : null}
            </div>
          }
          second={
            <div id="activity-main">
              {compared ? (
                <ActivityCompare set={compareSet(compared)} onClose={() => setCompared(null)} />
              ) : null}
              {compareNote ? (
                <p id="activity-compare-note" role="status">
                  {t(compareNote)}
                </p>
              ) : null}
              <ActivityLanes
                data={data}
                cadenceUnit={detail?.cadenceUnit}
                sportType={record?.sportType}
                series={props.series}
                position={position}
                onPosition={publish}
                onRange={publishRange}
                focus={chosenLaps.length === 0 ? null : range}
                {...(apart ? { bands: apart } : {})}
              />
              {props.queries && props.record && range ? (
                <RangeFigures id={props.id} range={range} />
              ) : null}
            </div>
          }
        />
      </div>
      {showMap ? <KeyFigures groups={summary} /> : null}
      <ActivityTabs
        activityId={props.id}
        facts={facts}
        summary={summary}
        detailData={detailData}
        exercises={props.exercises}
        range={range}
        chosen={chosenLaps}
        onChoose={chooseLaps}
        route={props.route}
        position={position}
        lit={litSection}
        onLit={setLitSection}
      />
      <Notes notes={facts.notes} />
      <Changes changes={facts.changes} />
    </section>
  );
}

/** The date and time of a stored local start, as `2026-05-02 08:15`. */
const whenOf = (start: string | null | undefined) =>
  start ? start.slice(0, 16).replace('T', ' ') : undefined;

/** The route an activity is on: the first of its route groups that names it, or null. */
function routeIdOf(detailData: DetailData | undefined, id: string): string | null {
  const group = (detailData?.routeGroups ?? []).find((route) => route.activityIds.includes(id));
  return group?.groupId ?? null;
}

/** The activity against its last attempts on its route, drawn in place below the map: the chart and the figures. */
function ActivityCompare(props: { set: readonly Compared[]; onClose: () => void }) {
  const { t } = useTranslation();
  const reads = useCompareReads(props.set.map((entry) => entry.id));
  const [view, setView] = useState(() => readCompareView(null, null));
  const lanes = useCompareLanes(props.set, view);
  return (
    <section id="activity-compare" aria-label={t('connectPage.activity.compareLast')}>
      <Button size="sm" onClick={props.onClose}>
        {t('connectPage.activity.compareClose')}
      </Button>
      {reads.error ? (
        <ReadNotice
          error={reads.error}
          subject={t('connectPage.read.subject.activity')}
          onRetry={reads.retry}
        />
      ) : null}
      <CompareFigures set={props.set} reads={reads} lanes={lanes} view={view} onView={setView} />
    </section>
  );
}

/** The shared detail header: when and what, where the data came from, and what can be done with the activity. */
type HeaderProps = {
  id: string;
  record: FfiActivityRecord | null | undefined;
  detailData: DetailData | undefined;
  data: ChartData | null;
  neighbours: FeedNeighbours | undefined;
  queries: QueryClient | undefined;
  /** Opens the section cutter; null when the ride cannot be cut or it is open. */
  onCreateSection: (() => void) | null;
  /** Why creating a section is not offered, when the page is not already making one. */
  createSectionReason?: string | undefined;
  /** Compares the activity with the last attempts on its route; null when it is on no route. */
  onCompareLast: (() => Promise<void>) | null;
  /** Opens the Manage panel. */
  onManage: () => void;
  /** Opens the edit panel for the name, sport, description and effort. */
  onEdit: () => void;
  /** Why the link takes no write now, or null while it does. */
  editBlocked: ParseKeys | null;
};

function ActivityHeader(props: Omit<HeaderProps, 'editBlocked'>) {
  return props.queries ? (
    <HeaderWithEdit {...props} />
  ) : (
    <HeaderBody {...props} editBlocked={null} />
  );
}

/** The header of a page that can write: it reads whether the link takes a write. */
function HeaderWithEdit(props: Omit<HeaderProps, 'editBlocked'>) {
  const { blocked } = useEdit();
  return <HeaderBody {...props} editBlocked={blocked} />;
}

function HeaderBody(props: HeaderProps) {
  const { record, detailData, queries } = props;
  const { t } = useTranslation();
  const { run } = useSingleExport();
  const mark = sportMark(record?.sportType);
  const source = sourceTextOf(
    detailData?.provenance,
    detailData?.suppliedParts,
    t,
    detailData?.filledSeries
  );
  const intervalsId = detailData?.intervalsId;
  const exportItems = activityExportItems({
    t,
    queries,
    id: props.id,
    facts: detailData,
    run,
  });
  const compare: MenuItem[] = [];
  const items: MenuItem[] = [];
  if (props.onCompareLast) {
    compare.push({
      id: 'compare-last',
      label: t('connectPage.activity.compareLast'),
      onSelect: props.onCompareLast,
    });
  }
  if (queries) {
    items.push({
      id: 'edit',
      label: t('connectPage.activity.edit'),
      onSelect: props.onEdit,
      disabled: props.editBlocked !== null,
      ...(props.editBlocked ? { hint: t(props.editBlocked) } : {}),
    });
    items.push({
      id: 'manage',
      label: t('connectPage.activity.manage'),
      onSelect: props.onManage,
    });
  }
  return (
    <DetailHeader
      id="activity-header"
      metaId="activity-when"
      glyph={<SportGlyph family={mark.family} label={record?.sportType} />}
      meta={[whenOf(record?.startDateLocal), record?.sportType].filter(Boolean).join(' · ')}
      note={
        source || intervalsId ? (
          <>
            {source}
            {source && intervalsId ? ' · ' : null}
            {intervalsId ? (
              <ExternalLink
                href={`https://intervals.icu/activities/${encodeURIComponent(intervalsId)}`}
              >
                {t('connectPage.activity.openOnIntervals')}
              </ExternalLink>
            ) : null}
          </>
        ) : undefined
      }
      notice={
        queries && detailData?.hasGpsTrack === false
          ? { id: 'activity-no-track', text: t('connectPage.activity.noTrack') }
          : undefined
      }
      actionsLabel={t('connectPage.activity.actions')}
      {...(props.neighbours
        ? {
            steps: {
              label: t('connectPage.activity.steps'),
              older: {
                text: t('connectPage.activity.older'),
                href: activityHref(props.neighbours.older),
                hint: t('connectPage.activity.noOlder'),
              },
              newer: {
                text: t('connectPage.activity.newer'),
                href: activityHref(props.neighbours.newer),
                hint: t('connectPage.activity.noNewer'),
              },
            },
          }
        : {})}
      exports={<ExportMenu label={t('connectPage.exportMenu.label')} items={exportItems} />}
      exportItems={exportItems}
      primary={[
        queries && detailData?.hasGpsTrack ? (
          <Button
            size="sm"
            disabled={props.onCreateSection === null && !props.createSectionReason}
            disabledReason={props.onCreateSection === null ? props.createSectionReason : undefined}
            onClick={props.onCreateSection ?? undefined}
          >
            {t('connectPage.activity.createSection')}
          </Button>
        ) : null,
      ]}
      menu={{
        label: t('connectPage.activity.actions'),
        trigger: t('connectPage.activity.more'),
        groups: { open: compare, manage: items },
      }}
    />
  );
}

const GROUP_LABELS = {
  time: 'connectPage.activity.group.time',
  speed: 'connectPage.activity.group.speed',
  heartRate: 'connectPage.activity.group.heartRate',
  power: 'connectPage.activity.group.power',
  cadence: 'connectPage.activity.group.cadence',
  load: 'connectPage.activity.group.load',
  energy: 'connectPage.activity.group.energy',
  conditions: 'connectPage.activity.group.conditions',
  newGround: 'connectPage.activity.group.newGround',
} as const satisfies Record<StatGroupKey, ParseKeys>;

const STAT_LABELS = {
  distance: 'connectPage.facts.distance',
  movingTime: 'connectPage.facts.movingTime',
  elapsedTime: 'connectPage.facts.elapsedTime',
  climbing: 'connectPage.facts.climbing',
  averageSpeed: 'connectPage.facts.averageSpeed',
  topSpeed: 'connectPage.facts.topSpeed',
  averageHr: 'connectPage.facts.averageHr',
  maxHr: 'connectPage.facts.maxHr',
  averagePower: 'connectPage.facts.averagePower',
  maxPower: 'connectPage.facts.maxPower',
  trainingLoad: 'connectPage.facts.trainingLoad',
  fitness: 'connectPage.facts.fitness',
  fatigue: 'connectPage.facts.fatigue',
  form: 'connectPage.facts.form',
  calories: 'connectPage.facts.calories',
  temperature: 'connectPage.facts.temperature',
  wind: 'connectPage.facts.wind',
  newGround: 'connectPage.facts.newGround',
  descent: 'connectPage.facts.descent',
  averageGrade: 'connectPage.facts.averageGrade',
  normalisedPower: 'connectPage.facts.normalisedPower',
  averagePace: 'connectPage.facts.averagePace',
  averageCadence: 'connectPage.facts.averageCadence',
} as const satisfies Record<StatKey, ParseKeys>;

function KeyFigures({ groups }: { groups: StatGroup[] }) {
  const { t } = useTranslation();
  const figures = keyFigures(groups);
  if (figures.length === 0) return null;
  return (
    <StatStrip id="activity-tiles" label={t('connectPage.activity.facts')}>
      {figures.map((figure) => (
        <StatTile key={figure.key} label={t(STAT_LABELS[figure.key])} value={figure.value} />
      ))}
    </StatStrip>
  );
}

function StatGroups({ groups }: { groups: StatGroup[] }) {
  const { t } = useTranslation();
  return (
    <div id="activity-summary" role="group" aria-label={t('connectPage.activity.facts')}>
      {groups.map((group) => (
        <section key={group.key} data-group={group.key} aria-label={t(GROUP_LABELS[group.key])}>
          <h2>{t(GROUP_LABELS[group.key])}</h2>
          <dl>
            {group.rows.map((row) => (
              <div key={row.key}>
                <dt>{t(STAT_LABELS[row.key])}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

type TabId = 'intervals' | 'figures' | 'zones' | 'sections' | 'route' | 'exercises' | 'lengths';

/**
 * The tables under the charts, one tab for each part of the activity that has
 * data: a tab for something the activity does not carry is left out, and with
 * none to offer nothing is drawn. The chosen tab is kept in the address.
 */
function ActivityTabs(props: {
  activityId: string;
  facts: Facts;
  summary: StatGroup[];
  detailData: DetailData | undefined;
  exercises: FfiExerciseSession | undefined;
  range: IndexRange | null;
  chosen: string[];
  onChoose: (keys: string[]) => void;
  route: Route | undefined;
  position: Position | null;
  lit: string | null;
  onLit: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const { facts, detailData } = props;
  const swim = detailData?.poolSwim;
  const lengths = swim && swim.state === 'read' && swim.lengths.length > 0 ? swim : null;
  const sets = props.exercises?.groups ?? [];
  const items: { id: TabId; label: string; panel: ReactNode }[] = [];
  if (facts.intervals?.length) {
    items.push({
      id: 'intervals',
      label: t('connectPage.activity.intervals'),
      panel: (
        <Laps
          laps={facts.intervals}
          chosen={props.chosen}
          onChoose={props.onChoose}
          route={props.route}
        />
      ),
    });
  }
  if (facts.zones?.length) {
    items.push({
      id: 'zones',
      label: t('connectPage.activity.tab.zones'),
      panel: (
        <Zones zones={facts.zones} maxHr={detailData?.maxHr} source={detailData?.maxHrSource} />
      ),
    });
  }
  const leftOut: NonNullable<Facts['passes']> = (facts.memberships ?? [])
    .filter((member) => member.kind === 'section' && member.excluded)
    .map((member) => ({
      id: member.id,
      name: member.name,
      lapTime: '',
      rank: null,
      pr: false,
      history: [],
      current: 0,
      excluded: true,
    }));
  if (facts.passes?.length || leftOut.length) {
    items.push({
      id: 'sections',
      label: t('connectPage.activity.sections'),
      panel: (
        <Passes
          passes={[...(facts.passes ?? []), ...leftOut]}
          position={props.position}
          lit={props.lit}
          onLit={props.onLit}
        />
      ),
    });
  } else if (facts.sections?.length) {
    items.push({
      id: 'sections',
      label: t('connectPage.activity.sections'),
      panel: (
        <Sections
          sections={rowsInRange(facts.sections, props.range)}
          position={props.position}
          lit={props.lit}
          onLit={props.onLit}
        />
      ),
    });
  }
  if (facts.standing?.length) {
    items.push({
      id: 'route',
      label: t('connectPage.activity.tab.route'),
      panel: <Standing standing={facts.standing} />,
    });
  } else if (facts.routes?.length) {
    items.push({
      id: 'route',
      label: t('connectPage.activity.tab.route'),
      panel: <Routes routes={facts.routes} />,
    });
  }
  if (sets.length > 0) {
    items.push({
      id: 'exercises',
      label: t('connectPage.activity.tab.exercises'),
      panel: (
        <Exercises activityId={props.activityId} session={props.exercises as FfiExerciseSession} />
      ),
    });
  }
  if (lengths) {
    items.push({
      id: 'lengths',
      label: t('connectPage.activity.tab.lengths'),
      panel: <PoolLengths swim={lengths} />,
    });
  }
  if (props.summary.length > 0) {
    items.push({
      id: 'figures',
      label: t('connectPage.activity.tab.figures'),
      panel: <StatGroups groups={props.summary} />,
    });
  }
  if (items.length === 0) return null;
  return (
    <div id="activity-tables">
      <Tabs label={t('connectPage.activity.tab.label')} items={items} />
    </div>
  );
}

function Zones({
  zones,
  maxHr,
  source,
}: {
  zones: NonNullable<Facts['zones']>;
  maxHr: number | undefined;
  source: DetailData['maxHrSource'] | undefined;
}) {
  const { t } = useTranslation();
  type Row = { name: string; share: number };
  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: '',
      label: t('connectPage.columns.name'),
      clip: true,
      cell: (row) => row.name,
    },
    {
      key: 'share',
      header: '%',
      numeric: true,
      cell: (row) => `${Math.round(row.share * 100)}`,
    },
  ];
  return (
    <>
      <PageGrid className="activity-zones">
        {zones.map((zone) => (
          <GridCell key={zone.label}>
            <Card label={zone.label}>
              <CardHeader title={zone.label} />
              <DataTable
                label={zone.label}
                columns={columns}
                rows={zone.rows}
                rowKey={(r) => r.name}
              />
            </Card>
          </GridCell>
        ))}
      </PageGrid>
      {maxHr && source ? (
        <p id="max-hr-source">
          {t('connectPage.activity.maxHr', {
            bpm: maxHr,
            source: t(MAX_HR_SOURCES[source]),
          })}
        </p>
      ) : null}
    </>
  );
}

const MAX_HR_SOURCES = {
  activityZones: 'connectPage.activity.maxHrSource.activityZones',
  sportSettings: 'connectPage.activity.maxHrSource.sportSettings',
  file: 'connectPage.activity.maxHrSource.file',
  default: 'connectPage.activity.maxHrSource.default',
  connector: 'connectPage.activity.maxHrSource.connector',
} as const satisfies Record<DetailData['maxHrSource'], ParseKeys>;

const LAP_VALUES = {
  time: (lap) => lap.seconds,
  distance: (lap) => lap.metres,
  power: (lap) => (lap.power === undefined ? null : Number(lap.power)),
  heartRate: (lap) => (lap.heartRate === undefined ? null : Number(lap.heartRate)),
  pace: (lap) => (lap.speed && lap.speed > 0 ? 1 / lap.speed : null),
} as const satisfies Record<
  LapColumn,
  (lap: NonNullable<Facts['intervals']>[number]) => number | null | undefined
>;

/**
 * The laps, chosen as any Connect table is: a click picks one, shift extends and ctrl adds. The
 * laps that run on from one another are one range on the charts and the map; a choice with a lap
 * missing between them lights none and each lap keeps its own row. A column head orders the rows
 * and the charts keep time order.
 */
function Laps({
  laps,
  chosen,
  onChoose,
  route,
}: {
  laps: NonNullable<Facts['intervals']>;
  chosen: string[];
  onChoose: (keys: string[]) => void;
  route: Route | undefined;
}) {
  const { t } = useTranslation();
  type Row = NonNullable<Facts['intervals']>[number] & { key: string };
  const order = route ? readLapOrder(route) : null;
  const ridden: Row[] = laps.map((lap, at) => ({ ...lap, key: String(at) }));
  const rows = order ? orderRows(ridden, order, (row, column) => LAP_VALUES[column](row)) : ridden;
  const sortable = new Set<string>(LAP_COLUMNS);
  const base: Column<Row>[] = [
    {
      key: 'name',
      header: t('connectPage.activity.intervals'),
      clip: true,
      cell: (row) => row.name,
    },
    {
      key: 'time',
      header: t('connectPage.facts.time'),
      numeric: true,
      cell: (row) => row.time,
    },
    {
      key: 'distance',
      header: t('connectPage.facts.distance'),
      numeric: true,
      cell: (row) => row.distance,
    },
    ...(
      [
        ['power', 'connectPage.chart.power'],
        ['heartRate', 'connectPage.chart.heartRate'],
        ['pace', 'connectPage.chart.pace'],
      ] as const
    )
      .filter(([field]) => rows.some((row) => row[field] !== undefined))
      .map(([field, label]): Column<Row> => ({
        key: field,
        header: t(label),
        numeric: true,
        cell: (row) => row[field] ?? '',
      })),
  ];
  const columns = base.map((column) => ({ ...column, sortable: sortable.has(column.key) }));
  return (
    <DataTable
      label={t('connectPage.activity.intervals')}
      columns={columns}
      rows={rows}
      rowKey={(row) => row.key}
      rowProps={(row) => ({
        'data-zone': row.band === undefined ? undefined : String(row.band),
      })}
      selectable
      selectedKeys={chosen}
      onSelectionChange={(picked) => onChoose(picked.map((row) => row.key))}
      {...(order ? { sort: sortProp(order) } : {})}
      onSort={(key) => {
        if (!route) return;
        const column = key as LapColumn;
        go(writeLapOrder(route, nextOrder(order ?? { column, descending: true }, column, false)));
      }}
    />
  );
}

/**
 * The engine's figures for the brushed samples or the laps that run on from one another, in the
 * page's own stat groups. Nothing is drawn without a range, and nothing is worked out here.
 */
export function RangeFigures({ id, range }: { id: string; range: IndexRange }) {
  const { t } = useTranslation();
  const read = useRead('activity.range', { id, from: range.from, to: range.to });
  const groups = rangeGroups(read.data?.range);
  if (groups.length === 0) return null;
  return (
    <div id="range-readout" role="status" aria-label={t('connectPage.activity.range')}>
      <h2>{t('connectPage.activity.range')}</h2>
      <StatGroups groups={groups} />
    </div>
  );
}

/** A section's times in date order as a line, this pass marked. */
function History({ times, current }: { times: number[]; current: number }) {
  return (
    <Sparkline
      className="history-line"
      range="fit"
      height={SPARK_HEIGHT.inline}
      lines={[{ values: times }]}
      marker={{ line: 0, index: current }}
    />
  );
}

/** One row per pass over a section in the order the track meets them. */
function Passes(props: {
  passes: NonNullable<Facts['passes']>;
  position: Position | null;
  lit: string | null;
  onLit: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  type Row = NonNullable<Facts['passes']>[number];
  const keyOf = (row: Row) => row.key ?? row.id;
  const numbers = numberSections(props.passes.map((row) => row.id));
  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: '#',
      numeric: true,
      cell: (row) => (row.excluded ? '' : (numbers.get(row.id) ?? '')),
    },
    {
      key: 'name',
      header: t('connectPage.activity.sections'),
      clip: true,
      cellProps: (row) => ({ title: row.name }),
      cell: (row) => (
        <a
          href={`#/section/${encodeURIComponent(row.id)}`}
          onPointerEnter={() => props.onLit(row.id)}
          onPointerLeave={() => props.onLit(null)}
        >
          {row.name}
        </a>
      ),
    },
    {
      key: 'lapTime',
      header: t('connectPage.facts.time'),
      numeric: true,
      cell: (row) => row.lapTime,
    },
    {
      key: 'rank',
      header: t('connectPage.activity.rank'),
      numeric: true,
      cell: (row) =>
        row.excluded
          ? t('connectPage.routes.excluded')
          : row.pr
            ? t('connectPage.activity.record')
            : row.rank === null
              ? ''
              : String(row.rank),
    },
    {
      key: 'history',
      header: t('connectPage.activity.history'),
      cell: (row) =>
        row.history.length > 0 ? <History times={row.history} current={row.current} /> : null,
    },
  ];
  return (
    <DataTable
      label={t('connectPage.activity.sections')}
      columns={columns}
      rows={props.passes}
      rowKey={keyOf}
      rowProps={(row) => ({ 'data-excluded': row.excluded ? 'true' : undefined })}
      selectedKey={props.lit}
      isSelected={(row) => props.lit === row.id}
      onRowHover={(row) => props.onLit(row?.id ?? null)}
      href={(row) => `#/section/${encodeURIComponent(row.id)}`}
    />
  );
}

function Sections(props: {
  sections: NonNullable<Facts['sections']>;
  position: Position | null;
  lit: string | null;
  onLit: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const { lit, onLit: setLit } = props;
  type Row = NonNullable<Facts['sections']>[number];
  const held = props.sections.find((row) =>
    portionHolds(row.portion, props.position?.index ?? null)
  );
  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('connectPage.activity.sections'),
      clip: true,
      cellProps: (row) => ({ title: row.name }),
      cell: (row) => (
        <a
          href={`#/section/${encodeURIComponent(row.id)}`}
          onPointerEnter={() => setLit(row.id)}
          onPointerLeave={() => setLit(null)}
        >
          {row.name}
        </a>
      ),
    },
    {
      key: 'distance',
      header: t('connectPage.facts.distance'),
      numeric: true,
      cell: (row) => row.detail ?? '',
    },
  ];
  return (
    <DataTable
      label={t('connectPage.activity.sections')}
      columns={columns}
      rows={props.sections}
      rowKey={(row) => row.id}
      selectedKey={lit ?? held?.id ?? null}
    />
  );
}

/** The route the activity rides, its best and mean times and the gap from this one to the best. */
function Standing({ standing }: { standing: NonNullable<Facts['standing']> }) {
  const { t } = useTranslation();
  type Row = NonNullable<Facts['standing']>[number];
  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('connectPage.activity.tab.route'),
      clip: true,
      cellProps: (row) => ({ title: row.name }),
      cell: (row) => <a href={`#/route/${encodeURIComponent(row.id)}`}>{row.name}</a>,
    },
    {
      key: 'rides',
      header: t('connectPage.activity.rides'),
      numeric: true,
      cell: (row) => row.rides,
    },
    {
      key: 'best',
      header: t('connectPage.activity.best'),
      numeric: true,
      cell: (row) => row.best,
    },
    {
      key: 'average',
      header: t('connectPage.activity.average'),
      numeric: true,
      cell: (row) => row.average,
    },
    {
      key: 'gap',
      header: t('connectPage.activity.gapToBest'),
      numeric: true,
      cell: (row) => row.gap,
    },
  ];
  return (
    <DataTable
      label={t('connectPage.activity.tab.route')}
      columns={columns}
      rows={standing}
      rowKey={(row) => row.id}
    />
  );
}

function Routes({ routes }: { routes: NonNullable<Facts['routes']> }) {
  const { t } = useTranslation();
  const columns: Column<LinkedRow>[] = [
    {
      key: 'name',
      header: t('connectPage.activity.routes'),
      clip: true,
      cellProps: (row) => ({ title: row.name }),
      cell: (row) => <a href={`#/route/${encodeURIComponent(row.id)}`}>{row.name}</a>,
    },
    {
      key: 'detail',
      header: '',
      label: t('connectPage.table.detail'),
      numeric: true,
      cell: (row) => row.detail ?? '',
    },
  ];
  return (
    <DataTable
      label={t('connectPage.activity.routes')}
      columns={columns}
      rows={routes}
      rowKey={(row) => row.id}
    />
  );
}

/**
 * A strength session's sets, grouped by exercise in the order they were done. Each group's
 * exercise can be changed and put back through the engine's correction writes.
 */
function Exercises({ activityId, session }: { activityId: string; session: FfiExerciseSession }) {
  const { t } = useTranslation();
  const editor = useEdit();
  type Row = FfiExerciseSession['groups'][number];
  const [changing, setChanging] = useState<string | null>(null);
  const [reverting, setReverting] = useState<Row | null>(null);
  const best = (group: Row) =>
    group.bestSet?.weightKg == null
      ? ''
      : `${weight(group.bestSet.weightKg)} × ${group.bestSet.repetitions ?? 1}`;
  const orders = (group: Row) => group.sets.map((set) => set.setOrder);
  const corrected = (group: Row) => group.sets.some((set) => set.recordedDisplayName != null);
  // A phone session is edited through the phone, and the watch-file correction is refused for it.
  const phone = session.phoneRecorded;
  const columns: Column<Row>[] = [
    {
      key: 'name',
      header: t('connectPage.strength.exercise'),
      clip: true,
      cell: (group) => group.name,
    },
    {
      key: 'sets',
      header: t('connectPage.strength.colSets'),
      numeric: true,
      cell: (group) => String(group.sets.length),
    },
    {
      key: 'reps',
      header: t('connectPage.strength.colReps'),
      numeric: true,
      cell: (group) => String(group.sets.reduce((sum, set) => sum + (set.repetitions ?? 0), 0)),
    },
    {
      key: 'best',
      header: t('connectPage.strength.colBestSet'),
      numeric: true,
      cell: best,
    },
    {
      key: 'change',
      header: '',
      cell: (group) => (
        <span className="activity-exercise-actions">
          {phone ? null : (
            <Button
              variant="ghost"
              size="sm"
              disabledReason={editor.blocked ? t(editor.blocked) : undefined}
              onClick={() => setChanging(groupKey(group))}
            >
              {t('connectPage.strength.changeExercise')}
            </Button>
          )}
          {corrected(group) ? (
            <Button
              variant="ghost"
              size="sm"
              disabledReason={editor.blocked ? t(editor.blocked) : undefined}
              onClick={() => setReverting(group)}
            >
              {t('connectPage.strength.revertExercise')}
            </Button>
          ) : null}
        </span>
      ),
    },
  ];
  const picking = session.groups.find((group) => groupKey(group) === changing) ?? null;
  return (
    <>
      {phone ? (
        <Alert tone="info" id="activity-exercises-phone">
          {t('connectPage.strength.recordedOnPhone')}
        </Alert>
      ) : null}
      <DataTable
        label={t('connectPage.activity.tab.exercises')}
        columns={columns}
        rows={session.groups}
        rowKey={groupKey}
      />
      {picking ? (
        <ExerciseChange
          onPick={(row) => {
            setChanging(null);
            void editor.run({
              kind: 'correctSets',
              activityId,
              setOrders: orders(picking),
              category: row.category,
              name: row.name,
            });
          }}
          onClose={() => setChanging(null)}
        />
      ) : null}
      <ConfirmDialog
        open={reverting !== null}
        title={t('connectPage.strength.revertTitle')}
        description={t('connectPage.strength.revertBody')}
        confirmLabel={t('connectPage.strength.revertConfirm')}
        cancelLabel={t('connectPage.workouts.cancel')}
        variant="destructive"
        onConfirm={() => {
          const group = reverting;
          setReverting(null);
          if (group) void editor.run({ kind: 'revertSets', activityId, setOrders: orders(group) });
        }}
        onClose={() => setReverting(null)}
      />
      {editor.refusal ? <Alert tone="error">{editor.refusal}</Alert> : null}
    </>
  );
}

/** A group's key in the table: its name and the first set it holds. */
const groupKey = (group: FfiExerciseSession['groups'][number]) =>
  `${group.name}:${group.sets[0]?.setOrder ?? 0}`;

/** The exercise picker a group's exercise is changed to, over the engine's picker list. */
function ExerciseChange({
  onPick,
  onClose,
}: {
  onPick: (row: PickerRow) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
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
  const rows = matches.data?.rows ?? [];
  const byKey = new Map(rows.map((row) => [exerciseKey(row.category, row.name), row]));
  return (
    <Card label={t('connectPage.strength.changeExercise')}>
      <CompareAdd
        label={t('connectPage.strength.pickExercise')}
        needle={needle}
        onNeedle={setNeedle}
        candidates={rows.map((row) => ({
          id: exerciseKey(row.category, row.name),
          name: row.displayName,
        }))}
        taken={[]}
        max={1}
        onAdd={(id) => {
          const row = byKey.get(id);
          if (row) onPick(row);
        }}
      />
      <Button variant="ghost" onClick={onClose}>
        {t('connectPage.workouts.cancel')}
      </Button>
    </Card>
  );
}

/** A pool swim's lengths in file order, rests in place. */
function PoolLengths({ swim }: { swim: FfiPoolSwim }) {
  const { t } = useTranslation();
  type Row = FfiPoolSwim['lengths'][number];
  const seconds = (value: number | null) => (value === null ? '' : attemptTime(value));
  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: t('poolSwim.columns.number'),
      numeric: true,
      cell: (row) => String(row.index + 1),
    },
    {
      key: 'stroke',
      header: t('poolSwim.columns.stroke'),
      cell: (row) =>
        row.active && row.strokeKey
          ? t(`poolSwim.strokes.${row.strokeKey}` as ParseKeys)
          : t('poolSwim.rest'),
    },
    {
      key: 'time',
      header: t('poolSwim.columns.time'),
      numeric: true,
      cell: (row) => seconds(row.elapsedSecs),
    },
    {
      key: 'strokes',
      header: t('poolSwim.columns.strokes'),
      numeric: true,
      cell: (row) => (row.strokes === null ? '' : String(row.strokes)),
    },
    {
      key: 'swolf',
      header: t('poolSwim.columns.swolf'),
      numeric: true,
      cell: (row) => (row.swolf === null ? '' : String(Math.round(row.swolf))),
    },
  ];
  return (
    <DataTable
      label={t('poolSwim.lengths')}
      columns={columns}
      rows={swim.lengths}
      rowKey={(row) => String(row.index)}
    />
  );
}

function Changes({ changes }: { changes: Facts['changes'] }) {
  const { t } = useTranslation();
  if (!changes?.length) return null;
  return (
    <Card label={t('sectionHistory.changesTitle')}>
      <ul className="history" id="activity-changes">
        {changes.map((change) => (
          <li key={change.key}>
            <a
              href={`#/section/${encodeURIComponent(change.sectionId)}?tab=history&event=${change.eventId}`}
            >
              {change.name}
            </a>
            {change.headline ? ` · ${change.headline}` : ''}
            {change.lines.map((line) => ` · ${line}`).join('')} ·{' '}
            <time>{dayTextOf(change.at)}</time>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Notes({ notes }: { notes: Facts['notes'] }) {
  const label = notes?.[0]?.label ?? '';
  if (!notes?.length) return null;
  return (
    <Card label={label}>
      <dl className="activity-notes">
        {notes.map((note) => (
          <div key={note.label}>
            <dt>{note.label}</dt>
            <dd>{note.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/**
 * Every setting of this activity: whether it shows on the heatmap, and for
 * each route and section it matched whether it counts there. The state is the
 * phone's own, held by the read cache: each write names that read, so an edit
 * or its undo shows the state the phone now holds.
 */
export function ManageActivity(props: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const editor = useEdit();
  const detail = useRead('activity.detail', { id: props.id });
  const data = detail.data;
  if (!data) return null;
  const members = (kind: 'route' | 'section') =>
    (data.memberships ?? [])
      .filter((member) => member.kind === kind)
      .map((member) => ({
        id: member.id,
        label: member.name ?? member.id,
        on: !member.excluded,
        disabled: editor.blocked !== null,
        onChange: (on: boolean) =>
          void editor.run({
            kind: kind === 'route' ? 'routePass' : 'sectionPass',
            id: member.id,
            activityId: props.id,
            excluded: !on,
          }),
      }));
  const groups: ManageGroup[] = [
    {
      id: 'heatmap',
      title: t('connectPage.activity.manageHeatmap'),
      rows: [
        {
          id: 'heatmap',
          label: t('connectPage.activity.showOnHeatmap'),
          on: !data.heatmapHidden,
          disabled: editor.blocked !== null,
          onChange: (on) =>
            void editor.run({
              kind: 'heatmap',
              activityId: props.id,
              hidden: !on,
            }),
        },
      ],
    },
    {
      id: 'routes',
      title: t('connectPage.activity.routes'),
      rows: members('route'),
    },
    {
      id: 'sections',
      title: t('connectPage.activity.sections'),
      rows: members('section'),
    },
  ];
  return (
    <ManagePanel
      id="activity-manage"
      title={t('connectPage.activity.manage')}
      hint={t('connectPage.activity.manageHint')}
      closeLabel={t('common.close')}
      groups={groups}
      refusal={editor.refusal}
      blockedReason={editor.blocked ? t(editor.blocked) : undefined}
      onClose={props.onClose}
    />
  );
}

/** Every sport the engine files, once, in its families' order, with the current one when it is none of them. */
function sportChoices(current: string | undefined): string[] {
  const all = Object.values(SPORT_FAMILY_MEMBERS).flat() as string[];
  return current && !all.includes(current) ? [current, ...all] : all;
}

/**
 * The name, sport, description and effort of this activity as fields in place. A field holds the
 * athlete's value, else the source's shows as its placeholder; a changed field has a control that
 * puts the source's back. Save sends the fields that differ from the source in one write, and the
 * change stays in Veloq: nothing goes to the source.
 */
function EditActivity(props: { id: string; route: Route; onClose: () => void }) {
  const { t } = useTranslation();
  const editor = useEdit();
  const detail = useRead('activity.detail', { id: props.id });
  const edits = detail.data?.edits;
  const [form, setForm] = useState<ActivityEditForm | null>(null);
  // The form as it stood at the first keystroke: a read answered afterwards (the phone's own edit)
  // must not make an untouched field look changed.
  const [opened, setOpened] = useState<ActivityEditForm | null>(null);
  const [sent, setSent] = useState<ActivityEditField | null>(null);
  // Typed text is not sent until Save, so a step to another activity asks first.
  useLeaveGuard(
    props.route,
    form !== null &&
      edits !== undefined &&
      activityFormDiffers(form, opened ?? activityEditForm(edits)),
    t('connectPage.activity.editLeave'),
    leavesPage
  );
  if (!edits) return null;
  const held = form ?? activityEditForm(edits);
  const source = edits.source;
  const change = (field: ActivityEditField, value: string | null) => {
    if (opened === null) setOpened(held);
    setForm({ ...held, [field]: value });
  };
  const save = async () => {
    const edit = activityEditOf(held, source);
    const changed = changedFields(held, opened ?? activityEditForm(edits));
    setSent(refusedField(edit));
    if (
      await editor.run({
        kind: 'activityEdit',
        activityId: props.id,
        edit,
        was: presentFields(edits.edited),
        changed,
      })
    ) {
      props.onClose();
    }
  };
  const under = (field: ActivityEditField) => (sent === field ? (editor.refusal ?? null) : null);
  const sourceControl = (field: ActivityEditField) =>
    held[field] === null ? null : (
      <Button
        id={`activity-edit-source-${field}`}
        size="sm"
        variant="ghost"
        onClick={() => change(field, null)}
      >
        {t('connectPage.activity.useSource')}
      </Button>
    );
  const sports = sportChoices(held.sport ?? source.sport ?? undefined);
  const field = (name: ActivityEditField, control: ReactNode) => (
    <div key={name} className="activity-edit-field">
      {control}
      {sourceControl(name)}
    </div>
  );
  const fields = (
    <>
      {field(
        'name',
        <TextField
          label={t('recording.activityName')}
          value={held.name ?? ''}
          {...(source.name ? { placeholder: source.name } : {})}
          error={under('name')}
          onChange={(value) => change('name', value)}
        />
      )}
      {field(
        'sport',
        <Select
          label={t('recording.activityType')}
          value={held.sport ?? source.sport ?? ''}
          options={[
            ...((held.sport ?? source.sport) ? [] : [{ value: '', label: '' }]),
            ...sports.map((sport) => ({ value: sport, label: t(`activityTypes.${sport}`, sport) })),
          ]}
          error={under('sport')}
          onChange={(value) => change('sport', value)}
        />
      )}
      {field(
        'description',
        <TextField
          label={t('activityDetail.edit.description')}
          value={held.description ?? ''}
          {...(source.description ? { placeholder: source.description } : {})}
          error={under('description')}
          onChange={(value) => change('description', value)}
        />
      )}
      {field(
        'rpe',
        <TextField
          label={t('recording.rpe')}
          inputMode="numeric"
          value={held.rpe ?? ''}
          {...(source.rpe != null ? { placeholder: String(source.rpe) } : {})}
          error={under('rpe')}
          onChange={(value) => change('rpe', value)}
        />
      )}
    </>
  );
  return (
    <ManagePanel
      id="activity-edit"
      title={t('activityDetail.edit.title')}
      hint={t('connectPage.activity.editKept')}
      closeLabel={t('common.close')}
      fields={fields}
      groups={[]}
      actions={
        <>
          <Button
            variant="primary"
            disabledReason={editor.blocked ? t(editor.blocked) : undefined}
            onClick={() => void save()}
          >
            {t('common.save')}
          </Button>
          <Button onClick={props.onClose}>{t('common.cancel')}</Button>
        </>
      }
      refusal={sent === null ? editor.refusal : null}
      blockedReason={editor.blocked ? t(editor.blocked) : undefined}
      onClose={props.onClose}
    />
  );
}

/** The activity the route opens, asking the phone for its detail, series and laps. */
const EMPTY_ROUTE: Route = { screen: 'activity', id: null, query: [] };

export function ActivityRoute({ snapshot, route }: PageProps) {
  const { t } = useTranslation();
  const id = route.id as string;
  const queries = useQueries();
  const pageAsks = activityPageAsks(queries, id);
  const asks = pageAsks.together;
  const [streams, laps, data, record] = useReads(asks);
  const retryStreams = useRetryFailed(asks.slice(0, 1), [streams]);
  const summary = useRead('activity.summary', pageAsks.summary);
  const sets = useRead('activity.exerciseSets', pageAsks.exerciseSets);
  const neighbours = useRead('activity.neighbours', pageAsks.neighbours);
  const recorded = (record?.data as Methods['activity.record']['result'] | undefined)?.record;
  const detail = data?.data as Methods['activity.detail']['result'] | undefined;
  // An activity merged into another, opened from an old link, is answered under the key it is now
  // stored by. The address takes that key once, so every later read and write uses it and none is
  // made against a key no row holds.
  const storedId = recorded && recorded.id !== id ? recorded.id : null;
  useEffect(() => {
    if (storedId) replaceRoute({ ...route, id: storedId });
  }, [storedId, route]);
  usePageName(recorded?.name);
  const missing = [streams, laps, data, record, summary].map((read) => read?.error);
  const absent = missing.find((error) => error?.kind === 'unsupported');
  if (absent && missing.every((error) => error?.kind === 'unsupported')) {
    return (
      <ReadNotice
        error={absent}
        subject={t('connectPage.read.subject.activity')}
        onRetry={retryStreams}
      />
    );
  }
  if (storedId) return null;
  // Keyed by the activity, so the older and newer links and `j` and `k` open a page with none of the
  // last one's edit, range, laps or compare held.
  return (
    <ActivityPage
      key={id}
      id={id}
      route={route}
      record={recorded}
      detail={summary.data ? { id, ...summary.data } : undefined}
      detailData={data?.data as Methods['activity.detail']['result'] | undefined}
      data={chartDataOf(
        streams?.data as Methods['activity.streams']['result'] | undefined,
        queries.speaks(PACKED_STREAMS_FROM)
      )}
      facts={factsOfDetail(
        laps?.data as Methods['activity.intervals']['result'] | undefined,
        detail,
        id,
        summary.data?.movingTime,
        unitSystemNow() === 'imperial',
        sourceTextOf(detail?.provenance, detail?.suppliedParts, t, detail?.filledSeries),
        t
      )}
      exercises={sets.data}
      neighbours={neighbours.data}
      queries={queries}
      revision={snapshot.libraryChanges}
      series={{
        loading: streams?.loading ?? false,
        error: streams?.error ?? null,
        retry: retryStreams,
      }}
    />
  );
}
