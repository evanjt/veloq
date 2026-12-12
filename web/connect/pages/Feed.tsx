// The activities page: one header row holding the filter row, Import and More, the table of
// every activity with its count in the foot, and a pane that previews the one pointed at, or
// compares the ones selected. The range, sports, sort, selection and comparison live in the hash.
// The week and wellness figures are the Fitness page's, so none sits above the list.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ParseKeys } from "i18next";
import { useTranslation } from "react-i18next";

import { rootFontPx } from "../ui/rootSize";
import { CompareSummary } from "../CompareSummary";
import { EXPORT_HREF, IMPORT_EXPORT_HREF } from "../library";
import {
  compareOverflow,
  compareSet,
} from "../compare";
import {
  clock,
  dayTextOf,
  distanceUnit,
  km,
  kmh,
  metresOfDistance,
} from "../format";
import { useSportName } from "../names";
import {
  feedLabelTotalsAsk,
  feedTotalsAsk,
  groupFilter,
  type FeedFigure,
  type FeedFilter,
  type FeedFilters,
  type FeedFlag,
  type SportFamily,
} from "../link";
import { totalsByColumn, type FigureTotal } from "../feedTotals";
import { labelGroups, useGroupRows } from "../feedGroups";
import { sportMark } from "../preview";
import { go, queryValue, replaceRoute, type Route } from "../router";
import {
  collectMatching,
  useDetails,
  useFeed,
  type Card,
  type Detail,
} from "../feedReads";
import { Preview } from "../ObjectPreview";
import { SavedViews } from "../ViewsControl";
import { boundsOf } from "../period";
import { ReadNotice } from "../shell/StatePanes";
import { useQueries, useRead, type Read } from "../useRead";
import { useFetchAgain } from "../useFetchAgain";
import { attentionOf, needsAttention, stillNeeding } from "../feedAttention";
import { openAddress, usePageActionsRegistered } from "../paletteActions";
import { useRoving } from "../ui/roving";
import {
  selectionEntries,
  selectionKeyAction,
  selectionPaletteActions,
  selectionShortcuts,
} from "../selectionActions";
import { inField } from "../router";
import { readShortcutsOn, registerShortcuts } from "../shortcuts";
import { useActivityBulkActions } from "../useActivityBulkActions";
import {
  COLUMNS,
  defaultHiddenColumns,
  feedQuery,
  readFeedQuery,
  sameColumns,
  viewportColumns,
  FEED_SORTABLE,
  FEED_FIGURES,
  FEED_FLAGS,
  NO_FILTERS,
  noFilters,
  feedOrder,
  feedSortChoice,
  nextFeedSort,
  type ColumnKey,
  type FeedQuery,
} from "../table";
import {
  Badge,
  Button,
  Chip,
  ChipGroup,
  Popover,
  Select,
  DataTable,
  ListFilter,
  TextField,
  Skeleton,
  useToast,
  type Column,
  type RowGroup,
  PageHeader,
  PreviewFrame,
} from "../ui";
import { PeriodPicker } from "../ui/PeriodPicker";
import { useTableLabels } from "../tableLabels";
import { filterCount } from "../ui/filterText";
import { tableFileName } from "../ui/tableCsv";
import { useFilterDraft, useLastAnswered } from "../useFilterDraft";
import type { PageProps } from "./types";

const FAMILIES: [family: SportFamily, label: ParseKeys][] = [
  ["ride", "connectPage.families.ride"],
  ["run", "connectPage.families.run"],
  ["winter", "connectPage.families.winter"],
  ["water", "connectPage.families.water"],
  ["foot", "connectPage.families.foot"],
  ["strength", "connectPage.families.strength"],
  ["other", "connectPage.families.other"],
];

/** How long the pointer rests on a row before the detail pane previews it. */
const PREVIEW_DELAY_MS = 300;

export function FeedPage({ route }: PageProps) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const feedState = readFeedQuery(route);
  const needle = feedState.search.trim();
  const familiesKey = feedState.families.join(",");
  const shownId = queryValue(route, "id") ?? previewId;
  const { minDistance, maxDistance, minMovingTime, maxMovingTime } = feedState;
  const filtersKey = JSON.stringify(feedState.filters);

  const filter = useMemo<FeedFilter>(() => {
    const { oldestTs, newestTs } = boundsOf(feedState.range, new Date());
    const families = familiesKey
      ? (familiesKey.split(",") as SportFamily[])
      : [];
    return {
      families,
      needle,
      oldestTs,
      newestTs,
      minDistance,
      maxDistance,
      minMovingTime,
      maxMovingTime,
      filters: JSON.parse(filtersKey) as FeedFilters,
      sort: feedSortChoice(feedState.sort),
    };
  }, [
    feedState.sort,
    familiesKey,
    feedState.range,
    needle,
    minDistance,
    maxDistance,
    minMovingTime,
    maxMovingTime,
    filtersKey,
  ]);
  const feed = useFeed(filter, queryValue(route, "id"));
  const details = useDetails([...(shownId ? [shownId] : []), ...feedState.ids]);

  return (
    <Library
      cards={feed.cards}
      more={feed.more}
      first={feed.first}
      familyCounts={feed.familyCounts}
      matched={feed.matched}
      total={feed.total}
      filter={filter}
      highlights={feed.highlights}
      onMore={feed.loadMore}
      detail={shownId ? details[shownId] : undefined}
      shownId={shownId}
      route={route}
      query={feedState}
      onPreview={setPreviewId}
      details={details}
    />
  );
}

function Library(props: {
  cards: Card[];
  more: boolean;
  first: Read<unknown>;
  familyCounts: Readonly<Partial<Record<string, number>>>;
  matched: number | undefined;
  total: number | undefined;
  filter: FeedFilter;
  highlights: Readonly<Record<string, string[]>>;
  onMore: () => void;
  detail: Detail | undefined;
  shownId: string | null;
  route: Route;
  query: FeedQuery;
  onPreview: (id: string | null) => void;
  details: Readonly<Record<string, Detail | undefined>>;
}) {
  const { t } = useTranslation();
  // The table's selection is every row chosen. The hash holds the compared rows only, so the
  // selection is kept here and follows the hash when the address changes the compared rows.
  const [selected, setSelected] = useState<string[]>(props.query.ids);
  const [seenIds, setSeenIds] = useState(props.query.ids);
  if (
    seenIds !== props.query.ids &&
    seenIds.join() !== props.query.ids.join()
  ) {
    setSeenIds(props.query.ids);
    if (
      compareSet(selected)
        .map((entry) => entry.id)
        .join() !== props.query.ids.join()
    ) {
      setSelected(props.query.ids);
    }
  }
  const dropped = compareOverflow(selected);
  const compared = compareSet(selected)
    .map((entry) => props.cards.find((row) => row.id === entry.id))
    .filter((row): row is Card => row !== undefined);
  const comparing = compared.length >= 2;
  // Before any row is pointed at, the newest activity is the one previewed.
  const card =
    props.cards.find((row) => row.id === props.shownId) ?? props.cards[0];
  // A grouped table lists rows the flat list may not hold, so the row pointed at is previewed as is.
  const previewed =
    props.query.groupBy === "label" && props.shownId ? props.shownId : card?.id;
  // Until the first page answers, a count or chip would read as a zero the phone never gave.
  const answered = props.first.data !== undefined;
  // A new filter's rows are on their way: the table, and the field in its toolbar, stay mounted
  // with the rows already held, so typing is not interrupted.
  const held = useLastAnswered(answered ? props.cards : undefined);
  const matched = useLastAnswered(props.matched);
  const total = useLastAnswered(props.total);
  const rows = held ?? [];
  return (
    <section id="library">
      <PageHeader
        start={
          <FilterRow
            query={props.query}
            counts={answered ? props.familyCounts : null}
            matched={matched}
            total={total}
          />
        }
        primary={
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              location.hash = IMPORT_EXPORT_HREF;
            }}
          >
            {t("connectPage.library.import")}
          </Button>
        }
        views={<SavedViews route={props.route} />}
        more={{
          label: t("connectPage.table.more"),
          trigger: t("connectPage.table.more"),
          groups: {
            files: [
              {
                id: "export",
                label: t("connectPage.library.exportWhole"),
                onSelect: () => {
                  location.hash = EXPORT_HREF;
                },
              },
            ],
          },
        }}
      />
      <div id="list-pane">
        {held !== undefined ? (
          <>
            <FeedTable
              rows={rows}
              matched={matched}
              filter={props.filter}
              highlights={props.highlights}
              query={props.query}
              onPreview={props.onPreview}
              selected={selected}
              onSelect={setSelected}
            />
            {props.more && props.query.groupBy !== "label" ? (
              <MoreButton onMore={props.onMore} />
            ) : null}
          </>
        ) : props.first.error ? (
          <ReadNotice
            error={props.first.error}
            subject={t("connectPage.read.subject.library")}
            onRetry={props.first.retry}
          />
        ) : (
          <Skeleton
            shape="rows"
            tall
            lines={5}
            label={t("connectPage.read.loading")}
          />
        )}
      </div>
      <PreviewFrame
        id="detail-pane"
        label={t("connectPage.library.detailLabel")}
      >
        {comparing ? (
          <>
            <CompareSummary
              cards={compared}
              details={props.details}
              dropped={props.cards
                .filter((row) => dropped.includes(row.id))
                .map((row) => row.name)}
            />
          </>
        ) : previewed ? (
          <>
            <Preview kind="activity" id={previewed} />
          </>
        ) : null}
      </PreviewFrame>
    </section>
  );
}

/** Point the feed at a state, keeping the screen. */
function goFeed(query: FeedQuery) {
  go({ screen: "activities", id: null, query: feedQuery(query) });
}

const SECONDS_PER_MINUTE = 60;

/** A bound as the text its field shows, in the field's unit to one decimal. */
function boundText(value: number | null, perUnit: number): string {
  return value === null ? "" : String(Math.round((value / perUnit) * 10) / 10);
}

/**
 * One min or max field. The typed text is written to the address once typing pauses; text that
 * is not a positive number clears the bound. `perUnit` is how many of the stored unit (metres or
 * seconds) the field's unit holds.
 */
function BoundField({
  label,
  placeholder,
  value,
  perUnit,
  signed = false,
  onCommit,
}: {
  label: string;
  placeholder: string;
  value: number | null;
  perUnit: number;
  /** A figure that can be below zero, such as a temperature, takes a negative bound. */
  signed?: boolean;
  onCommit: (value: number | null) => void;
}) {
  const [draft, setDraft] = useFilterDraft(
    boundText(value, perUnit),
    (text) => {
      const typed = Number(text.trim().replace(",", "."));
      onCommit(
        text.trim() !== "" && Number.isFinite(typed) && (signed || typed > 0)
          ? typed * perUnit
          : null,
      );
    },
  );
  return (
    <TextField
      label={label}
      hideLabel
      inputMode="decimal"
      placeholder={placeholder}
      value={draft}
      onChange={setDraft}
    />
  );
}

/** The library's extreme in the field's unit, as the placeholder of an empty field. */
function boundPlaceholder(
  value: number | null | undefined,
  perUnit: number,
): string {
  return value == null ? "" : String(Math.round((value / perUnit) * 10) / 10);
}

/**
 * The filter row: the text filter with its "N of M" count, the period, the sport families and Add
 * filter, which holds the distance and duration bounds.
 */
function FilterRow({
  query,
  counts,
  matched,
  total,
}: {
  query: FeedQuery;
  /** Null until the phone has answered, so no chip reads as a zero it was never given. */
  counts: Readonly<Partial<Record<string, number>>> | null;
  matched: number | undefined;
  total: number | undefined;
}) {
  const { t } = useTranslation();
  const bounds = useRead("feed.filterBounds", { unused: null }).data;
  const library = useRead("labels.list", { unused: null }).data;
  const noLabels = library !== undefined && library.labels.length === 0;
  const perDistanceUnit = metresOfDistance(1);
  const unit = distanceUnit();
  const [draft, setDraft] = useFilterDraft(query.search, (search) =>
    replaceRoute({
      screen: "activities",
      id: null,
      query: feedQuery({ ...query, search }),
    }),
  );
  const filters = useRef<HTMLDivElement>(null);
  useRoving(filters);
  return (
    <div ref={filters} id="filters" data-roving role="search">
      <div className="feed-filter">
        <ListFilter
          id="search"
          label={t("connectPage.filter.activities")}
          landmark={false}
          clearLabel={t("connectPage.filter.clear")}
          value={draft}
          onChange={setDraft}
          count={
            matched === undefined || total === undefined
              ? null
              : filterCount(matched, total)
          }
          countText={(count) => t("connectPage.filter.count", count)}
        />
      </div>
      <PeriodPicker
        value={query.range}
        onChange={(range) =>
          goFeed({
            ...query,
            range:
              range.kind === "preset" && range.id === "allTime" ? null : range,
          })
        }
      />
      {counts ? (
        <ChipGroup label={t("connectPage.library.sportLabel")}>
          {FAMILIES.map(([family, label]) => {
            const on = query.families.includes(family);
            return (
              <Chip
                key={family}
                selected={on}
                count={counts[family] ?? 0}
                onToggle={() =>
                  goFeed({
                    ...query,
                    families: on
                      ? query.families.filter((held) => held !== family)
                      : [...query.families, family],
                  })
                }
              >
                {t(label)}
              </Chip>
            );
          })}
        </ChipGroup>
      ) : null}
      <Popover
        label={t("connectPage.library.bounds")}
        trigger={t("connectPage.library.addFilter")}
        size="sm"
      >
        <div id="bounds">
          <fieldset className="bound-pair">
            <legend>{t("connectPage.library.distance", { unit })}</legend>
            <BoundField
              label={t("connectPage.library.distanceMin", { unit })}
              placeholder={boundPlaceholder(
                bounds?.minDistance,
                perDistanceUnit,
              )}
              value={query.minDistance}
              perUnit={perDistanceUnit}
              onCommit={(minDistance) => goFeed({ ...query, minDistance })}
            />
            <BoundField
              label={t("connectPage.library.distanceMax", { unit })}
              placeholder={boundPlaceholder(
                bounds?.maxDistance,
                perDistanceUnit,
              )}
              value={query.maxDistance}
              perUnit={perDistanceUnit}
              onCommit={(maxDistance) => goFeed({ ...query, maxDistance })}
            />
          </fieldset>
          <fieldset className="bound-pair">
            <legend>{t("connectPage.library.duration")}</legend>
            <BoundField
              label={t("connectPage.library.durationMin")}
              placeholder={boundPlaceholder(
                bounds?.minMovingTime,
                SECONDS_PER_MINUTE,
              )}
              value={query.minMovingTime}
              perUnit={SECONDS_PER_MINUTE}
              onCommit={(minMovingTime) => goFeed({ ...query, minMovingTime })}
            />
            <BoundField
              label={t("connectPage.library.durationMax")}
              placeholder={boundPlaceholder(
                bounds?.maxMovingTime,
                SECONDS_PER_MINUTE,
              )}
              value={query.maxMovingTime}
              perUnit={SECONDS_PER_MINUTE}
              onCommit={(maxMovingTime) => goFeed({ ...query, maxMovingTime })}
            />
          </fieldset>
        </div>
        <FilterBuilder query={query} bounds={bounds} />
      </Popover>
      <Button
        size="sm"
        aria-pressed={query.groupBy === "label"}
        disabledReason={noLabels ? t("connectPage.table.groupNoLabels") : undefined}
        onClick={() =>
          goFeed({ ...query, groupBy: query.groupBy === "label" ? null : "label" })
        }
      >
        {t("connectPage.table.groupByLabel")}
      </Button>
      <ActiveFilters query={query} />
    </div>
  );
}

type Bounds = ReturnType<typeof useRead<"feed.filterBounds">>["data"];

const FIGURE_LABELS: Record<FeedFigure, ParseKeys> = {
  climb: "connectPage.builder.figures.climb",
  load: "connectPage.builder.figures.load",
  intensity: "connectPage.builder.figures.intensity",
  averageHeartRate: "connectPage.builder.figures.averageHeartRate",
  maxHeartRate: "connectPage.builder.figures.maxHeartRate",
  averagePower: "connectPage.builder.figures.averagePower",
  normalisedPower: "connectPage.builder.figures.normalisedPower",
  averageSpeed: "connectPage.builder.figures.averageSpeed",
  cadence: "connectPage.builder.figures.cadence",
  calories: "connectPage.builder.figures.calories",
  temperature: "connectPage.builder.figures.temperature",
  elapsedTime: "connectPage.builder.figures.elapsedTime",
  effort: "connectPage.builder.figures.effort",
  feel: "connectPage.builder.figures.feel",
};

const FLAG_LABELS: Record<FeedFlag, ParseKeys> = {
  indoor: "connectPage.builder.flags.indoor",
  hasPower: "connectPage.builder.flags.hasPower",
  hasHeartRate: "connectPage.builder.flags.hasHeartRate",
  hasTrack: "connectPage.builder.flags.hasTrack",
  hiddenFromHeatmap: "connectPage.builder.flags.hiddenFromHeatmap",
  needsAttention: "connectPage.builder.flags.needsAttention",
  labelled: "connectPage.builder.flags.labelled",
};

/** The field the builder is adding: a figure, the sport, the device or a flag. */
type Field =
  | { kind: "figure"; figure: FeedFigure }
  | { kind: "flag"; flag: FeedFlag }
  | { kind: "sports" }
  | { kind: "devices" }
  | { kind: "labels" };

const fieldValue = (field: Field | null): string =>
  field === null
    ? ""
    : field.kind === "figure"
      ? `figure:${field.figure}`
      : field.kind === "flag"
        ? `flag:${field.flag}`
        : field.kind;

function readField(value: string): Field | null {
  if (value === "sports" || value === "devices" || value === "labels")
    return { kind: value };
  const [kind, name] = value.split(":");
  const figure = FEED_FIGURES.find((f) => f === name);
  if (kind === "figure" && figure) return { kind: "figure", figure };
  const flag = FEED_FLAGS.find((f) => f === name);
  if (kind === "flag" && flag) return { kind: "flag", flag };
  return null;
}

/** The list with a figure's bounds set, or the figure dropped when neither bound is left. */
function withFigure(
  filters: FeedFilters,
  figure: FeedFigure,
  change: { min?: number | null; max?: number | null },
): FeedFilters {
  const held = filters.figures.find((f) => f.figure === figure);
  const next = {
    figure,
    min: change.min === undefined ? (held?.min ?? null) : change.min,
    max: change.max === undefined ? (held?.max ?? null) : change.max,
  };
  const others = filters.figures.filter((f) => f.figure !== figure);
  return {
    ...filters,
    figures:
      next.min === null && next.max === null ? others : [...others, next],
  };
}

/**
 * The builder: pick a field, then give it a range, a value from the library's own list or a flag
 * state. A range commits once typing pauses; a value or a flag state commits at the choice.
 */
function FilterBuilder({
  query,
  bounds,
}: {
  query: FeedQuery;
  bounds: Bounds;
}) {
  const { t } = useTranslation();
  const [field, setField] = useState<Field | null>(null);
  const { filters } = query;
  const set = (next: FeedFilters) => goFeed({ ...query, filters: next });
  const offered = bounds
    ? FEED_FIGURES.filter((f) => bounds.figures.some((b) => b.figure === f))
    : FEED_FIGURES;
  const options = [
    { value: "", label: t("connectPage.builder.choose") },
    ...offered.map((f) => ({
      value: fieldValue({ kind: "figure", figure: f }),
      label: t(FIGURE_LABELS[f]),
    })),
    { value: "sports", label: t("connectPage.builder.sport") },
    { value: "devices", label: t("connectPage.builder.device") },
    { value: "labels", label: t("connectPage.builder.label") },
    ...FEED_FLAGS.map((f) => ({
      value: fieldValue({ kind: "flag", flag: f }),
      label: t(FLAG_LABELS[f]),
    })),
  ];
  return (
    <div id="filter-builder">
      <Select
        label={t("connectPage.builder.field")}
        value={fieldValue(field)}
        options={options}
        onChange={(value) => setField(readField(value))}
      />
      {field?.kind === "figure" ? (
        <FigureBounds
          key={field.figure}
          figure={field.figure}
          filters={filters}
          bounds={bounds}
          onChange={set}
        />
      ) : null}
      {field?.kind === "sports" ||
      field?.kind === "devices" ||
      field?.kind === "labels" ? (
        <ValuePicker
          key={field.kind}
          kind={field.kind}
          filters={filters}
          facets={
            (field.kind === "sports"
              ? bounds?.sports
              : field.kind === "devices"
                ? bounds?.devices
                : bounds?.labels) ?? []
          }
          onChange={set}
        />
      ) : null}
      {field?.kind === "flag" ? (
        <Select
          key={field.flag}
          label={t("connectPage.builder.state", {
            name: t(FLAG_LABELS[field.flag]),
          })}
          value={flagState(filters, field.flag)}
          options={[
            { value: "", label: t("connectPage.builder.either") },
            { value: "1", label: t("connectPage.builder.yes") },
            { value: "0", label: t("connectPage.builder.no") },
          ]}
          onChange={(value) => set(withFlag(filters, field.flag, value))}
        />
      ) : null}
    </div>
  );
}

const flagState = (filters: FeedFilters, flag: FeedFlag): string => {
  const held = filters.flags.find((f) => f.flag === flag);
  return held ? (held.wanted ? "1" : "0") : "";
};

function withFlag(
  filters: FeedFilters,
  flag: FeedFlag,
  state: string,
): FeedFilters {
  const others = filters.flags.filter((f) => f.flag !== flag);
  return {
    ...filters,
    flags: state === "" ? others : [...others, { flag, wanted: state === "1" }],
  };
}

function FigureBounds({
  figure,
  filters,
  bounds,
  onChange,
}: {
  figure: FeedFigure;
  filters: FeedFilters;
  bounds: Bounds;
  onChange: (next: FeedFilters) => void;
}) {
  const { t } = useTranslation();
  const name = t(FIGURE_LABELS[figure]);
  const held = filters.figures.find((f) => f.figure === figure);
  const range = bounds?.figures.find((b) => b.figure === figure);
  return (
    <fieldset className="bound-pair">
      <legend>{name}</legend>
      <BoundField
        label={t("connectPage.builder.min", { name })}
        placeholder={boundPlaceholder(range?.min, 1)}
        value={held?.min ?? null}
        perUnit={1}
        signed
        onCommit={(min) => onChange(withFigure(filters, figure, { min }))}
      />
      <BoundField
        label={t("connectPage.builder.max", { name })}
        placeholder={boundPlaceholder(range?.max, 1)}
        value={held?.max ?? null}
        perUnit={1}
        signed
        onCommit={(max) => onChange(withFigure(filters, figure, { max }))}
      />
    </fieldset>
  );
}

/** The option that picks no label, which no label can spell: a control character. */
const NO_LABEL = "\u0000none";

function ValuePicker({
  kind,
  filters,
  facets,
  onChange,
}: {
  kind: "sports" | "devices" | "labels";
  filters: FeedFilters;
  facets: readonly { value: string; count: number }[];
  onChange: (next: FeedFilters) => void;
}) {
  const { t } = useTranslation();
  const held = filters[kind];
  const label = t(
    kind === "sports"
      ? "connectPage.builder.sport"
      : kind === "devices"
        ? "connectPage.builder.device"
        : "connectPage.builder.label",
  );
  // A label is also narrowed to none: the label flag, not wanted.
  const unlabelled = filters.flags.some(
    (f) => f.flag === "labelled" && !f.wanted,
  );
  return (
    <Select
      label={label}
      value=""
      options={[
        { value: "", label: t("connectPage.builder.choose") },
        ...(kind === "labels" && !unlabelled
          ? [{ value: NO_LABEL, label: t("connectPage.builder.noLabel") }]
          : []),
        ...facets
          .filter((facet) => !held.includes(facet.value))
          .map((facet) => ({
            value: facet.value,
            label: `${facet.value} (${facet.count})`,
          })),
      ]}
      onChange={(value) => {
        if (value === NO_LABEL) {
          onChange({
            ...filters,
            flags: [
              ...filters.flags.filter((f) => f.flag !== "labelled"),
              { flag: "labelled", wanted: false },
            ],
          });
        } else if (value !== "" && !held.includes(value))
          onChange({ ...filters, [kind]: [...held, value] });
      }}
    />
  );
}

/** One removable chip for every active filter, and Clear all, which leaves the period. */
function ActiveFilters({ query }: { query: FeedQuery }) {
  const { t } = useTranslation();
  const { filters } = query;
  if (noFilters(filters)) return null;
  const set = (next: FeedFilters) => goFeed({ ...query, filters: next });
  const chips: { key: string; text: string; remove: () => void }[] = [
    ...filters.figures.map((f) => {
      const name = t(FIGURE_LABELS[f.figure]);
      const text =
        f.min !== null && f.max !== null
          ? t("connectPage.builder.chipRange", { name, min: f.min, max: f.max })
          : f.min !== null
            ? t("connectPage.builder.chipMin", { name, min: f.min })
            : t("connectPage.builder.chipMax", { name, max: f.max });
      return {
        key: `figure:${f.figure}`,
        text,
        remove: () =>
          set({
            ...filters,
            figures: filters.figures.filter((g) => g.figure !== f.figure),
          }),
      };
    }),
    ...filters.sports.map((value) => ({
      key: `sport:${value}`,
      text: value,
      remove: () =>
        set({ ...filters, sports: filters.sports.filter((v) => v !== value) }),
    })),
    ...filters.devices.map((value) => ({
      key: `device:${value}`,
      text: value,
      remove: () =>
        set({
          ...filters,
          devices: filters.devices.filter((v) => v !== value),
        }),
    })),
    ...filters.labels.map((value) => ({
      key: `label:${value}`,
      text: value,
      remove: () =>
        set({ ...filters, labels: filters.labels.filter((v) => v !== value) }),
    })),
    ...filters.flags.map((f) => ({
      key: `flag:${f.flag}`,
      text: t(
        f.wanted
          ? "connectPage.builder.chipFlagOn"
          : "connectPage.builder.chipFlagOff",
        {
          name: t(FLAG_LABELS[f.flag]),
        },
      ),
      remove: () =>
        set({
          ...filters,
          flags: filters.flags.filter((g) => g.flag !== f.flag),
        }),
    })),
  ];
  return (
    <ChipGroup label={t("connectPage.builder.active")}>
      {chips.map((chip) => (
        <Button
          key={chip.key}
          size="sm"
          aria-label={t("connectPage.builder.remove", { filter: chip.text })}
          onClick={chip.remove}
        >
          {chip.text} ×
        </Button>
      ))}
      <Button
        size="sm"
        onClick={() =>
          goFeed({
            ...query,
            families: [],
            minDistance: null,
            maxDistance: null,
            minMovingTime: null,
            maxMovingTime: null,
            filters: NO_FILTERS,
          })
        }
      >
        {t("connectPage.builder.clearAll")}
      </Button>
    </ChipGroup>
  );
}

/** Reads the next page when clicked or when it scrolls into view. */
function MoreButton({ onMore }: { onMore: () => void }) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = anchor.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) onMore();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [onMore]);
  return (
    <div ref={anchor} id="feed-more">
      <Button variant="secondary" onClick={onMore}>
        {t("connectPage.library.loadMore")}
      </Button>
    </div>
  );
}

const cell = (card: Card, key: ColumnKey): string | null => {
  switch (key) {
    case "date":
      return card.startDateLocal
        ? dayTextOf(card.startDateLocal) || null
        : null;
    case "sport":
      return card.sportType ?? null;
    case "distance":
      return km(card.distance);
    case "time":
      return clock(card.movingTime);
    case "load":
      return card.trainingLoad == null
        ? null
        : String(Math.round(card.trainingLoad));
    case "climb":
      return card.elevationGain == null
        ? null
        : `${Math.round(card.elevationGain)} m`;
    case "hr":
      return card.avgHr == null ? null : String(Math.round(card.avgHr));
    case "power":
      return card.avgPower == null ? null : `${Math.round(card.avgPower)} W`;
    case "speed":
      return kmh(card.averageSpeed);
    case "maxHr":
      return card.maxHr == null ? null : String(Math.round(card.maxHr));
    case "np":
      return card.normalisedPower == null
        ? null
        : `${Math.round(card.normalisedPower)} W`;
    case "intensity":
      return card.intensity == null ? null : card.intensity.toFixed(2);
    case "cadence":
      return card.cadence == null
        ? null
        : `${Math.round(card.cadence)} ${card.cadenceUnit ?? ""}`.trim();
    case "calories":
      return card.calories == null
        ? null
        : `${Math.round(card.calories)} kcal`;
    case "temperature":
      return card.averageWeatherTemp == null
        ? null
        : `${Math.round(card.averageWeatherTemp)} °C`;
    case "elapsed":
      return clock(card.elapsedTime);
    case "effort":
      return card.effort == null ? null : String(Math.round(card.effort));
    case "feel":
      return card.feel == null ? null : String(Math.round(card.feel));
    default:
      return card.name;
  }
};

/**
 * One figure of the foot row: its sum in the column's unit, and beside it how many of the rows the
 * sum adds up when only some rows carry the figure. Nothing when no row carries it.
 */
function TotalFigure({
  figure,
  text,
}: {
  figure: FigureTotal | null | undefined;
  text: (sum: number) => string | null;
}) {
  const { t } = useTranslation();
  if (!figure) return null;
  const { partial } = figure;
  return (
    <>
      {text(figure.sum)}
      {partial ? (
        <span
          className="total-carried"
          title={t("connectPage.table.carriedTitle", partial)}
        >
          {" "}
          {t("connectPage.table.carried", partial)}
        </span>
      ) : null}
    </>
  );
}

type Figures = ReturnType<typeof totalsByColumn>;

/** The cells a totals row or a group head shows under the figure columns. */
function totalCells(figures: Partial<Figures> | undefined) {
  return {
    distance: <TotalFigure figure={figures?.distance} text={(sum) => km(sum)} />,
    time: <TotalFigure figure={figures?.time} text={(sum) => clock(sum)} />,
    climb: <TotalFigure figure={figures?.climb} text={(sum) => `${Math.round(sum)} m`} />,
    load: <TotalFigure figure={figures?.load} text={(sum) => String(Math.round(sum))} />,
  };
}

/** The window's width, followed as it is resized. */
function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

function FeedTable({
  rows: listed,
  matched,
  filter,
  highlights,
  query,
  onPreview,
  selected,
  onSelect,
}: {
  rows: Card[];
  matched: number | undefined;
  filter: FeedFilter;
  highlights: Readonly<Record<string, string[]>>;
  query: FeedQuery;
  onPreview: (id: string | null) => void;
  selected: readonly string[];
  onSelect: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const sportName = useSportName();
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(hover.current);
      onPreview(null);
    },
    [onPreview],
  );
  const bulk = useActivityBulkActions<Card>({
    idOf: (card) => card.id,
    nameOf: (card) => card.name,
    labelsOf: (card) => card.labels ?? [],
  });
  const queries = useQueries();
  const toast = useToast();
  // Every match is selected, so the foot reads the filter, not the rows named.
  const [wideAll, setWideAll] = useState(false);
  const asked = query.groupBy === "label";
  const labelTotals = useRead(
    "feed.labelTotals",
    asked ? feedLabelTotalsAsk(filter) : null,
  ).data;
  const heads = useMemo(() => labelGroups(labelTotals), [labelTotals]);
  // With no activity labelled under the filter there is nothing to group by: the flat table shows.
  const grouped = asked && (labelTotals === undefined || heads.length > 0);
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  const openHeads = useMemo(
    () => heads.filter((head) => openKeys.includes(head.key)),
    [heads, openKeys],
  );
  const groupRows = useGroupRows(filter, grouped ? openHeads : []);
  // The activities the selection reaches: the rows listed, and a group's whole match once its head
  // has selected it. An activity under two heads is one row.
  const [collected, setCollected] = useState<Card[]>([]);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const chosen = new Set(selected);
  const rows = useMemo(() => {
    if (!grouped) return listed;
    const seen = new Map<string, Card>();
    for (const card of [...openHeads.flatMap((head) => groupRows.rows[head.key] ?? []), ...collected])
      if (!seen.has(card.id)) seen.set(card.id, card);
    return [...seen.values()];
  }, [grouped, listed, openHeads, groupRows.rows, collected]);
  const named = rows.filter((row) => chosen.has(row.id)).map((row) => row.id);
  const scoped = named.length > 0 && !wideAll ? named : null;
  // Not held across asks: the figures and the foot's label must describe the same rows. A grouped
  // table's foot is the match's own total from the answer that gave the heads.
  const totals = useRead(
    "feed.totals",
    grouped && scoped === null ? null : feedTotalsAsk(filter, scoped),
  ).data;
  const footTotals = grouped && scoped === null ? labelTotals?.total : totals;
  const figures = footTotals === undefined ? undefined : totalsByColumn(footTotals);
  const filterKey = JSON.stringify(filter);
  const collect = async () => {
    try {
      return await collectMatching(queries, filter);
    } catch {
      toast(t("connectPage.table.matchingFailed"));
      return null;
    }
  };
  const fetchAgain = useFetchAgain<Card>((ids) => {
    // The rows that still fail stay selected, read fresh from the phone.
    void collectMatching(queries, filter)
      .then((cards) => onSelect(stillNeeding(cards, ids)))
      .catch(() => undefined);
  });
  // The shared list, with Fetch again ahead of the exports.
  const bulkActions = [...bulk.slice(0, 3), fetchAgain, ...bulk.slice(3)];
  // The palette and the keys offer what the bar offers, to the rows selected.
  const chosenRows = rows.filter((card) => selected.includes(card.id));
  const entries = selectionEntries(bulkActions, chosenRows, openAddress);
  usePageActionsRegistered(
    selectionPaletteActions(entries, chosenRows.length, (action, count) =>
      t("connectPage.selection.paletteEntry", { action, count }),
    ),
  );
  const keysSignature = entries.map((entry) => entry.id).join();
  const latestEntries = useRef(entries);
  useEffect(() => {
    latestEntries.current = entries;
  });
  useEffect(() => {
    if (keysSignature === "") return undefined;
    const off = registerShortcuts(selectionShortcuts(latestEntries.current));
    const onKey = (event: KeyboardEvent) => {
      const run = selectionKeyAction(
        latestEntries.current,
        {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          inField: inField(event.target as HTMLElement | null),
        },
        readShortcutsOn(),
      );
      if (run) {
        event.preventDefault();
        run();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      off();
    };
  }, [keysSignature]);
  const onShown = useCallback(
    (keys: string[]) => {
      const next = sameColumns(keys, viewportColumns()) ? null : (keys as ColumnKey[]);
      const held = query.columns;
      if (next === held || (next && held && sameColumns(next, held))) return;
      replaceRoute({
        screen: "activities",
        id: null,
        query: feedQuery({ ...query, columns: next }),
      });
    },
    [query],
  );
  const shownColumns = useMemo(
    () => ({ keys: query.columns, onShown }),
    [query.columns, onShown],
  );
  const hiddenByWidth = defaultHiddenColumns(useWindowWidth(), rootFontPx());
  const applySelection = (ids: string[]) => {
    onSelect(ids);
    const held = compareSet(ids).map((entry) => entry.id);
    goFeed(
      held.length >= 2
        ? { ...query, ids: held, id: query.id ?? held[0] ?? null }
        : { ...query, ids: [], id: query.id },
    );
  };
  // A head ticks its group's whole match, listed or not, and ticks again to let it go.
  const selectGroup = async (key: string) => {
    const head = heads.find((entry) => entry.key === key);
    if (!head) return;
    const now = new Set(selected);
    const held = picked[key] ?? [];
    if (held.length > 0 && held.every((id) => now.has(id))) {
      const drop = new Set(held);
      setPicked((previous) => ({ ...previous, [key]: [] }));
      applySelection(selected.filter((id) => !drop.has(id)));
      return;
    }
    try {
      const cards = await collectMatching(queries, groupFilter(filter, head.label));
      const ids = cards.map((card) => card.id);
      setCollected((previous) => [...previous, ...cards.filter((card) => !previous.some((p) => p.id === card.id))]);
      setPicked((previous) => ({ ...previous, [key]: ids }));
      applySelection([...new Set([...selected, ...ids])]);
    } catch {
      toast(t("connectPage.table.matchingFailed"));
    }
  };
  const groupsProp = grouped
    ? {
        heads: heads.map(
          (head): RowGroup<Card> => ({
            key: head.key,
            name: head.label ?? t("connectPage.table.unlabelled"),
            label: head.label ?? t("connectPage.table.unlabelled"),
            count: head.totals.count,
            totals: totalCells(totalsByColumn(head.totals)),
            open: openKeys.includes(head.key),
            rows: groupRows.rows[head.key] ?? [],
            selected:
              (picked[head.key] ?? []).length > 0 &&
              (picked[head.key] ?? []).every((id) => chosen.has(id)),
          }),
        ),
        onToggle: (key: string, open: boolean) =>
          setOpenKeys((previous) =>
            open ? [...previous.filter((k) => k !== key), key] : previous.filter((k) => k !== key),
          ),
        onSelect: (key: string) => void selectGroup(key),
        selectLabel: (name: string) => t("connectPage.table.selectGroup", { name }),
        toggleLabel: (name: string, open: boolean) =>
          t(open ? "connectPage.table.closeGroup" : "connectPage.table.openGroup", { name }),
      }
    : undefined;
  const columns: Column<Card>[] = COLUMNS.map((column) => ({
    key: column.key,
    defaultHidden: hiddenByWidth.includes(column.key),
    header: t(column.label),
    numeric: column.numeric,
    sortable: FEED_SORTABLE.includes(column.key),
    clip: column.key === "name",
    primary: column.key === "name",
    ...(column.key === "name"
      ? { cellProps: (card: Card) => ({ title: card.name }) }
      : {}),
    cell: (card: Card) => {
      if (column.key === "name") {
        return (
          <span className="feed-title">
            <span className="name">{card.name}</span>
            {needsAttention(card) ? (
              <span
                className="feed-attention"
                data-attention=""
                title={attentionOf(card, t) ?? undefined}
              >
                <Badge tone="warning">{t("connectPage.attention.mark")}</Badge>
              </span>
            ) : null}
            {highlights[card.id]?.length ? (
              <span className="feed-badges">
                {(highlights[card.id] ?? []).map((label, at) => (
                  <Badge key={at}>{label}</Badge>
                ))}
              </span>
            ) : null}
          </span>
        );
      }
      if (column.key === "sport") {
        if (!card.sportType) return null;
        return (
          <span className="feed-sport">
            <span
              className="sport-dot"
              data-sport={sportMark(card.sportType).family}
              aria-hidden="true"
            />
            {sportName(card.sportType)}
          </span>
        );
      }
      return cell(card, column.key);
    },
  }));
  return (
    <div id="feed-scroll" className="feed-table">
      <DataTable
        label={t("connectPage.library.activities")}
        tableId="feed"
        shownColumns={shownColumns}
        exportName={tableFileName("activities")}
        labels={labels}
        bar="selection"
        foot={
          scoped !== null
            ? t("connectPage.table.selected", { count: scoped.length })
            : matched === undefined
              ? undefined
              : t("connectPage.library.count", { count: matched })
        }
        totals={totalCells(figures)}
        dense
        rowAction="preview"
        selectable
        bulkActions={bulkActions}
        {...(grouped
          ? {}
          : {
              matching: { count: matched, scope: filterKey, collect, onWide: setWideAll },
            })}
        {...(groupsProp ? { groups: groupsProp } : {})}
        rowActions={(card) => [
          {
            id: "edit",
            label: t("connectPage.activity.edit"),
            onSelect: () =>
              go({ screen: "activity", id: card.id, query: [["edit", "1"]] }),
          },
        ]}
        rowName={(card) => card.name}
        href={(card) => `#/activity/${encodeURIComponent(card.id)}`}
        columns={columns}
        rows={rows}
        rowKey={(card) => card.id}
        sort={{
          key: feedOrder(query.sort).column,
          direction: feedOrder(query.sort).dir,
        }}
        onSort={(key) =>
          goFeed({ ...query, sort: nextFeedSort(query.sort, key as ColumnKey) })
        }
        onRowHover={(card) => {
          clearTimeout(hover.current);
          onPreview(null);
          if (card)
            hover.current = setTimeout(
              () => onPreview(card.id),
              PREVIEW_DELAY_MS,
            );
        }}
        selectedKey={query.id ?? null}
        selectedKeys={selected}
        onActiveChange={(card) =>
          replaceRoute({
            screen: "activities",
            id: null,
            query: feedQuery({ ...query, id: card.id, ids: [] }),
          })
        }
        onSelectionChange={(chosen) => applySelection(chosen.map((card) => card.id))}
      />
      {grouped && groupRows.more ? <MoreButton onMore={groupRows.loadMore} /> : null}
    </div>
  );
}
