import { recordingColumnLayout } from '@/features/recording/lib/recordingColumnLayout';

const HEAD = 99;
const TILE_ROWS = 2;
const TILE_ROW_MIN = 80;

function layout(regionHeight: number, mode: 'gps' | 'indoor' = 'gps', mapCollapsed = false) {
  return recordingColumnLayout({
    regionHeight,
    headHeight: HEAD,
    tileRows: TILE_ROWS,
    tileRowMin: TILE_ROW_MIN,
    mode,
    mapCollapsed,
  });
}

it('caps the map at 40 % of the region and gives the rest to the tile rows', () => {
  expect(layout(691)).toEqual({ mapHeight: 276, tileRowHeight: 158, scrolls: false });
});

it('collapses the map to its strip and gives the rows the rest', () => {
  expect(layout(691, 'gps', true)).toEqual({ mapHeight: 96, tileRowHeight: 248, scrolls: false });
});

it('gives an indoor ride no map and shares the region among the rows', () => {
  expect(layout(691, 'indoor')).toEqual({ mapHeight: 0, tileRowHeight: 296, scrolls: false });
});

it('ignores the collapse choice indoors', () => {
  expect(layout(691, 'indoor', true)).toEqual(layout(691, 'indoor'));
});

it('gives the map what a half-screen split pane has left after the head and the minimum rows', () => {
  expect(layout(390)).toEqual({ mapHeight: 131, tileRowHeight: 80, scrolls: false });
});

it('keeps the map at zero, the rows at their minimum, and scrolls when the region is too short', () => {
  expect(layout(240)).toEqual({ mapHeight: 0, tileRowHeight: 80, scrolls: true });
});

it('does not give a collapsed map more than the region has left', () => {
  expect(layout(300, 'gps', true)).toEqual({ mapHeight: 41, tileRowHeight: 80, scrolls: false });
});

it('neither scrolls nor keeps a map when the head and minimum rows exactly fill the region', () => {
  expect(layout(HEAD + TILE_ROWS * TILE_ROW_MIN)).toEqual({
    mapHeight: 0,
    tileRowHeight: 80,
    scrolls: false,
  });
});

it('keeps the map at zero and scrolls before anything is measured but the head', () => {
  expect(layout(0)).toEqual({ mapHeight: 0, tileRowHeight: 80, scrolls: true });
});
