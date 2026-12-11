// `#/map`: the global map. The heatmap is the engine's own tiles, the route and
// section lines are GeoJSON the engine writes, and the activities, counts and
// empty reasons are the phone's map read. The map fills the page, and its
// controls float over it: one panel at the top left holds the filters and the
// activity list, and opens a selection in place; the layer controls sit at the
// top right, the legend at the bottom left and the timeline along the bottom.
// The filters, the selection, the panel, the range and the viewport live in the
// hash, and a row and its mark on the map light each other.

import { localWallClockToEpochSeconds } from "@/shared/time/startDate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ParseKeys } from "i18next";

import type { MapSurfaceSpec } from "@/features/maps/lib/htmlBuilders/mapSurface";
import { EMPTY_FEATURE_COLLECTION } from "@/features/maps/lib/coordinates";
import {
  routePalette,
  routePaletteExpression,
  sectionPalette,
} from "@/theme/colors";
import { colourIndexExpression } from "@/theme/palette";

import { ReadError, type QueryClient } from "../query";
import type { Methods } from "../schema";
import { ReadNotice } from "../shell/StatePanes";
import { useRead as useQueryRead } from "../useRead";
import {
  formatOrder,
  go as navigate,
  parse,
  parseOrder,
  type Ordering,
  type Route,
  write,
} from "../router";
import { isDarkScheme } from "../appearance";
import { newSectionAtRoute } from "../sectionsList";
import { clock, dayText, dayTextOf, km } from "../format";
import { useSportName } from "../names";
import { Preview } from "../ObjectPreview";
import { SelectionCard } from "../SelectionCard";
import type { PreviewKind } from "../previewReads";
import { sportMark } from "../preview";
import { SportGlyph } from "../SportGlyph";
import { useTableLabels } from "../tableLabels";
import { nextOrder, orderRows, sortProp } from "../tableOrder";
import { boundsOf } from "../period";
import { sportFamilyColours } from "../theme";
import {
  Badge,
  Button,
  IconButton,
  ContextMenu,
  DataTable,
  FilterRow,
  ListFilter,
  SegmentedControl,
  SplitPane,
  type Column,
} from "../ui";
import { PeriodPicker } from "../ui/PeriodPicker";
import { LIST_PANE_PROPS } from "../ui/listPane";
import { MapLayersPanel } from "./MapControls";
import { MapPane } from "./MapPane";
import { MapTimeline } from "./MapTimeline";
import { compareColoursOn } from "./activityLayers";
import { compareColour } from "../compare";
import { useActivityBulkActions } from "../useActivityBulkActions";
import type { PickedFeature } from "./hit";
import {
  activityRows,
  groupRows,
  kindOptions,
  underPointAsk,
  type UnderPointActivity,
  type UnderPointAnswer,
  type UnderPointGroup,
  type UnderPointKind,
} from "./underPoint";
import { baseForScheme, pagePalette, toneOf, type PageBase } from "./style";
import {
  ACTIVITY_LIST,
  BANDS,
  COLOURINGS,
  LAYERS,
  LISTS,
  DAY_SECONDS,
  bandLabel,
  boundsOfFeatures,
  fullTrackIds,
  selectionBounds,
  familyChipOn,
  familyName,
  inView,
  isMetricSetting,
  isoDay,
  mapQuery,
  monthMarks,
  pointSelection,
  readMapQuery,
  recencyAge,
  selectionRef,
  activitiesHash,
  keepKnown,
  trackedIds,
  sportFamilyOf,
  timelineDay,
  timelineIndex,
  toggleFamily,
  within,
  type Box,
  type Colouring,
  type Layer,
  type LineFeature,
  type ListKind,
  type MapActivity,
  type MapState,
  type Viewport,
} from "./view";

type Screen = Methods["map.screen"]["result"];
type Activity = Screen["screen"]["activities"][number];

const WORLD_ZOOM = 2;

/** What a fit keeps clear of: the panels and floating boxes drawn over the map. */
const overlays = () =>
  Array.from(
    document.querySelectorAll("#map-screen .map-panel, #map-screen .map-float"),
  );
/** The heatmap is drawn from zoom 1; the map does not go out past it. */
const MIN_ZOOM = 1;
const HEATMAP_TILE_PX = 512;
const HEATMAP_MAX_ZOOM = 17;
/** How often the pass's progress is read while the map is open. */
const PROGRESS_POLL_MS = 5000;
/** How long typing pauses before the search is asked of the phone. */
const SEARCH_PAUSE_MS = 250;
/** What the marks that are not under the pointer are drawn at while one is. */
const DIMMED_OPACITY = 0.25;

/** What the spec is built from besides the base. */
export type SpecInput = {
  methods: readonly string[];
  layers: readonly Layer[];
  heatmapVersion: number;
  routesVersion: number | null;
  sectionsVersion: number | null;
  starts: unknown;
  colouring?: Colouring;
  /** Whether a mark is under the pointer, so the others are drawn faint. */
  dim?: boolean;
  /** The activity whose track is drawn, or null for none. */
  track?: string | null;
  /**
   * The filtered lines: the map's filters as the phone is asked, the stamp that moves when what
   * they read changes, and how many activities the filters keep.
   */
  tracks?: { ask: object; stamp: number | string; count: number } | null;
  /** The chosen activities whose tracks draw, each in the compare colour of its place. */
  chosen?: readonly string[];
  /**
   * The filtered activities drawn as full tracks in place of the tracks layer's coarse lines,
   * newest first. Only a drawn tracks layer hands over to them.
   */
  fullTracks?: readonly string[];
};

/** The most lines the phone draws for one filter; a filter that keeps more draws none. */
export const TRACKS_CAP = 2000;

/** The spec for a base and what the phone lists. A layer that is off stays mounted, hidden. */
export function mapSpec(base: PageBase, input: SpecInput): MapSurfaceSpec {
  const palette = pagePalette(base);
  const sources: MapSurfaceSpec["sources"] = {};
  const layers: MapSurfaceSpec["layers"] = [];
  const interactiveLayers: string[] = [];
  const on = (layer: Layer) => input.layers.includes(layer);
  const lit = ["case", ["boolean", ["feature-state", "highlighted"], false]];
  const faint = input.dim ? DIMMED_OPACITY : 1;
  if (input.methods.includes("heatmap.tile")) {
    sources.heatmap = {
      kind: "raster",
      tiles: [`veloq://heatmap-${base}/{z}/{x}/{y}?v=${input.heatmapVersion}`],
      tileSize: HEATMAP_TILE_PX,
      minzoom: MIN_ZOOM,
      maxzoom: HEATMAP_MAX_ZOOM,
    };
    layers.push({
      id: "heatmap",
      type: "raster",
      source: "heatmap",
      layout: {},
      visible: on("heatmap"),
    });
  }
  if (input.methods.includes("geo.tracks")) {
    // Mounted whether or not the layer is on or the filter fits: an empty collection draws nothing.
    const wanted = on("tracks") && input.tracks && input.tracks.count <= TRACKS_CAP;
    const full =
      wanted && input.methods.includes("geo.track") ? (input.fullTracks ?? []) : [];
    sources.tracks = {
      kind: "geojson",
      data:
        wanted && input.tracks
          ? `veloq://geo/tracks/${encodeURIComponent(
              JSON.stringify({ ...input.tracks.ask, limit: TRACKS_CAP }),
            )}?v=${input.tracks.stamp}`
          : EMPTY_FEATURE_COLLECTION,
    };
    layers.push({
      id: "tracks",
      type: "line",
      source: "tracks",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.route,
        "line-width": 3,
        "line-opacity": [...lit, 1, faint],
      },
      visible: on("tracks") && full.length === 0,
    });
    interactiveLayers.push("tracks");
    for (const id of full) {
      sources[`tracks-full-${id}`] = {
        kind: "geojson",
        data: `veloq://geo/track/${encodeURIComponent(id)}`,
      };
      layers.push({
        id: `tracks-full-${id}`,
        type: "line",
        source: `tracks-full-${id}`,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": palette.route,
          "line-width": 3,
          "line-opacity": [...lit, 1, faint],
        },
        visible: true,
      });
    }
  }
  if (input.methods.includes("geo.sections")) {
    sources.sections = {
      kind: "geojson",
      data: `veloq://geo/sections/all?v=${input.sectionsVersion ?? 0}`,
    };
    layers.push({
      id: "sections",
      type: "line",
      source: "sections",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": colourIndexExpression(sectionPalette, [
          "get",
          "colorIndex",
        ]),
        "line-width": [...lit, 6, 4],
        "line-opacity": [...lit, 1, faint],
      },
      visible: on("sections"),
    });
    interactiveLayers.push("sections");
  }
  if (input.methods.includes("geo.routeLines")) {
    sources.routes = {
      kind: "geojson",
      data: `veloq://geo/route-lines/all?v=${input.routesVersion ?? 0}`,
    };
    layers.push({
      id: "routes",
      type: "line",
      source: "routes",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": routePaletteExpression(),
        "line-width": [...lit, 5, 3],
        "line-opacity": [...lit, 1, faint],
      },
      visible: on("routes"),
    });
    interactiveLayers.push("routes");
  }
  if (input.methods.includes("geo.track")) {
    // Mounted whether or not an activity is focused: an empty collection draws nothing.
    sources.track = {
      kind: "geojson",
      data: input.track
        ? `veloq://geo/track/${encodeURIComponent(input.track)}`
        : EMPTY_FEATURE_COLLECTION,
    };
    layers.push({
      id: "track",
      type: "line",
      source: "track",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": palette.route, "line-width": 4 },
      visible: on("starts"),
    });
  }
  if (input.methods.includes("geo.track")) {
    const colours = compareColoursOn(base);
    (input.chosen ?? []).forEach((id, at) => {
      const source = `chosen-${id}`;
      sources[source] = {
        kind: "geojson",
        data: `veloq://geo/track/${encodeURIComponent(id)}`,
      };
      layers.push({
        id: source,
        type: "line",
        source,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": colours[compareColour(at)] ?? palette.route,
          "line-width": 3,
        },
        visible: on("starts"),
      });
    });
  }
  sources.starts = { kind: "geojson", data: input.starts as never };
  layers.push({
    id: "starts",
    type: "circle",
    source: "starts",
    paint: {
      "circle-radius": [...lit, 7, 4],
      "circle-color":
        input.colouring === "recency"
          ? [
              "interpolate",
              ["linear"],
              ["get", "age"],
              0,
              palette.heat[4],
              0.25,
              palette.heat[3],
              0.5,
              palette.heat[2],
              0.75,
              palette.heat[1],
              1,
              palette.heat[0],
            ]
          : ["get", "colour"],
      "circle-stroke-color": palette.casing,
      "circle-stroke-width": 1,
      "circle-opacity": [...lit, 1, faint],
      "circle-stroke-opacity": [...lit, 1, faint],
    },
    visible: on("starts"),
  });
  interactiveLayers.unshift("starts");
  return { sources, layers, interactiveLayers };
}

/** The colour a sport type's marker takes: its family's, on the base's ground. */
export function sportColour(sportType: string, base: PageBase): string {
  return sportFamilyColours[toneOf(base)][sportFamilyOf(sportType)][0];
}

/**
 * The start of each activity that has one, as the points layer draws them. Each
 * carries the colour of its sport and its age, so the layer can paint by either.
 */
export function startPoints(
  activities: readonly Activity[],
  base: PageBase = "light",
  now: number = Math.floor(Date.now() / 1000),
) {
  return {
    type: "FeatureCollection",
    features: activities
      .filter((a) => a.startLat !== null && a.startLng !== null)
      .map((a) => ({
        type: "Feature",
        id: a.activityId,
        properties: {
          id: a.activityId,
          colour: sportColour(a.sportType, base),
          age: recencyAge(a.date, now),
        },
        geometry: { type: "Point", coordinates: [a.startLng, a.startLat] },
      })),
  };
}

/** The window the state asks of the phone, in epoch seconds. */
export function windowFor(
  state: Pick<MapState, "range">,
  now: Date,
): { startDate: number; endDate: number } {
  const { oldestTs, newestTs } = boundsOf(state.range, now);
  return {
    startDate: oldestTs ?? 0,
    endDate: newestTs ?? localWallClockToEpochSeconds(now) + DAY_SECONDS,
  };
}

function parseLines(text: string): LineFeature[] {
  try {
    const parsed = JSON.parse(text) as { features?: LineFeature[] };
    return parsed.features ?? [];
  } catch {
    return [];
  }
}

/** One read of the query layer, null until it answers and when the phone does not list it. */
function useMapRead<T>(
  method: keyof Methods,
  params: object,
  listed: boolean,
): T | null {
  const read = useQueryRead(method, listed ? (params as never) : null);
  return (read.data as T | undefined) ?? null;
}

type Row = {
  id: string;
  text: string;
  /** What the engine wrote on the line: metres, attempts, and the newest attempt in epoch seconds. */
  distance: number | null;
  attempts: number | null;
  lastDate: number | null;
};

const numberOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const ACTIVITY_COLUMNS = ["date", "name", "sport", "distance"] as const;
type ActivityColumn = (typeof ACTIVITY_COLUMNS)[number];
const ACTIVITY_ORDER: Ordering<ActivityColumn> = {
  column: "date",
  descending: true,
};

export function MapScreen({
  queries,
  methods,
  route,
}: {
  queries: QueryClient;
  methods: readonly string[];
  route: Route;
}) {
  const { t, i18n } = useTranslation();
  const sportName = useSportName();
  const bulk = useActivityBulkActions<Activity>({
    idOf: (a) => a.activityId,
    nameOf: (a) => a.name,
    past: "refuse",
  });
  const state = useMemo(() => readMapQuery(route), [route]);
  const base: PageBase = state.base ?? baseForScheme(isDarkScheme());
  const [hovered, setHovered] = useState<string | null>(null);
  const [view, setView] = useState<Box | null>(null);
  const [zoom, setZoom] = useState<number | null>(state.view?.zoom ?? null);
  const [box, setBox] = useState<Box | null>(null);
  const [needle, setNeedle] = useState(state.needle);
  const [heatmapVersion, setHeatmapVersion] = useState(0);
  // The box the camera is asked to frame; each request carries a number of its own, so asking for
  // the same box again frames it again and nothing else does.
  const [frame, setFrame] = useState<{ bounds: Box; seq: number } | null>(null);
  const frames = useRef(0);
  const setFit = useCallback((bounds: Box | null) => {
    frames.current += 1;
    setFrame(bounds ? { bounds, seq: frames.current } : null);
  }, []);
  // The selection the camera has been put on, so that a data refresh never moves it again.
  const framedFor = useRef<string | null>(null);
  // The camera the address held when the page opened; the map moves it from there.
  const [opening] = useState<Viewport | null>(state.view);
  const cameraNow = useRef<Viewport | null>(state.view);
  const hoverFromMap = useRef(false);
  // Whether the mark lit came from the map, which is what shows the hover card.
  const [hoverIsMap, setHoverIsMap] = useState(false);

  const listsSettings = methods.includes("settings.get");
  const listsMapScreen = methods.includes("map.screen");
  const listsRouteLines = methods.includes("geo.routeLines");
  const listsSections = methods.includes("geo.sections");
  const listsProgress = methods.includes("heatmap.progress");
  const listsTrack = methods.includes("geo.track");
  const listsUnderPoint = methods.includes("heatmap.underPoint");
  const units = useMapRead<Methods["settings.get"]["result"]>(
    "settings.get",
    { keys: ["veloq-resolved-unit-system"] },
    listsSettings,
  );
  const metric = isMetricSetting(
    units?.values.find((v) => v.value !== null)?.value,
  );

  /** The address for a state, carrying the camera as it is now. */
  const commit = useCallback((next: MapState) => {
    navigate({
      screen: "map",
      id: null,
      query: mapQuery({ ...next, view: cameraNow.current ?? next.view }),
    });
  }, []);
  // Two changes made by one click, a row chosen and a row selected, must both reach the address.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);
  const change = (next: Partial<MapState>) => {
    latest.current = { ...latest.current, ...next };
    commit(latest.current);
  };

  // The read is keyed by value, and the screen is empty while a new read loads. A scrub of the
  // timeline must not ask again, or the handles would reset under the pointer, so the window
  // moves only with the range and not with each hash write.
  const { range, sports, band } = state;
  const readWindow = useMemo(() => windowFor({ range }, new Date()), [range]);
  const ask = useMemo(
    () => ({
      ...readWindow,
      sportTypes: sports,
      distanceBand: band,
      isMetric: metric,
      nameNeedle: state.needle,
    }),
    [readWindow, sports, band, state.needle, metric],
  );
  const screen = useMapRead<Screen>("map.screen", ask, listsMapScreen);
  const routeLines = useMapRead<Methods["geo.routeLines"]["result"]>(
    "geo.routeLines",
    { generation: screen?.routeGeneration ?? null },
    listsRouteLines,
  );
  const sectionLines = useMapRead<Methods["geo.sections"]["result"]>(
    "geo.sections",
    { stamp: screen?.sectionStamp ?? null },
    listsSections,
  );

  // The tiles are drawn while the pass runs, so the source is asked again as
  // its progress moves and once more when it stops.
  const lastProgress = useRef("");
  useEffect(() => {
    if (!listsProgress) return undefined;
    const poll = () =>
      queries
        .ask("heatmap.progress", {})
        .then((result) => {
          const { processed, total } =
            result as Methods["heatmap.progress"]["result"];
          const key = `${processed}/${total}`;
          if (lastProgress.current !== "" && key !== lastProgress.current) {
            setHeatmapVersion((version) => version + 1);
          }
          lastProgress.current = key;
        })
        .catch(() => undefined);
    void poll();
    const timer = setInterval(poll, PROGRESS_POLL_MS);
    return () => clearInterval(timer);
  }, [queries, listsProgress]);

  // The search is asked of the phone once typing pauses.
  useEffect(() => {
    if (needle === state.needle) return undefined;
    const timer = setTimeout(
      () => commit({ ...state, needle }),
      SEARCH_PAUSE_MS,
    );
    return () => clearTimeout(timer);
  }, [needle, state, commit]);
  // A search the hash changes under the field (back, a link) replaces the draft.
  const [seenNeedle, setSeenNeedle] = useState(state.needle);
  if (seenNeedle !== state.needle) {
    setSeenNeedle(state.needle);
    setNeedle(state.needle);
  }

  const everyActivity = useMemo<Activity[]>(
    () => screen?.screen.activities ?? [],
    [screen],
  );
  // The chosen ids the loaded list holds; until it loads the address's set stands.
  const chosen = useMemo(
    () => keepKnown(state.chosen, screen ? everyActivity : null),
    [state.chosen, screen, everyActivity],
  );
  const activities = useMemo(
    () => within(everyActivity, state.since, state.until),
    [everyActivity, state.since, state.until],
  );
  const routes = useMemo(
    () => parseLines(routeLines?.text ?? ""),
    [routeLines],
  );
  const sections = useMemo(
    () => parseLines(sectionLines?.text ?? ""),
    [sectionLines],
  );
  const held = useMemo(() => {
    const area = box ?? view;
    const all = { activities: activities as MapActivity[], routes, sections };
    return area ? inView(area, all) : all;
  }, [activities, routes, sections, view, box]);

  const starts = useMemo(
    () => startPoints(activities, base),
    [activities, base],
  );
  const selection = selectionRef(state.selected);
  const selectedId =
    selection && selection.kind !== "point" ? selection.id : null;
  // What lies under a clicked point is the engine's answer at the camera's whole zoom; a phone
  // that does not offer it leaves the point selected with no list.
  const [underKind, setUnderKind] = useState<UnderPointKind>("all");
  // The zoom the camera was at when the point was clicked, so panning afterwards asks nothing new.
  const [clickZoom, setClickZoom] = useState<{
    selected: string;
    zoom: number;
  } | null>(null);
  const pointAsk =
    selection?.kind === "point"
      ? underPointAsk(
          selection.at,
          clickZoom?.selected === state.selected
            ? clickZoom.zoom
            : (state.view?.zoom ?? WORLD_ZOOM),
        )
      : null;
  const underPoint = useMapRead<UnderPointAnswer>(
    "heatmap.underPoint",
    pointAsk ?? {},
    listsUnderPoint && pointAsk !== null,
  );
  const focused = useMemo(() => {
    const isActivity = (id: string | null) =>
      id !== null && everyActivity.some((a) => a.activityId === id);
    if (isActivity(hovered)) return hovered;
    return selection?.kind === "activity" ? selection.id : null;
  }, [hovered, selection, everyActivity]);
  const fullTracks = useMemo(
    () => fullTrackIds(everyActivity, view, zoom),
    [everyActivity, view, zoom],
  );
  const tracksStamp = `${screen?.routeGeneration ?? 0}-${everyActivity.length}`;
  const tracked = useMemo(() => trackedIds(chosen), [chosen]);
  const spec = useMemo(
    () =>
      mapSpec(base, {
        methods,
        layers: state.layers,
        heatmapVersion,
        routesVersion: screen?.routeGeneration ?? null,
        sectionsVersion: screen?.sectionStamp ?? null,
        starts,
        colouring: state.colour,
        dim: hovered !== null,
        track: listsTrack ? focused : null,
        tracks: { ask, stamp: tracksStamp, count: everyActivity.length },
        chosen: tracked,
        fullTracks,
      }),
    [
      base,
      methods,
      state.layers,
      state.colour,
      heatmapVersion,
      screen?.routeGeneration,
      screen?.sectionStamp,
      starts,
      hovered,
      listsTrack,
      focused,
      ask,
      tracksStamp,
      everyActivity.length,
      tracked,
      fullTracks,
    ],
  );
  const camera = useMemo(
    () =>
      frame
        ? { bounds: frame.bounds, seq: frame.seq }
        : opening
          ? {
              center: opening.center as unknown as maplibregl.LngLat,
              zoom: opening.zoom,
            }
          : { center: [0, 0] as maplibregl.LngLat, zoom: WORLD_ZOOM },
    [frame, opening],
  );
  // A selection that arrives with the address (a reload, a link, back) is framed once what it
  // names has loaded, unless the address also carries a camera. A pick from a list frames itself.
  useEffect(() => {
    if (!state.selected) {
      framedFor.current = null;
      return;
    }
    if (framedFor.current === state.selected) return;
    if (opening) {
      framedFor.current = state.selected;
      return;
    }
    const bounds = selectionBounds(
      state.selected,
      everyActivity,
      routes,
      sections,
    );
    if (!bounds) return;
    framedFor.current = state.selected;
    setFit(bounds);
  }, [state.selected, opening, everyActivity, routes, sections, setFit]);
  const highlighted = useMemo(
    () => [
      ...new Set(
        [hovered, selectedId].filter((id): id is string => id !== null),
      ),
    ],
    [hovered, selectedId],
  );

  // A mark lit from the map brings its row into the list.
  useEffect(() => {
    if (hovered === null || !hoverFromMap.current) return;
    const tableId =
      state.list === "activities" ? ACTIVITY_LIST : `map-${state.list}`;
    document
      .getElementById(`${tableId}-row-${hovered}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [hovered, state.list]);
  const hoverFrom = (from: "map" | "list") => (id: string | null) => {
    hoverFromMap.current = from === "map";
    setHoverIsMap(from === "map");
    setHovered(id);
  };

  const layerLabel = (layer: Layer) => {
    switch (layer) {
      case "heatmap":
        return t("maps.layerHeatmap");
      case "routes":
        return t("maps.layerRoutes");
      case "sections":
        return t("maps.layerSections");
      case "tracks":
        return t("maps.layerTracks");
      default:
        return t("maps.layerActivities");
    }
  };
  const toggle = <T,>(list: readonly T[], item: T) =>
    list.includes(item)
      ? list.filter((held) => held !== item)
      : [...list, item];
  const fitAll = () => setFit(boundsOfFeatures([], activities) ?? null);
  const clearArea = () => {
    if (chosen.length > 0) change({ chosen: [] });
    else if (box) setBox(null);
    else if (state.selected) change({ selected: null });
  };
  /** A row picked in the list: selected, and the map brought to what it names. */
  const pick = (
    selected: string,
    shown: readonly MapActivity[],
    lines: readonly LineFeature[] = [],
  ) => {
    const bounds = boundsOfFeatures(lines, shown);
    if (bounds) setFit(bounds);
    framedFor.current = selected;
    change({ selected });
  };
  const pickLine = (id: string) => {
    const kind = state.list === "routes" ? "route" : "section";
    const line = (kind === "route" ? routes : sections).find(
      (each) => each.id === id,
    );
    pick(`${kind}:${id}`, [], line ? [line] : []);
  };
  const onBox = (next: Box) => {
    setBox(next);
    setFit(next);
  };
  const kindOf = (feature: PickedFeature): "activity" | "route" | "section" =>
    feature.layerId === "starts"
      ? "activity"
      : feature.layerId === "tracks"
        ? "activity"
        : feature.layerId === "routes"
          ? "route"
          : "section";
  const onClick = (feature: PickedFeature) => {
    if (feature.id === null) return;
    change({ selected: `${kindOf(feature)}:${feature.id}` });
  };
  // A double click, or Enter on the pinned selection, opens the page of what it is on.
  const onOpen = (feature: PickedFeature) => {
    if (feature.id === null) return;
    navigate({ screen: kindOf(feature), id: feature.id, query: [] });
  };
  // The feature a right-click landed on, whose menu offers what a click and a double-click do.
  const [menuFeature, setMenuFeature] = useState<PickedFeature | null>(null);
  const menuItems = (() => {
    const feature = menuFeature;
    if (feature === null || feature.id === null) return [];
    const to: Route = { screen: kindOf(feature), id: feature.id, query: [] };
    return [
      {
        id: "open",
        label: t("connectPage.table.rowOpen"),
        onSelect: () => navigate(to),
      },
      {
        id: "copyLink",
        label: t("connectPage.table.rowCopyLink"),
        onSelect: () =>
          void navigator.clipboard?.writeText(
            new URL(write(to), globalThis.location.href).href,
          ),
      },
    ];
  })();
  const onEnter = () => {
    if (selection && selection.kind !== "point") {
      navigate({ screen: selection.kind, id: selection.id, query: [] });
    }
  };
  // The camera is kept in the address as it moves, without a history entry of its own.
  // It writes onto the address as it is now rather than onto the state last rendered, since a
  // move ends in the same turn as a click that has just changed the address.
  const onCamera = (next: Viewport) => {
    cameraNow.current = next;
    setZoom(next.zoom);
    const current = parse(location.hash);
    if (current.screen !== "map") return;
    history.replaceState(
      null,
      "",
      `${location.pathname}${location.search}${hashOf(readMapQuery(current), next)}`,
    );
  };
  // A click on empty map lets go of what is held. What lies under a point is asked from the
  // right-click menu, so a stray click never swaps the selection for a list.
  const onPoint = () => {
    if (state.selected) change({ selected: null });
  };
  const askAt = useRef<[number, number] | null>(null);
  const onAsk = (at: [number, number] | null) => {
    askAt.current = at;
  };
  const whatIsHere = () => {
    const at = askAt.current;
    if (!at) return;
    const selected = pointSelection(at);
    setClickZoom({ selected, zoom: cameraNow.current?.zoom ?? WORLD_ZOOM });
    change({ selected });
  };

  const lineName = useCallback(
    (line: LineFeature, kind: "route" | "section") =>
      kind === "section"
        ? ((line.properties.name as string | null) ?? line.id)
        : t("maps.underPointRoute", {
            number: String(line.properties.number ?? line.id),
          }),
    [t],
  );
  const hoveredKind = useMemo<PreviewKind | null>(() => {
    if (hovered === null) return null;
    if (sections.some((line) => line.id === hovered)) return "section";
    if (routes.some((line) => line.id === hovered)) return "route";
    return everyActivity.some((a) => a.activityId === hovered)
      ? "activity"
      : null;
  }, [hovered, sections, routes, everyActivity]);
  const hoveredText = useMemo(() => {
    if (hovered === null) return "";
    const section = sections.find((line) => line.id === hovered);
    if (section) return lineName(section, "section");
    const found = routes.find((line) => line.id === hovered);
    if (found) return lineName(found, "route");
    return everyActivity.find((a) => a.activityId === hovered)?.name ?? "";
  }, [hovered, sections, routes, everyActivity, lineName]);

  // The card is named by what it holds, so it never shares a landmark name with the list pane.
  const selectionLabel = useMemo(() => {
    if (!selection) return "";
    if (selection.kind === "point") {
      return `${selection.at[1].toFixed(4)}, ${selection.at[0].toFixed(4)}`;
    }
    if (selection.kind === "section") {
      const line = sections.find((held) => held.id === selection.id);
      if (line) return lineName(line, "section");
    }
    if (selection.kind === "route") {
      const line = routes.find((held) => held.id === selection.id);
      if (line) return lineName(line, "route");
    }
    return (
      everyActivity.find((a) => a.activityId === selection.id)?.name ??
      selection.id
    );
  }, [selection, sections, routes, everyActivity, lineName]);

  const reason = screen?.screen.emptyReason ?? null;
  const unmapped = screen?.screen.unmapped;

  const bandOptions = BANDS.map((band) => ({
    value: band,
    label:
      band === "all" ? t("mapScreen.distanceAny") : bandLabel(band, metric),
  }));
  const available = screen?.screen.availableSportTypes ?? [];
  const familyCounts = (screen?.screen.categoryCounts ?? []).filter(
    (entry) => entry.count > 0,
  );
  const labels = useTableLabels();
  const nameColumns: Column<Row>[] = [
    {
      key: "name",
      header: t("connectPage.columns.name"),
      clip: true,
      cell: (row) => row.text,
    },
    {
      key: "distance",
      header: t("connectPage.columns.distance"),
      numeric: true,
      cell: (row) => (row.distance === null ? "" : km(row.distance)),
    },
    {
      key: "attempts",
      header: t("connectPage.routes.traversals"),
      numeric: true,
      cell: (row) => (row.attempts === null ? "" : String(row.attempts)),
    },
    {
      key: "last",
      header: t("connectPage.workouts.colLastDone"),
      cell: (row) => (row.lastDate === null ? "" : dayText(row.lastDate)),
    },
  ];
  const order = parseOrder(state.sort, ACTIVITY_COLUMNS, ACTIVITY_ORDER);
  const activityRows = orderRows(
    held.activities.map((a) => a as unknown as Activity),
    order,
    (a, column) =>
      column === "name"
        ? a.name
        : column === "date"
          ? a.date
          : column === "sport"
            ? a.sportType
            : a.distance,
  );
  const activityColumns: Column<Activity>[] = [
    {
      key: "date",
      header: t("connectPage.columns.date"),
      sortable: true,
      cell: (a) => dayText(a.date),
    },
    {
      key: "name",
      header: t("connectPage.columns.name"),
      sortable: true,
      clip: true,
      cell: (a) => a.name,
    },
    {
      key: "sport",
      header: (
        <span className="map-visually-hidden">
          {t("connectPage.columns.sport")}
        </span>
      ),
      label: t("connectPage.columns.sport"),
      sortable: true,
      cell: (a) => (
        <SportGlyph
          family={sportMark(a.sportType).family}
          label={sportName(a.sportType)}
        />
      ),
    },
    {
      key: "distance",
      header: t("connectPage.columns.distance"),
      numeric: true,
      sortable: true,
      cell: (a) => km(a.distance),
    },
  ];
  const rowsOf = (
    lines: readonly LineFeature[],
    kind: "route" | "section",
  ): Row[] =>
    lines.map((line) => ({
      id: line.id,
      text: lineName(line, kind),
      distance: numberOf(line.properties.distanceMeters),
      attempts: numberOf(line.properties.visitCount),
      lastDate: numberOf(line.properties.lastDate),
    }));
  const litProps = (id: string) => ({
    "data-lit": id === hovered || undefined,
  });
  const counts: Record<ListKind, number> = {
    activities: held.activities.length,
    routes: held.routes.length,
    sections: held.sections.length,
  };
  const listLabel = (list: ListKind) =>
    list === "activities"
      ? t("maps.layerActivities")
      : list === "routes"
        ? t("maps.layerRoutes")
        : t("maps.layerSections");

  // The timeline runs over the days the listed activities span.
  const days = useMemo(() => {
    if (everyActivity.length === 0) return null;
    const dates = everyActivity.map((a) => a.date);
    return { first: Math.min(...dates), last: Math.max(...dates) };
  }, [everyActivity]);
  const dayCount = days
    ? Math.max(1, timelineIndex(days.first, isoDay(days.last)))
    : 1;
  const dayIndex = (day: string | null, otherwise: number) =>
    days && day
      ? Math.min(dayCount, Math.max(0, timelineIndex(days.first, day)))
      : otherwise;
  const sinceAt = dayIndex(state.since, 0);
  const untilAt = Math.max(sinceAt, dayIndex(state.until, dayCount));
  const dayAt = (index: number) => (days ? timelineDay(days.first, index) : "");
  const marks = useMemo(
    () =>
      days
        ? monthMarks(
            days.first,
            days.last,
            everyActivity.map((a) => a.date),
          )
        : [],
    [days, everyActivity],
  );
  const scrub = (since: number, until: number) => {
    if (!days) return;
    replaceHash({
      ...state,
      since: since <= 0 ? null : dayAt(since),
      until: until >= dayCount ? null : dayAt(until),
      view: cameraNow.current ?? state.view,
    });
  };

  const foldButton = (
    <IconButton
      id="map-panel-fold"
      icon="chevron-left"
      label={t("mapScreen.panelFold")}
      onClick={() => change({ panel: false })}
    />
  );
  const blocked =
    !screen && listsMapScreen ? "loading" : reason ? "reason" : null;

  // The activity list's filters: the shared filter row, with the distance band under More
  // filters. The routes and sections lists take none, since the search names activities.
  const activityFilters = (
    <FilterRow
      label={t("connectPage.filter.activities")}
      compact
      search={
        <ListFilter
          label={t("connectPage.filter.activities")}
          clearLabel={t("connectPage.filter.clear")}
          landmark={false}
          value={needle}
          onChange={setNeedle}
        />
      }
      period={
        <PeriodPicker
          value={state.range}
          onChange={(range) =>
            change({
              range:
                range.kind === "preset" && range.id === "allTime"
                  ? null
                  : range,
              since: null,
              until: null,
            })
          }
        />
      }
      families={{
        label: t("connectPage.library.sportLabel"),
        chips: familyCounts.map(({ family, count }) => {
          const name = familyName(family);
          return {
            key: family,
            label: t(`connectPage.families.${family}` as ParseKeys),
            count,
            selected: familyChipOn(state.sports, name, available),
            onToggle: () =>
              change({ sports: toggleFamily(state.sports, name, available) }),
          };
        }),
      }}
      more={{
        label: t("connectPage.library.bounds"),
        trigger: t("connectPage.library.addFilter"),
        content: (
          <SegmentedControl
            label={t("connectPage.columns.distance")}
            value={state.band}
            options={bandOptions}
            onChange={(band) => change({ band })}
          />
        ),
      }}
    />
  );
  const listViews = (
    <>
      <SegmentedControl
        hideLabel
        fill
        label={t("mapScreen.listSwitch")}
        value={state.list}
        options={LISTS.map((list) => ({
          value: list,
          label: `${listLabel(list)} ${counts[list]}`,
        }))}
        onChange={(list) => change({ list })}
      />
      {foldButton}
    </>
  );
  const activitySummary = (
    <span id="map-summary">
      {t("mapScreen.activitySummary", {
        count: screen?.screen.activityCount ?? 0,
        mapped: held.activities.length,
      })}
      {unmapped && unmapped.withoutGps > 0
        ? ` · ${t("mapScreen.unmappedWithoutGps", { count: unmapped.withoutGps })}`
        : ""}
      {unmapped && unmapped.downloading > 0
        ? ` · ${t("mapScreen.unmappedDownloading", { count: unmapped.downloading })}`
        : ""}
    </span>
  );

  return (
    <section id="map-screen">
      <SplitPane
        label={listLabel(state.list)}
        storageKey="connect.map.listWidth"
        {...LIST_PANE_PROPS}
        fill
        stackBelow={1100}
        collapsed={!state.panel}
        first={
          state.panel ? (
            <aside
              id="map-list"
              className="map-panel"
              aria-label={listLabel(state.list)}
            >
              <div className="map-list-table">
                {state.list === "activities" ? (
                  <DataTable
                    label={t("maps.layerActivities")}
                    tableId={ACTIVITY_LIST}
                    labels={labels}
                    header={{
                      className: "map-list-head",
                      filter: activityFilters,
                      views: listViews,
                      count: activitySummary,
                    }}
                    columns={activityColumns}
                    rows={activityRows}
                    rowKey={(a) => a.activityId}
                    href={(a) =>
                      `#/activity/${encodeURIComponent(a.activityId)}`
                    }
                    sort={sortProp(order)}
                    onSort={(key) =>
                      change({
                        sort: formatOrder(
                          nextOrder(
                            order,
                            key as ActivityColumn,
                            key === "date" || key === "distance",
                          ),
                          ACTIVITY_ORDER,
                        ),
                      })
                    }
                    rowProps={(a) => litProps(a.activityId)}
                    selectable
                    rowName={(a) => a.name}
                    {...(chosen.length > 0 ? { selectedKeys: chosen } : {})}
                    bulkActions={[
                      ...bulk,
                      {
                        key: "openInActivities",
                        label: t("connectPage.explore.openInActivities"),
                        href: () => activitiesHash(state),
                      },
                    ]}
                    onSelectionChange={(rows) =>
                      change({ chosen: rows.map((a) => a.activityId) })
                    }
                    selectedKey={selectedId}
                    onRowHover={(a) =>
                      hoverFrom("list")(a ? a.activityId : null)
                    }
                    onRowClick={(a) =>
                      pick(`activity:${a.activityId}`, [
                        a as unknown as MapActivity,
                      ])
                    }
                    onOpen={(a) =>
                      pick(`activity:${a.activityId}`, [
                        a as unknown as MapActivity,
                      ])
                    }
                  />
                ) : (
                  <DataTable
                    label={listLabel(state.list)}
                    tableId={`map-${state.list}`}
                    labels={labels}
                    header={{ className: "map-list-head", views: listViews, count: "" }}
                    columns={nameColumns}
                    rows={rowsOf(
                      state.list === "routes" ? held.routes : held.sections,
                      state.list === "routes" ? "route" : "section",
                    )}
                    rowKey={(row) => row.id}
                    rowProps={(row) => litProps(row.id)}
                    selectedKey={selectedId}
                    onRowHover={(row) => hoverFrom("list")(row ? row.id : null)}
                    onRowClick={(row) => pickLine(row.id)}
                    onOpen={(row) => pickLine(row.id)}
                  />
                )}
              </div>
            </aside>
          ) : null
        }
        second={
          <div id="map-stage">
            {!state.panel ? (
              <div className="map-float map-chip">
                <Button
                  id="map-chip"
                  size="sm"
                  variant="ghost"
                  onClick={() => change({ panel: true })}
                >
                  {listLabel(state.list)}
                  <Badge>{String(counts[state.list])}</Badge>
                </Button>
              </div>
            ) : null}
            {!listsMapScreen && !listsRouteLines && !listsSections ? (
              <div id="map-unsupported" className="map-float">
                <ReadNotice
                  error={new ReadError("unsupported", "map.screen")}
                  subject={t("connectPage.read.subject.map")}
                  onRetry={() => undefined}
                />
              </div>
            ) : null}
            <ContextMenu
              bare
              label={
                menuFeature !== null && menuFeature.id !== null
                  ? t("connectPage.table.rowMenu")
                  : t("maps.whatIsHere")
              }
              items={
                menuFeature !== null && menuFeature.id !== null
                  ? menuItems
                  : [
                      {
                        id: "whatIsHere",
                        label: t("maps.whatIsHere"),
                        onSelect: whatIsHere,
                      },
                    ]
              }
              when={() =>
                (menuFeature !== null && menuFeature.id !== null) ||
                (state.layers.includes("heatmap") && askAt.current !== null)
              }
            >
              <MapPane
                label={t("connectPage.screens.map")}
                base={base}
                terrain={state.terrain}
                spec={spec}
                camera={camera}
                overlays={overlays}
                minZoom={MIN_ZOOM}
                highlightedIds={highlighted}
                queries={queries}
                onHover={hoverFrom("map")}
                onClick={onClick}
                onContextMenu={setMenuFeature}
                onOpen={onOpen}
                onEnter={onEnter}
                onPoint={onPoint}
                onAsk={onAsk}
                onCamera={onCamera}
                onView={setView}
                onBox={onBox}
                onEscape={clearArea}
                onFit={fitAll}
              />
            </ContextMenu>
            <output id="map-hover" aria-live="polite">
              {hoveredText}
            </output>
            {hoveredKind &&
            hovered !== null &&
            hoverIsMap &&
            hovered !== selectedId ? (
              <aside
                id="map-hover-card"
                className="map-panel"
                aria-label={hoveredText}
              >
                <Preview kind={hoveredKind} id={hovered} compact />
              </aside>
            ) : null}
            {blocked ? (
              <div id="map-overlay" role="status">
                {blocked === "loading" ? (
                  <p id="map-loading">{t("mapScreen.loadingHeatmap")}</p>
                ) : reason ? (
                  <EmptyReason
                    reason={reason}
                    onClear={() =>
                      change({ range: null, sports: [], band: "all" })
                    }
                  />
                ) : null}
              </div>
            ) : null}

            <MapLayersPanel
              base={base}
              onBase={(choice) => change({ base: choice })}
              terrain={state.terrain}
              onTerrain={(terrain) => change({ terrain })}
              show={LAYERS.map((layer) => ({
                id: layer,
                label: layerLabel(layer),
                swatch:
                  layer === "starts" && state.colour === "sport"
                    ? sportSwatch(base)
                    : swatch(layer, pagePalette(base)),
                on: state.layers.includes(layer),
                onToggle: () => change({ layers: toggle(state.layers, layer) }),
              }))}
              colour={
                <SegmentedControl
                  hideLabel
                  fill
                  label={t("maps.layerActivities")}
                  value={state.colour}
                  options={COLOURINGS.map((colouring) => ({
                    value: colouring,
                    label:
                      colouring === "sport"
                        ? t("connectPage.columns.sport")
                        : t("maps.keyRecencyAxis"),
                  }))}
                  onChange={(colour) => change({ colour })}
                />
              }
              after={
                box ? (
                  <div className="map-actions">
                    {activityRows.length > 0 ? (
                      <Button
                        size="sm"
                        onClick={() =>
                          change({
                            chosen: activityRows.map((a) => a.activityId),
                          })
                        }
                      >
                        {t("mapScreen.chooseAll", { n: activityRows.length })}
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => setBox(null)}>
                      {t("mapScreen.emptyClearFilters")}
                    </Button>
                  </div>
                ) : null
              }
            />

            {state.layers.includes("tracks") &&
            methods.includes("geo.tracks") &&
            everyActivity.length > TRACKS_CAP ? (
              <p id="map-tracks-notice" className="map-float" role="status">
                {t("maps.tracksOverCap", {
                  kept: everyActivity.length,
                  cap: TRACKS_CAP,
                })}
              </p>
            ) : null}

            <div id="map-bottom">
              <div
                id="map-legend"
                className="map-float"
                role="group"
                aria-label={t("maps.layerActivities")}
              >
                <ul id="map-key" aria-label={t("mapScreen.keyLabel")}>
                  {state.colour === "sport" ? (
                    familyCounts.map(({ family }) => {
                      const name = familyName(family);
                      return (
                        <li key={family}>
                          <span
                            className="map-dot"
                            style={{
                              background:
                                sportFamilyColours[toneOf(base)][name][0],
                            }}
                            aria-hidden="true"
                          />
                          {t(`connectPage.families.${family}` as ParseKeys)}
                        </li>
                      );
                    })
                  ) : (
                    <li className="map-ramp">
                      <span
                        className="map-ramp-bar"
                        style={{ background: ramp(pagePalette(base)) }}
                        aria-hidden="true"
                      />
                      <span className="map-ramp-ends">
                        <span>{t("maps.keyRecent")}</span>
                        <span>{t("maps.keyYearOrMore")}</span>
                      </span>
                    </li>
                  )}
                </ul>
              </div>
            </div>
            <div id="map-timeline" className="map-float">
              <MapTimeline
                label={`${t("mapScreen.timelineFrom")} – ${t("mapScreen.timelineTo")}`}
                thumbLabels={[
                  t("mapScreen.timelineFrom"),
                  t("mapScreen.timelineTo"),
                ]}
                dayCount={dayCount}
                since={sinceAt}
                until={untilAt}
                dayAt={dayAt}
                marks={marks}
                locale={i18n.language}
                disabled={!days}
                onScrub={scrub}
              />
              <output id="map-timeline-day">
                {days
                  ? `${dayTextOf(dayAt(sinceAt))} – ${dayTextOf(dayAt(untilAt))}`
                  : ""}
              </output>
            </div>
            {selection ? (
              <SelectionCard
                id="map-selection"
                label={selectionLabel}
                {...(selection.kind === "point"
                  ? {}
                  : { open: { screen: selection.kind, id: selection.id } })}
                onClose={() => change({ selected: null })}
              >
                {selection.kind === "point" ? (
                  <>
                    <h2>
                      {t("mapScreen.underPoint")}
                      {underPoint ? (
                        <Badge>{String(underPoint.total)}</Badge>
                      ) : null}
                    </h2>
                    <UnderPointList
                      answer={underPoint}
                      kind={underKind}
                      onKind={setUnderKind}
                      labels={labels}
                      onHover={(id) => hoverFrom("list")(id)}
                      onActivity={(id) =>
                        change({ selected: `activity:${id}` })
                      }
                      newSection={
                        pointAsk
                          ? (id) =>
                              navigate(
                                newSectionAtRoute(
                                  id,
                                  [pointAsk.longitude, pointAsk.latitude],
                                  pointAsk.zoom,
                                ),
                              )
                          : undefined
                      }
                    />
                  </>
                ) : (
                  <Preview kind={selection.kind} id={selection.id} />
                )}
              </SelectionCard>
            ) : null}
          </div>
        }
      />
    </section>
  );
}

type Palette = ReturnType<typeof pagePalette>;

/** The fill a layer's legend entry shows. */
function swatch(layer: Layer, palette: Palette): string {
  switch (layer) {
    case "heatmap":
      return ramp(palette);
    case "routes":
      return routePalette[0];
    case "sections":
      return sectionPalette[0];
    case "tracks":
      return palette.route;
    default:
      return palette.start;
  }
}

/** The sport colours the activity lines are drawn in, side by side. */
const sportSwatch = (base: PageBase) =>
  `linear-gradient(to right, ${Object.values(sportFamilyColours[toneOf(base)])
    .map((colours) => colours[0])
    .join(", ")})`;

/** The age colour's ramp, newest first. */
const ramp = (palette: Palette) =>
  `linear-gradient(to right, ${[...palette.heat].reverse().join(", ")})`;

/** The hash a state and camera write. */
function hashOf(state: MapState, camera: Viewport): string {
  return write({
    screen: "map",
    id: null,
    query: mapQuery({ ...state, view: camera }),
  });
}

/** Writes the state to the address in place, and tells the page the address moved. */
function replaceHash(state: MapState) {
  history.replaceState(
    null,
    "",
    `${location.pathname}${location.search}${write({ screen: "map", id: null, query: mapQuery(state) })}`,
  );
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Why the map draws nothing, in the phone's own words. */
function EmptyReason({
  reason,
  onClear,
}: {
  reason: NonNullable<Screen["screen"]["emptyReason"]>;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  if (reason === "noActivities") {
    return (
      <div id="map-empty">
        <h2>{t("mapScreen.emptyNoActivities")}</h2>
        <p>{t("mapScreen.emptyNoActivitiesHint")}</p>
      </div>
    );
  }
  if ("filtered" in reason) {
    return (
      <div id="map-empty">
        <h2>{t("mapScreen.emptyFiltered")}</h2>
        <p>
          {t("mapScreen.emptyFilteredHint", { count: reason.filtered.mapped })}
        </p>
        <Button size="sm" onClick={onClear}>
          {t("mapScreen.emptyClearFilters")}
        </Button>
      </div>
    );
  }
  if ("tracksPending" in reason) {
    return (
      <div id="map-empty">
        <h2>{t("mapScreen.emptyTracksPending")}</h2>
        <p>
          {t("mapScreen.emptyTracksPendingHint", {
            count: reason.tracksPending.pending,
          })}
        </p>
      </div>
    );
  }
  return (
    <div id="map-empty">
      <h2>{t("mapScreen.emptyNoGps")}</h2>
      <p>{t("mapScreen.emptyNoGpsHint")}</p>
    </div>
  );
}

/** What a click on the heatmap lists: the engine's groups, then its activities, as the kind filter says. */
function UnderPointList({
  answer,
  kind,
  onKind,
  labels,
  onHover,
  onActivity,
  newSection,
}: {
  answer: UnderPointAnswer | null;
  kind: UnderPointKind;
  onKind: (kind: UnderPointKind) => void;
  labels: ReturnType<typeof useTableLabels>;
  onHover: (id: string | null) => void;
  onActivity: (id: string) => void;
  /** Opens a ride's create panel framed on the clicked point; absent when there is no point. */
  newSection?: ((id: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  if (!answer) return null;
  const options = kindOptions(answer);
  const shown: UnderPointKind = options.some((option) => option.kind === kind)
    ? kind
    : "all";
  const kindLabel: Record<UnderPointKind, string> = {
    all: t("connectPage.library.all"),
    routes: t("maps.layerRoutes"),
    sections: t("maps.layerSections"),
    activities: t("maps.layerActivities"),
  };
  const groups = groupRows(answer, shown);
  const activities =
    shown === "routes" || shown === "sections" ? [] : activityRows(answer);
  const groupName = (group: UnderPointGroup) =>
    group.name ??
    (group.kind === "route"
      ? t("maps.underPointRoute", {
          number: String(group.number ?? group.id ?? ""),
        })
      : t("sectionHistory.pairUnnamed"));
  return (
    <>
      {options.length > 0 ? (
        <SegmentedControl
          hideLabel
          id="map-under-kind"
          label={t("mapScreen.underPointKind")}
          value={shown}
          options={options.map((option) => ({
            value: option.kind,
            label: `${kindLabel[option.kind]} ${option.count}`,
          }))}
          onChange={onKind}
        />
      ) : null}
      {groups.length > 0 ? (
        <DataTable
          label={t("maps.layerRoutes")}
          labels={labels}
          columns={[
            {
              key: "name",
              header: t("connectPage.columns.name"),
              clip: true,
              cell: (g: UnderPointGroup) => groupName(g),
            },
            {
              key: "sport",
              header: t("connectPage.columns.sport"),
              cell: (g: UnderPointGroup) =>
                g.sportTypes.map((sport) => sportName(sport)).join(", "),
            },
            {
              key: "count",
              header: t("maps.layerActivities"),
              numeric: true,
              cell: (g: UnderPointGroup) => String(g.count),
            },
            {
              key: "distance",
              header: t("connectPage.columns.distance"),
              numeric: true,
              cell: (g: UnderPointGroup) => km(g.distanceM),
            },
            {
              key: "passes",
              header: t("connectPage.routes.traversals"),
              numeric: true,
              cell: (g: UnderPointGroup) => String(g.passes),
            },
            {
              key: "best",
              header: t("connectPage.routes.bestTime"),
              numeric: true,
              cell: (g: UnderPointGroup) =>
                g.bestTime === null ? "" : clock(g.bestTime),
            },
            {
              key: "last",
              header: t("connectPage.workouts.colLastDone"),
              cell: (g: UnderPointGroup) =>
                g.lastDate === null ? "" : dayText(g.lastDate),
            },
          ]}
          rows={groups}
          rowKey={(g) => `${g.kind}:${g.id ?? ""}`}
          onRowClick={(g) =>
            g.id === null
              ? undefined
              : navigate({
                  screen: g.kind as "route" | "section",
                  id: g.id,
                  query: [],
                })
          }
        />
      ) : null}
      {activities.length > 0 ? (
        <DataTable
          label={t("maps.layerActivities")}
          labels={labels}
          columns={[
            {
              key: "date",
              header: t("connectPage.columns.date"),
              cell: (a: UnderPointActivity) => dayText(a.date),
            },
            {
              key: "name",
              header: t("connectPage.columns.name"),
              clip: true,
              cell: (a: UnderPointActivity) => a.name,
            },
            {
              key: "distance",
              header: t("connectPage.columns.distance"),
              numeric: true,
              cell: (a: UnderPointActivity) => km(a.distance),
            },
            {
              key: "time",
              header: t("connectPage.columns.time"),
              numeric: true,
              cell: (a: UnderPointActivity) => clock(a.duration),
            },
          ]}
          rows={activities}
          rowKey={(a) => a.id}
          onRowHover={(a) => onHover(a ? a.id : null)}
          onRowClick={(a) => onActivity(a.id)}
          {...(newSection
            ? {
                rowActions: (a: UnderPointActivity) => [
                  {
                    id: "new-section-here",
                    label: t("mapScreen.newSectionHere"),
                    onSelect: () => newSection(a.id),
                  },
                ],
              }
            : {})}
          rowName={(a) => a.name}
        />
      ) : null}
    </>
  );
}
