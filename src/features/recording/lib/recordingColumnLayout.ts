/**
 * How the live recording screen's top region shares its height.
 *
 * The bottom slot (the controls, or the unlock track while locked) sits
 * outside the region and is laid out first, so it is never the part a short
 * window loses. Inside the region the head (header, banners, guide) keeps its
 * natural height. A GPS map takes what is left, down to zero, but never more
 * than `MAP_MAX_SHARE` of the region, and a collapsed map takes
 * `COLLAPSED_MAP_HEIGHT`. The tile rows share the rest and never drop below
 * `tileRowMin`. An indoor ride has no map, so the rows share the whole region.
 * When the head and the minimum rows alone overflow the region, as in a small
 * split-screen pane or at a large text size, the region scrolls and the map
 * stays mounted at zero height.
 */

/** The largest share of the region a GPS map takes. */
const MAP_MAX_SHARE = 0.4;

/** The height of a collapsed GPS map, in dp. */
const COLLAPSED_MAP_HEIGHT = 96;

/** Tiles to a row at the default text size. */
export const TILE_COLUMNS = 2;

/** The least height of a tile row, in dp. */
export const TILE_ROW_MIN = 80;

/** The layout a recording screen takes: a GPS map, or indoors with none. */
export type TileMode = 'gps' | 'indoor';

/** The layout for a recording mode: only GPS has a map, every other mode lays out indoors. */
export function tileModeOf(mode: string): TileMode {
  return mode === 'gps' ? 'gps' : 'indoor';
}

interface RecordingColumnInput {
  /** Height of the region above the bottom slot. */
  regionHeight: number;
  /** Height of the head above the map: header, banners and guide. */
  headHeight: number;
  /** Rows of tiles to lay out. */
  tileRows: number;
  /** The least height a tile row takes. */
  tileRowMin: number;
  mode: TileMode;
  /** The athlete's collapse choice for the map in this mode. */
  mapCollapsed: boolean;
}

interface RecordingColumnLayout {
  mapHeight: number;
  /** The height of each tile row. */
  tileRowHeight: number;
  scrolls: boolean;
}

export function recordingColumnLayout({
  regionHeight,
  headHeight,
  tileRows,
  tileRowMin,
  mode,
  mapCollapsed,
}: RecordingColumnInput): RecordingColumnLayout {
  const left = regionHeight - headHeight - tileRows * tileRowMin;
  if (left < 0) return { mapHeight: 0, tileRowHeight: tileRowMin, scrolls: true };

  const wanted =
    mode === 'indoor'
      ? 0
      : mapCollapsed
        ? COLLAPSED_MAP_HEIGHT
        : Math.floor(MAP_MAX_SHARE * regionHeight);
  const mapHeight = Math.min(wanted, left);
  const tileRowHeight =
    tileRows > 0
      ? Math.max(tileRowMin, Math.floor((regionHeight - headHeight - mapHeight) / tileRows))
      : tileRowMin;
  return { mapHeight, tileRowHeight, scrolls: false };
}
