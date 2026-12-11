// A route's page: the header, the map beside the primary chart with three views of the attempts
// (over time, spread, ahead or behind, the view held in the address), and the attempts table below
// them. A dot on the chart, a row of the table and the line on the map are one selection, held by
// the page. The engine computes every figure; this places and orders what it answered.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Chart } from "../charts/Chart";
import type { IndexRange } from "../charts/scale";
import { Histogram } from "../charts/Histogram";
import { ACHIEVEMENT_COLOUR, compareLineColour } from "../charts/colours";
import {
  compareColour,
  compareHref,
  attemptColour,
  compareSet,
  lastAttemptIds,
  MAX_COMPARED,
  readIds,
  writeSelection,
  type Compared,
} from "../compare";
import {
  attemptGap,
  attemptTime,
  clock as clockOf,
  dayText,
  km,
  kmh,
  signedDuration,
} from "../format";
import {
  ATTEMPT_COLUMNS,
  attemptsOf,
  extraAttemptColumns,
  pressedAttempts,
  rankedAttempts,
  routePageAsks,
  pickedSideOf,
  spreadBins,
  trendBandOf,
  type Attempt,
  type AttemptColumn,
  type ExtraAttemptColumn,
  type Performance,
  type RankedAttempt,
  type RouteAttempts,
  type Side,
} from "../routesDetail";
import { DetailPanels } from "./DetailPanels";
import { RoutesMap } from "../map/RoutesMap";
import { HOVER_TRACK_MS, withAsked } from "../map/routeLayers";
import {
  formatOrder,
  go,
  parseOrder,
  queryValue,
  withQuery,
  type Ordering,
  type Route,
} from "../router";
import { callOf } from "../routesEdits";
import {
  deltaLinesOf,
  directionOf,
  overTimeOf,
  pointsInDirection,
  referenceIn,
} from "../detailChart";
import {
  SECTION_PERIOD,
  trendTimeOf,
  type Direction,
} from "../sectionDetail";
import { periodChanges, rangeDays, readPeriod } from "../period";
import { DirectionControl } from "./SectionDetailPage";
import type { Write } from "../useBatch";
import type { Methods } from "../schema";
import { usePageName } from "../shell/pageName";
import { useTableLabels } from "../tableLabels";
import {
  Alert,
  Button,
  ChartControls,
  DataTable,
  DetailHeader,
  DetailPage,
  EmptyState,
  ManagePanel,
  NameField,
  SegmentedControl,
  Skeleton,
  type Column,
  ExportMenu,
  type MenuItem,
} from "../ui";
import { PeriodPicker } from "../ui/PeriodPicker";
import { compareAction } from "../compareAction";
import { useEdit } from "../useEdit";
import { useSelectionExport } from "../useSelectionExport";
import { useQueries } from "../useRead";
import { useBatch } from "../useBatch";
import type { Editor } from "../useEdit";
import { Refused, useRouteRead } from "./routePanes";
import { EffortOverlay, useOverlayKeys } from "./EffortOverlay";
import { seriesOf, type ChosenLap, type OverlaySeries } from "../effortOverlay";
import type { MapOverlay } from "../map/overlayLayers";
import { courseMenu } from "./CourseExports";
import { useSingleExport } from "../useSingleExport";

type RouteDetailResult = Methods["route.detail"]["result"];

/** What stands for a read not yet answered: no reverse runs, so the page opens on forward. */
const EMPTY_READ = { chartData: { hasReverseRuns: false } } as Performance;

const DEFAULT_ORDER = { column: "rank", descending: false } as const;

/** The three reads a route's detail is drawn from, asked once for the page and the pane alike. */
export function useRouteModel(id: string | null, timeRangeDays: number) {
  const asks = id ? routePageAsks(id, timeRangeDays) : null;
  return {
    detail: useRouteRead<RouteDetailResult>("route.detail", asks?.detail ?? null),
    performance: useRouteRead<Performance>("route.performance", asks?.performance ?? null),
    attempts: useRouteRead<RouteAttempts>("route.attempts", asks?.attempts ?? null),
  };
}
export type RouteModel = ReturnType<typeof useRouteModel>;

/** The attempts as the table and the map's colouring use them, the engine's best marked. */
export function attemptsOfModel(model: RouteModel): Attempt[] {
  const best = model.attempts.value?.best?.activityId;
  return (model.attempts.value?.performances ?? []).map((p) => ({
    activityId: p.activityId,
    name: p.name,
    date: p.date,
    speed: p.speed,
    movingTime: p.movingTime,
    isBest: p.activityId === best,
    avgHr: p.avgHr,
    avgPower: p.avgPower,
    elevationGain: p.elevationGain,
  }));
}

/** The activity the engine measures one direction's attempts against, when it has named one. */
export function referenceOf(
  model: RouteModel,
  direction: Direction,
): { id: string; source: string } | null {
  return referenceIn(model.performance.value, direction);
}

/**
 * Which side of the chosen direction's reference the picked attempt finished, for the map's
 * colouring. Null with no attempt picked or no attempts.
 */
export function pickedSide(
  model: RouteModel,
  picked: string | null,
  direction: Direction,
): Side | null {
  return pickedSideOf(
    attemptsOfModel(model),
    referenceOf(model, direction),
    picked,
  );
}

/** A duration as the table writes it; empty for none. */
const clock = (seconds: number) => clockOf(seconds) ?? "";

export type View = "time" | "spread" | "delta" | "overlay";
export const VIEWS: readonly View[] = ["time", "spread", "delta", "overlay"];

/** The read the overlay view draws from; a phone that does not list it has three views. */
const SERIES_READ = "route.series";

/** The view the address names, the over-time view when it names none of `views`. */
export const viewOf = (route: Route, views: readonly View[] = VIEWS): View => {
  const named = queryValue(route, "view");
  return views.find((view) => view === named) ?? "time";
};

/** The chart for one view of the attempts: each reads what the engine answered and none computes a figure. */
function RouteChart({
  model,
  view,
  direction,
  selected,
  picked,
  onPick,
  onAt,
  onRange,
}: {
  model: RouteModel;
  view: View;
  direction: Direction;
  selected: readonly string[];
  picked: string | null;
  onPick: (activityId: string) => void;
  /** Told the attempt under the chart's crosshair, or null when it leaves. */
  onAt: (activityId: string | null) => void;
  /** Told the attempts a brush on the over-time chart covers, none when the zoom resets. */
  onRange: (activityIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const performance = model.performance.value;
  if (model.performance.failed && model.performance.error) {
    return (
      <Refused
        error={model.performance.error}
        title={t("connectPage.routes.performanceFailed")}
        onRetry={model.performance.retry}
      />
    );
  }
  if (!performance) return <Skeleton label={t("connectPage.routes.reading")} />;
  const points = pointsInDirection(performance, direction).sort(
    (a, b) => a.activityDate - b.activityDate,
  );
  const pickedAt = points.findIndex((point) => point.activityId === picked);
  // Each selected attempt is a series of its own, drawn at its own date in its compare colour.
  const selectedSeries = selected
    .slice(0, MAX_COMPARED)
    .flatMap((activityId) => {
      const at = points.findIndex((point) => point.activityId === activityId);
      const point = points[at];
      if (!point) return [];
      return [
        {
          name: `${dayText(point.activityDate)} ${point.activityName}`,
          colour: compareLineColour(
            attemptColour(activityId, selected) ?? compareColour(0),
          ),
          values: points.map((_, index) =>
            index === at ? point.sectionTime : null,
          ),
        },
      ];
    });
  if (view === "spread") {
    const bins = spreadBins(performance.histograms[direction]);
    return (
      <Histogram
        binned={bins}
        label={t("connectPage.routes.spreadChart")}
        empty={t("connectPage.routes.spreadEmpty")}
        format={clock}
        count={String}
        binText={(low, high, n) => `${clock(low)}–${clock(high)}: ${n}`}
        xTitle={t("connectPage.routes.axisBin")}
        yTitle={t("connectPage.routes.attempts")}
        colour="var(--colour-chart-series)"
        height={CHART_HEIGHT}
      />
    );
  }
  if (view === "delta") {
    return (
      <DeltaView model={model} direction={direction} selected={selected} />
    );
  }
  return (
    <Chart
      kind="scatter"
      label={t("connectPage.routes.performanceChart")}
      empty={t("connectPage.routes.noAttempts")}
      none={t("connectPage.routes.none")}
      categories={points.map(
        (point) => `${dayText(point.activityDate)} ${point.activityName}`,
      )}
      series={[
        {
          name: t("connectPage.routes.time"),
          colour: "var(--colour-chart-series)",
          values: points.map((point) => point.sectionTime),
        },
        ...selectedSeries,
      ]}
      onRange={(range: IndexRange | null) =>
        onRange(
          range
            ? points
                .slice(range.from, range.to + 1)
                .map((point) => point.activityId)
            : [],
        )
      }
      x={{
        values: points.map((point) => point.activityDate * 1000),
        kind: "time",
      }}
      format={attemptTime}
      unit={{ kind: "duration" }}
      xTitle={t("connectPage.routes.axisDate")}
      yTitle={t("connectPage.routes.axisTime")}
      curveBand={{ points: trendBandOf(trendTimeOf(performance, direction)) }}
      steps={{
        name: t("connectPage.routes.records"),
        colour: ACHIEVEMENT_COLOUR,
        points: overTimeOf([], performance.recordProgression[direction]).steps,
      }}
      picked={pickedAt >= 0 ? pickedAt : null}
      onPick={(at) => {
        const point = points[at];
        if (point) onPick(point.activityId);
      }}
      onAt={(at) => onAt(at === null ? null : (points[at]?.activityId ?? null))}
      height={CHART_HEIGHT}
    />
  );
}

/** The plot's height in the hero row, which also holds the view switch and a reference line. */
const CHART_HEIGHT = 250;

/**
 * Each selected attempt's time ahead of or behind the reference along the route, in its compare
 * colour, with the typical attempt's. With nothing selected the latest attempt is drawn.
 */
function DeltaView({
  model,
  direction: side,
  selected,
}: {
  model: RouteModel;
  direction: Direction;
  selected: readonly string[];
}) {
  const { t } = useTranslation();
  const performance = model.performance.value;
  const curves = performance?.curves;
  const direction = curves?.[side] ?? null;
  const attempts = attemptsOfModel(model);
  const series = deltaLinesOf(direction, selected, curves?.gridStepM ?? 0);
  const referenceRow = attempts.find(
    (row) => row.activityId === series.referenceId,
  );
  const nameOf = (activityId: string) => {
    const row = attempts.find((attempt) => attempt.activityId === activityId);
    return row ? `${dayText(row.date)} ${row.name}` : activityId;
  };
  return (
    <>
      <p className="reference" data-testid="delta-reference">
        {referenceRow ? (
          <a href={`#/activity/${encodeURIComponent(referenceRow.activityId)}`}>
            {t("connectPage.routes.referenceIs", {
              date: dayText(referenceRow.date),
              time: attemptTime(referenceRow.movingTime),
            })}
          </a>
        ) : (
          t("connectPage.routes.referenceNone")
        )}
      </p>
      {series.metres.length === 0 ? (
        <p className="meta">
          {performance?.curvesPending
            ? t("connectPage.routes.deltaPending")
            : t("connectPage.routes.deltaEmpty")}
          {performance?.curvesPending ? (
            <Button size="sm" onClick={model.performance.retry}>
              {t("connectPage.routes.retry")}
            </Button>
          ) : null}
        </p>
      ) : (
        <Chart
          kind="line"
          label={t("connectPage.routes.deltaChart")}
          empty={t("connectPage.routes.deltaEmpty")}
          none={t("connectPage.routes.none")}
          categories={series.metres.map((metres) => km(metres) ?? "")}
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
                    name: t("connectPage.routes.typicalAttempt"),
                    colour: "var(--colour-chart-reference)",
                    values: series.typical,
                  },
                ]
              : []),
          ]}
          x={{
            values: series.metres,
            kind: "number",
            format: (metres) => km(metres) ?? "",
          }}
          format={signedDuration}
          unit={{ kind: "duration", signed: true }}
          xTitle={t("connectPage.routes.axisDistance")}
          yTitle={t("connectPage.routes.axisDelta")}
          height={CHART_HEIGHT - 40}
        />
      )}
    </>
  );
}

type Row = RankedAttempt;

/**
 * The attempts table: sortable, multi-select, with the exclude and include bulk actions and a
 * context menu that makes the attempt under the pointer the route's reference.
 */
function AttemptsTable({
  id,
  editor,
  rows,
  selected,
  set,
  order: orderText,
  onOrder,
  onSelect,
  onHover,
  onExclude,
  onOverlay,
  missing,
  reference,
}: {
  /** The attempt the route is measured against now, which an undo returns to. */
  reference: string | null;
  rows: Attempt[];
  selected: readonly string[];
  /** The attempts drawn together on the map's overlay, each with its colour. */
  set: readonly Compared[];
  order: string | null;
  onOrder: (order: Ordering<string>) => void;
  onSelect: (ids: string[]) => void;
  onHover: (id: string | null) => void;
  onExclude: (ids: string[]) => void;
  /** Opens the overlay view of the selected attempts; null where the phone has no such read. */
  onOverlay: (() => void) | null;
  /** The attempts, by activity, the overlay's chosen series is missing from. */
  missing: readonly string[];
  id: string;
  editor: Editor;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels("activities");
  const order = parseOrder<AttemptColumn>(
    orderText,
    ATTEMPT_COLUMNS,
    DEFAULT_ORDER,
  );
  const exports = useSelectionExport<Row>("activity", (row) => ({
    id: row.activityId,
    label: row.name,
  }));
  const ranked = rankedAttempts(rows);
  const ordered = attemptsOf(ranked, order) as Row[];
  const headers: Record<AttemptColumn, string> = {
    name: t("connectPage.routes.name"),
    date: t("connectPage.strength.colDate"),
    time: t("connectPage.facts.time"),
    gap: t("connectPage.routes.gap"),
    rank: t("connectPage.routes.rank"),
    speed: t("connectPage.routes.speed"),
  };
  const cells: Record<AttemptColumn, Column<Row>["cell"]> = {
    name: (row) => row.name,
    date: (row) => dayText(row.date),
    time: (row) => attemptTime(row.movingTime),
    gap: (row) => (row.gap === 0 ? "–" : attemptGap(row.gap)),
    rank: (row) => String(row.rank),
    speed: (row) => kmh(row.speed),
  };
  const columns: Column<Row>[] = ATTEMPT_COLUMNS.map((column) => ({
    key: column,
    header: headers[column],
    sortable: true,
    numeric: column !== "date" && column !== "name",
    clip: column === "name",
    defaultHidden: column === "speed",
    cell: cells[column],
  }));
  // Heart rate, power and climbing sit in the Columns control, offered where an attempt has them.
  const extras = extraAttemptColumns(rows);
  const extraCells: Record<ExtraAttemptColumn, [string, Column<Row>["cell"]]> = {
    heartRate: [
      t("connectPage.panels.heartRate"),
      (row) => (row.avgHr === null ? "–" : String(Math.round(row.avgHr))),
    ],
    power: [
      t("connectPage.panels.power"),
      (row) => (row.avgPower === null ? "–" : String(Math.round(row.avgPower))),
    ],
    climb: [
      t("connectPage.panels.climb"),
      (row) => `${Math.round(row.elevationGain)} m`,
    ],
  };
  for (const extra of extras) {
    columns.push({
      key: extra,
      header: extraCells[extra][0],
      numeric: true,
      defaultHidden: true,
      cell: extraCells[extra][1],
    });
  }
  const rowActions = (row: Row) => {
    const lastIds = lastAttemptIds(
      rows.map((entry) => ({ activityId: entry.activityId, date: entry.date })),
      row.activityId,
    );
    const lastHref = compareHref(
      lastIds,
      lastIds.map(
        (activityId) =>
          rows.find((entry) => entry.activityId === activityId)?.movingTime ??
          null,
      ),
      { route: id },
    );
    return [
      {
        id: "compareLast",
        label: t("connectPage.routes.compareLast"),
        disabled: lastHref === null,
        ...(lastHref === null
          ? { onSelect: () => undefined }
          : { onSelect: () => undefined, href: lastHref }),
      },
      {
        id: "setReference",
        ...(editor.blocked ? { disabled: true, hint: t(editor.blocked) } : {}),
        label: t("connectPage.routes.setReference"),
        onSelect: () =>
          void editor.run({
            kind: "setReference",
            id,
            activityId: row.activityId,
            was: reference,
          }),
      },
      {
        id: "resetReference",
        ...(editor.blocked ? { disabled: true, hint: t(editor.blocked) } : {}),
        label: t("connectPage.routes.resetReference"),
        onSelect: () => void editor.run({ kind: "resetReference", id, was: reference }),
      },
    ];
  };
  return (
    <>
      <DataTable
        label={t("connectPage.routes.attemptsTable")}
        tableId="route-attempts"
        labels={labels}
        columns={columns}
        rows={ordered}
        rowKey={(row) => row.activityId}
        rowActions={rowActions}
        rowName={(row) => row.name || dayText(row.date)}
        marker={{
          header: null,
          label: t("connectPage.table.colour"),
          cell: (row) => {
            if (missing.includes(row.activityId)) return "–";
            const colour = set.find(
              (entry) => entry.id === row.activityId,
            )?.colour;
            return colour ? <span className={`swatch ${colour}`} /> : null;
          },
        }}
        rowProps={(row) => ({ "data-pr": row.isBest })}
        href={(row) => `#/activity/${encodeURIComponent(row.activityId)}`}
        sort={{
          key: order.column,
          direction: order.descending ? "desc" : "asc",
        }}
        onSort={(key) => onOrder(pressedAttempts(order, key as AttemptColumn))}
        selectable
        selectedKeys={selected}
        onSelectionChange={(chosen) =>
          onSelect(chosen.map((row) => row.activityId))
        }
        onRowHover={(row) => onHover(row?.activityId ?? null)}
        bulkActions={[
          compareAction<Row>(t, {
            label: t("connectPage.overlay.compareActivities"),
            max: MAX_COMPARED,
            href: (chosen) =>
              compareHref(
                chosen.map((row) => row.activityId),
                chosen.map((row) => row.movingTime),
                { route: id },
              ),
          }),
          ...(onOverlay
            ? [
                {
                  key: "overlay",
                  label: t("connectPage.overlay.show"),
                  max: MAX_COMPARED,
                  run: () => onOverlay(),
                },
              ]
            : []),
          {
            key: "exclude",
            disabledReason: editor.blocked ? t(editor.blocked) : undefined,
            label: t("connectPage.routes.excludeSelected"),
            run: (chosen) => onExclude(chosen.map((row) => row.activityId)),
          },
          ...exports,
        ]}
      />
    </>
  );
}

type Excluded = RouteDetailResult["excludedAttempts"][number];

/** The attempts left out of the route's figures, each to bring back. */
function ExcludedTable({
  rows,
  blockedReason,
  onInclude,
}: {
  rows: readonly Excluded[];
  blockedReason: string | undefined;
  onInclude: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels("activities");
  return (
    <details className="excluded" open>
      <summary>
        {t("connectPage.routes.excludedHeading", { n: rows.length })}
      </summary>
      <DataTable
        label={t("connectPage.routes.excludedTable")}
        labels={labels}
        columns={[
          {
            key: "name",
            header: t("connectPage.routes.name"),
            clip: true,
            cell: (row: Excluded) => row.name || "–",
          },
          {
            key: "date",
            header: t("connectPage.strength.colDate"),
            cell: (row: Excluded) => (row.date > 0 ? dayText(row.date) : "–"),
          },
          {
            key: "time",
            header: t("connectPage.facts.time"),
            numeric: true,
            cell: (row: Excluded) =>
              row.movingTime > 0 ? attemptTime(row.movingTime) : "–",
          },
        ]}
        rows={[...rows]}
        rowKey={(row) => row.activityId}
        rowName={(row) => row.name || row.activityId}
        href={(row) => `#/activity/${encodeURIComponent(row.activityId)}`}
        selectable
        bulkActions={[
          {
            key: "include",
            disabledReason: blockedReason,
            label: t("connectPage.routes.includeSelected"),
            run: (chosen) => onInclude(chosen.map((row) => row.activityId)),
          },
        ]}
      />
    </details>
  );
}

/** A route's settings: its name and which attempt the others are measured against. */
function RouteManage({
  id,
  name,
  naming,
  editor,
  referenceAttempt,
  reference,
  onClose,
}: {
  id: string;
  name: string;
  naming: Editor;
  editor: Editor;
  /** The one attempt selected, which the reference can be set to. */
  referenceAttempt: string | null;
  /** The attempt the route is measured against now, which an undo returns to. */
  reference: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ManagePanel
      id="route-manage"
      title={t("connectPage.activity.manage")}
      closeLabel={t("common.close")}
      fields={
        <NameField
          key={name}
          disabledReason={naming.blocked ? t(naming.blocked) : undefined}
          label={t("connectPage.routes.name")}
          saveLabel={t("connectPage.routes.actionRename")}
          value={name}
          onSave={(next) =>
            void naming.run({
              kind: "renameRoute",
              id,
              name: next,
              was: name,
            })
          }
        />
      }
      groups={[]}
      actions={
        <>
          <Button
            size="sm"
            disabledReason={
              editor.blocked
                ? t(editor.blocked)
                : referenceAttempt === null
                  ? t("connectPage.routes.setReferenceNeedsAttempt")
                  : undefined
            }
            onClick={() =>
              referenceAttempt &&
              void editor.run({
                kind: "setReference",
                id,
                activityId: referenceAttempt,
                was: reference,
              })
            }
          >
            {t("connectPage.routes.setReference")}
          </Button>
          <Button
            size="sm"
            disabledReason={editor.blocked ? t(editor.blocked) : undefined}
            onClick={() => void editor.run({ kind: "resetReference", id, was: reference })}
          >
            {t("connectPage.routes.resetReference")}
          </Button>
        </>
      }
      refusal={naming.refusal ?? editor.refusal}
      onClose={onClose}
    />
  );
}

/** One route: the header, the map beside the chart, and the attempts below, read from the address. */
export function RoutePage({ route }: { route: Route }) {
  if (!route.id) return null;
  return <RouteBody route={route} id={route.id} />;
}

function RouteBody({ route, id }: { route: Route; id: string }) {
  const { t } = useTranslation();
  const queries = useQueries();
  const period = readPeriod((key) => queryValue(route, key)) ?? SECTION_PERIOD;
  const model = useRouteModel(id, rangeDays(period, new Date()));
  const naming = useEdit();
  const editing = useEdit();
  const batch = useBatch(queries, t("connectPage.routes.editFailed"));
  const { run: exportRun } = useSingleExport();
  const detail = model.detail.value;
  usePageName(detail?.group?.customName);
  const overlayListed = queries.lists(SERIES_READ);
  const view = viewOf(
    route,
    overlayListed ? VIEWS : VIEWS.filter((entry) => entry !== "overlay"),
  );
  const series = seriesOf(queryValue(route, "series"));
  const [mapOverlay, setMapOverlay] = useState<MapOverlay | null>(null);
  // The chosen attempts the overlay's series is missing from, which the table marks with a dash.
  const [missingActivities, setMissingActivities] = useState<readonly string[]>([]);
  const openOverlay = (next: OverlaySeries | null) =>
    go(
      withQuery(route, {
        view: "overlay",
        ...(next === null ? {} : { series: next === "speed" ? null : next }),
      }),
    );
  useOverlayKeys(overlayListed, openOverlay);
  const orderText = queryValue(route, "psort");
  // The attempts selected in the table, on the chart or on the map are one selection.
  const [selected, setSelected] = useState<string[]>(() =>
    readIds(queryValue(route, "ids")),
  );
  const picked = selected[selected.length - 1] ?? null;
  const [direction, directions] = directionOf(
    model.performance.value ?? EMPTY_READ,
    queryValue(route, "dir"),
  );
  const side = pickedSide(model, picked, direction);
  const compared =
    selected.length >= 2 && selected.length <= MAX_COMPARED ? selected : [];
  const set = compareSet(compared);
  const select = (ids: string[]) => {
    setSelected(ids);
    go(
      withQuery(route, {
        ids: ids.length <= MAX_COMPARED ? writeSelection(ids) : null,
      }),
    );
  };
  const onOrder = (next: Ordering<string>) =>
    go(withQuery(route, { psort: formatOrder(next, DEFAULT_ORDER) }));

  // The attempt under the pointer, in the table, on the chart or on the map. Its full track is
  // asked for once the pointer has rested on it, and kept for as long as the route is open.
  const [hovered, setHovered] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  // The attempts inside the brush on the over-time chart, lit on the map.
  const [brushed, setBrushed] = useState<string[]>([]);
  const [rested, setRested] = useState<string | null>(null);
  const [tracks, setTracks] = useState<string[]>([]);
  useEffect(() => {
    if (hovered === null) return undefined;
    const rest = setTimeout(() => {
      setTracks((prior) => withAsked(prior, hovered) as string[]);
      setRested(hovered);
    }, HOVER_TRACK_MS);
    return () => clearTimeout(rest);
  }, [hovered]);
  const lit = hovered !== null && rested === hovered ? hovered : null;
  const asked = useMemo(
    () => withAsked(tracks, picked) as string[],
    [tracks, picked],
  );

  if (model.detail.failed && model.detail.error) {
    return (
      <Refused
        error={model.detail.error}
        title={t("connectPage.routes.routeFailed")}
        onRetry={model.detail.retry}
      />
    );
  }
  if (!detail) return <Skeleton label={t("connectPage.routes.reading")} />;

  /** Send each id's edit as one batch, whose one toast undoes them all. */
  const change = async (ids: string[], excluded: boolean) => {
    const writes = (to: boolean) =>
      ids.map((activityId) =>
        callOf({ kind: "routePass", id, activityId, excluded: to }),
      ) as Write[];
    const taken = await batch.run(
      writes(excluded),
      t(
        excluded
          ? "connectPage.routes.attemptsExcluded"
          : "connectPage.routes.attemptsIncluded",
        {
          count: ids.length,
        },
      ),
      writes(!excluded),
      t("connectPage.routes.undo"),
    );
    if (taken && excluded)
      select(selected.filter((chosen) => !ids.includes(chosen)));
  };

  const viewNames: Record<View, string> = {
    time: t("connectPage.routes.viewTime"),
    spread: t("connectPage.routes.viewSpread"),
    delta: t("connectPage.routes.viewDelta"),
    overlay: t("connectPage.overlay.view"),
  };
  const attempts = attemptsOfModel(model);
  // A route's attempt is the lap at start index 0 of its activity.
  const chosenLaps: ChosenLap[] = selected.flatMap((activityId) => {
    const row = attempts.find((attempt) => attempt.activityId === activityId);
    return row
      ? [{ activityId, startIndex: 0, name: `${dayText(row.date)} ${row.name}` }]
      : [];
  });
  const exports = courseMenu(t, queries, "route", id, null, exportRun);
  return (
    <DetailPage
      id="route-page"
      mapLabel={t("connectPage.activity.map")}
      header={
        <>
          <DetailHeader
            id="route-header"
            glyph={null}
            meta={[
              t("maps.activitiesCount", { count: detail.group?.activityIds.length ?? 0 }),
              km(detail.distanceMeters),
              `${t("connectPage.facts.climbing")}: ${Math.round(detail.elevationGainMeters)} m`,
            ]
              .filter(Boolean)
              .join(" · ")}
            note={
              exports.needsUpdate
                ? t("connectPage.routes.exportNeedsUpdate")
                : undefined
            }
            actionsLabel={t("connectPage.routes.actions")}
            exportItems={exports.items}
            exports={
              <ExportMenu
                label={t("connectPage.exportMenu.label")}
                items={exports.items}
              />
            }
            menu={{
              label: t("connectPage.routes.actions"),
              trigger: t("connectPage.activity.more"),
              groups: {
                manage: [
                  {
                    id: "manage",
                    label: t("connectPage.activity.manage"),
                    onSelect: () => setManaging(true),
                  },
                ] satisfies MenuItem[],
              },
            }}
          />
          {managing ? (
            <RouteManage
              id={id}
              name={detail.group?.customName ?? ""}
              naming={naming}
              editor={editing}
              referenceAttempt={selected.length === 1 ? (selected[0] ?? null) : null}
              reference={referenceOf(model, direction)?.id ?? null}
              onClose={() => setManaging(false)}
            />
          ) : null}
        </>
      }
      map={
        <>
          <RoutesMap
            queries={queries}
            target={{ kind: "route", id }}
            hoveredRow={lit}
            onHoverRow={setHovered}
            askedTracks={asked}
            brushed={brushed}
            selected={compared}
            picked={picked && side ? { id: picked, side } : null}
            onOpen={() => undefined}
            onPickPass={(activityId) =>
              select(
                selected.includes(activityId)
                  ? selected
                  : [...selected, activityId],
              )
            }
            overlay={view === "overlay" ? mapOverlay : null}
          />
        </>
      }
      chart={
        <>
          <ChartControls>
            <SegmentedControl
              hideLabel
              id="route-views"
              label={t("connectPage.routes.views")}
              value={view}
              options={(overlayListed
                ? VIEWS
                : VIEWS.filter((entry) => entry !== "overlay")
              ).map((key) => ({
                value: key,
                label: viewNames[key],
              }))}
              onChange={(next) =>
                go(withQuery(route, { view: next === "time" ? null : next }))
              }
            />
            <PeriodPicker
              value={period}
              onChange={(next) =>
                go(withQuery(route, periodChanges(next, SECTION_PERIOD)))
              }
            />
            <DirectionControl
              direction={direction}
              directions={directions}
              onChange={(next) =>
                go(withQuery(route, { dir: next === "forward" ? null : next }))
              }
            />
          </ChartControls>
          {view === "overlay" ? (
            <EffortOverlay
              method={SERIES_READ}
              id={id}
              sportType={null}
              chosen={chosenLaps}
              series={series}
              onSeries={(next) => openOverlay(next)}
              onMap={setMapOverlay}
              onMissing={(laps) => setMissingActivities(laps.map((lap) => lap.activityId))}
              switchId="route-series"
              xTitle={t("connectPage.routes.axisDistance")}
            />
          ) : (
            <RouteChart
              model={model}
              view={view}
              direction={direction}
              selected={selected}
              picked={picked}
              onPick={(activityId) => select([activityId])}
              onAt={setHovered}
              onRange={setBrushed}
            />
          )}
        </>
      }
    >
      {model.attempts.failed && model.attempts.error ? (
        <Refused
          error={model.attempts.error}
          title={t("connectPage.routes.performanceFailed")}
          onRetry={model.attempts.retry}
        />
      ) : model.attempts.value ? (
        attempts.length === 0 ? (
          <EmptyState title={t("connectPage.routes.noAttempts")} />
        ) : (
          <AttemptsTable
            id={id}
            editor={editing}
            reference={referenceOf(model, direction)?.id ?? null}
            rows={attempts}
            selected={selected}
            set={set}
            order={orderText}
            onOrder={onOrder}
            onSelect={select}
            onHover={setHovered}
            onExclude={(ids) => void change(ids, true)}
            onOverlay={overlayListed ? () => openOverlay(null) : null}
            missing={missingActivities}
          />
        )
      ) : (
        <Skeleton label={t("connectPage.routes.reading")} />
      )}
      {model.performance.value ? (
        <DetailPanels
          performance={model.performance.value}
          direction={direction}
          onYear={(next) =>
            go(withQuery(route, periodChanges(next, SECTION_PERIOD)))
          }
        />
      ) : null}
      {detail.excludedAttempts.length > 0 ? (
        <ExcludedTable
          rows={detail.excludedAttempts}
          blockedReason={batch.blocked ? t(batch.blocked) : undefined}
          onInclude={(ids) => void change(ids, false)}
        />
      ) : null}
      {(batch.refusal ?? editing.refusal) ? (
        <Alert tone="error">{batch.refusal ?? editing.refusal}</Alert>
      ) : null}
    </DetailPage>
  );
}
