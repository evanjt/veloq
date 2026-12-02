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
  km,
  kmh,
  signedDuration,
} from "../format";
import {
  ATTEMPT_COLUMNS,
  attemptsAsk,
  attemptsOf,
  performanceAsk,
  pressedAttempts,
  rankedAttempts,
  pickedSideOf,
  spreadBins,
  trendBandOf,
  type Attempt,
  type AttemptColumn,
  type Performance,
  type RankedAttempt,
  type RouteAttempts,
  type Side,
} from "../routesDetail";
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
  isRange,
  OPENING_RANGE,
  RANGES,
  trendTimeOf,
  type Direction,
  type RangeId,
} from "../sectionDetail";
import { DirectionControl } from "./SectionDetailPage";
import type { Write } from "../useBatch";
import type { Methods } from "../schema";
import { usePageName } from "../shell/pageName";
import { useTableLabels } from "../tableLabels";
import {
  Alert,
  Button,
  ChartControls,
  ConfirmDialog,
  DataTable,
  DetailHeader,
  DetailPage,
  EmptyState,
  ManagePanel,
  NameField,
  SegmentedControl,
  Skeleton,
  type Column,
  type MenuItem,
} from "../ui";
import { compareAction } from "../compareAction";
import { useEdit } from "../useEdit";
import { useSelectionExport } from "../useSelectionExport";
import { useQueries } from "../useRead";
import { useBatch } from "../useBatch";
import type { Editor } from "../useEdit";
import { Refused, useRouteRead } from "./routePanes";
import { courseMenu } from "./CourseExports";
import { useSingleExport } from "../useSingleExport";

type RouteDetailResult = Methods["route.detail"]["result"];

/** What stands for a read not yet answered: no reverse runs, so the page opens on forward. */
const EMPTY_READ = { chartData: { hasReverseRuns: false } } as Performance;

const DEFAULT_ORDER = { column: "rank", descending: false } as const;

/** The three reads a route's detail is drawn from, asked once for the page and the pane alike. */
export function useRouteModel(id: string | null, timeRangeDays: number) {
  return {
    detail: useRouteRead<RouteDetailResult>("route.detail", id ? { id } : null),
    performance: useRouteRead<Performance>(
      "route.performance",
      id ? performanceAsk(id, timeRangeDays) : null,
    ),
    attempts: useRouteRead<RouteAttempts>(
      "route.attempts",
      id ? attemptsAsk(id) : null,
    ),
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

const dateOf = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(0, 10);

export type View = "time" | "spread" | "delta";
export const VIEWS: readonly View[] = ["time", "spread", "delta"];

/** The view the address names, the over-time view when it names none the page has. */
export const viewOf = (route: Route): View => {
  const named = queryValue(route, "view");
  return VIEWS.find((view) => view === named) ?? "time";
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
          name: `${dateOf(point.activityDate)} ${point.activityName}`,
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
        (point) => `${dateOf(point.activityDate)} ${point.activityName}`,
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
    return row ? `${dateOf(row.date)} ${row.name}` : activityId;
  };
  return (
    <>
      <p className="reference" data-testid="delta-reference">
        {referenceRow ? (
          <a href={`#/activity/${encodeURIComponent(referenceRow.activityId)}`}>
            {t("connectPage.routes.referenceIs", {
              date: dateOf(referenceRow.date),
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
}: {
  rows: Attempt[];
  selected: readonly string[];
  /** The attempts drawn together on the map's overlay, each with its colour. */
  set: readonly Compared[];
  order: string | null;
  onOrder: (order: Ordering<string>) => void;
  onSelect: (ids: string[]) => void;
  onHover: (id: string | null) => void;
  onExclude: (ids: string[]) => void;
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
    date: t("connectPage.strength.colDate"),
    time: t("connectPage.facts.time"),
    gap: t("connectPage.routes.gap"),
    rank: t("connectPage.routes.rank"),
    speed: t("connectPage.routes.speed"),
  };
  const cells: Record<AttemptColumn, Column<Row>["cell"]> = {
    date: (row) => dateOf(row.date),
    time: (row) => attemptTime(row.movingTime),
    gap: (row) => (row.gap === 0 ? "–" : attemptGap(row.gap)),
    rank: (row) => String(row.rank),
    speed: (row) => kmh(row.speed),
  };
  const columns: Column<Row>[] = ATTEMPT_COLUMNS.map((column) => ({
    key: column,
    header: headers[column],
    sortable: true,
    numeric: column !== "date",
    defaultHidden: column === "speed",
    cell: cells[column],
  }));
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
        label: t("connectPage.routes.setReference"),
        onSelect: () =>
          void editor.run({
            kind: "setReference",
            id,
            activityId: row.activityId,
          }),
      },
      {
        id: "resetReference",
        label: t("connectPage.routes.resetReference"),
        onSelect: () => void editor.run({ kind: "resetReference", id }),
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
        rowName={(row) => dateOf(row.date)}
        marker={{
          header: null,
          label: t("connectPage.table.colour"),
          cell: (row) => {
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
            max: MAX_COMPARED,
            href: (chosen) =>
              compareHref(
                chosen.map((row) => row.activityId),
                chosen.map((row) => row.movingTime),
                { route: id },
              ),
          }),
          {
            key: "exclude",
            label: t("connectPage.routes.excludeSelected"),
            run: (chosen) => onExclude(chosen.map((row) => row.activityId)),
          },
          ...exports,
        ]}
      />
    </>
  );
}

type Excluded = { id: string };

/** The attempts left out of the route's figures, each to bring back. */
function ExcludedTable({
  ids,
  onInclude,
}: {
  ids: readonly string[];
  onInclude: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels("activities");
  return (
    <details className="excluded" open>
      <summary>
        {t("connectPage.routes.excludedHeading", { n: ids.length })}
      </summary>
      <DataTable
        label={t("connectPage.routes.excludedTable")}
        labels={labels}
        columns={[
          {
            key: "id",
            header: t("connectPage.routes.activity"),
            clip: true,
            cell: (row: Excluded) => row.id,
          },
        ]}
        rows={ids.map((id) => ({ id }))}
        rowKey={(row) => row.id}
        selectable
        bulkActions={[
          {
            key: "include",
            label: t("connectPage.routes.includeSelected"),
            run: (chosen) => onInclude(chosen.map((row) => row.id)),
          },
        ]}
      />
    </details>
  );
}

type RouteConfirming = "setReference" | "resetReference";

/** A route's settings: its name and which attempt the others are measured against. */
function RouteManage({
  id,
  name,
  naming,
  editor,
  referenceAttempt,
  onClose,
}: {
  id: string;
  name: string;
  naming: Editor;
  editor: Editor;
  /** The one attempt selected, which the reference can be set to. */
  referenceAttempt: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState<RouteConfirming | null>(null);
  const set = confirming === "setReference";
  return (
    <>
      <ManagePanel
        id="route-manage"
        title={t("connectPage.activity.manage")}
        closeLabel={t("common.close")}
        fields={
          <NameField
            key={name}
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
                referenceAttempt === null
                  ? t("connectPage.routes.setReferenceNeedsAttempt")
                  : undefined
              }
              onClick={() => setConfirming("setReference")}
            >
              {t("connectPage.routes.setReference")}
            </Button>
            <Button size="sm" onClick={() => setConfirming("resetReference")}>
              {t("connectPage.routes.resetReference")}
            </Button>
          </>
        }
        refusal={naming.refusal ?? editor.refusal}
        onClose={onClose}
      />
      <ConfirmDialog
        open={confirming !== null}
        title={
          set
            ? t("connectPage.routes.setReference")
            : t("connectPage.routes.resetReference")
        }
        description={t("connectPage.sections.referenceChangeBody")}
        confirmLabel={t("connectPage.sections.referenceConfirm")}
        cancelLabel={t("connectPage.sections.cancel")}
        variant="primary"
        onConfirm={() => {
          if (set && referenceAttempt) {
            void editor.run({
              kind: "setReference",
              id,
              activityId: referenceAttempt,
            });
          } else if (!set) {
            void editor.run({ kind: "resetReference", id });
          }
        }}
        onClose={() => setConfirming(null)}
      />
    </>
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
  const rangeParam = queryValue(route, "range");
  const range: RangeId = isRange(rangeParam) ? rangeParam : OPENING_RANGE;
  const model = useRouteModel(
    id,
    RANGES.find((entry) => entry.id === range)?.days ?? 365,
  );
  const naming = useEdit();
  const editing = useEdit();
  const batch = useBatch(queries, t("connectPage.routes.editFailed"));
  const { run: exportRun } = useSingleExport();
  const detail = model.detail.value;
  usePageName(detail?.group?.customName);
  const view = viewOf(route);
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
  };
  const attempts = attemptsOfModel(model);
  const exports = courseMenu(
    queries,
    "route",
    id,
    null,
    {
      gpx: t("connectPage.routes.exportGpx"),
      fit: t("connectPage.routes.exportFit"),
    },
    exportRun,
  );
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
              detail.group?.customName || t("connectPage.routes.unnamedRoute"),
              t("maps.activitiesCount", { count: detail.activityCount }),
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
            menu={{
              label: t("connectPage.routes.actions"),
              trigger: t("connectPage.activity.more"),
              items: [
                {
                  id: "manage",
                  label: t("connectPage.activity.manage"),
                  onSelect: () => setManaging(true),
                },
                ...exports.items,
              ] satisfies MenuItem[],
            }}
          />
          {managing ? (
            <RouteManage
              id={id}
              name={detail.group?.customName ?? ""}
              naming={naming}
              editor={editing}
              referenceAttempt={
                selected.length === 1 ? (selected[0] ?? null) : null
              }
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
              options={VIEWS.map((key) => ({
                value: key,
                label: viewNames[key],
              }))}
              onChange={(next) =>
                go(withQuery(route, { view: next === "time" ? null : next }))
              }
            />
            <SegmentedControl
              label={t("connectPage.sections.range")}
              value={range}
              options={RANGES.map((entry) => ({
                value: entry.id,
                label: t(`connectPage.sections.range_${entry.id}` as never),
              }))}
              onChange={(next) =>
                go(
                  withQuery(route, {
                    range: next === OPENING_RANGE ? null : next,
                  }),
                )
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
            rows={attempts}
            selected={selected}
            set={set}
            order={orderText}
            onOrder={onOrder}
            onSelect={select}
            onHover={setHovered}
            onExclude={(ids) => void change(ids, true)}
          />
        )
      ) : (
        <Skeleton label={t("connectPage.routes.reading")} />
      )}
      {detail.excludedActivityIds.length > 0 ? (
        <ExcludedTable
          ids={detail.excludedActivityIds}
          onInclude={(ids) => void change(ids, false)}
        />
      ) : null}
      {(batch.refusal ?? editing.refusal) ? (
        <Alert tone="error">{batch.refusal ?? editing.refusal}</Alert>
      ) : null}
    </DetailPage>
  );
}
