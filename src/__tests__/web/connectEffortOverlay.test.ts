/**
 * Scenario: a section's or a route's page draws the chosen laps' streams over the line's distance,
 * with the line's elevation profile behind them, from what `section.series` answered.
 *
 * Expected behaviour: the ask names at most ten laps and every series at once; each answered lap
 * becomes one line in the colour its activity has in the laps table; a lap the read could not
 * project, or that holds no such stream, is named with its reason rather than drawn; a lap ridden
 * the other way is turned to run from the far end, so every lap and the profile share the line's
 * axis; the profile is the backdrop only when the read has one; the grade becomes runs of three
 * bands, under 2 %, 2 to 6 % and over 6 %.
 */

import { compareSet } from '../../../web/connect/compare';
import {
  gradeRuns,
  overlayLaps,
  SERIES_KEYS,
  overlayOf,
  seriesAsk,
  seriesOf,
  type ChosenLap,
} from '../../../web/connect/effortOverlay';
import type { Methods } from '../../../web/connect/schema';
import {
  boundsOfFootprint,
  footprintLine,
  withFootprint,
} from '../../../web/connect/map/overlayLayers';
import { encodeTrack, singles } from '../__shared__/connectDemoBase';

type Read = Methods['section.series']['result'];

const lap = (activityId: string, startIndex = 0, name = activityId): ChosenLap => ({
  activityId,
  startIndex,
  name,
});

const answered = (
  activityId: string,
  startIndex: number,
  streams: Partial<Record<'speed' | 'heartRate' | 'power' | 'cadence' | 'timeGap', number[]>>,
  direction = 'same'
): Read['laps'][number] => ({
  activityId,
  startIndex,
  direction,
  speed: streams.speed ? singles(streams.speed) : null,
  heartRate: streams.heartRate ? singles(streams.heartRate) : null,
  power: streams.power ? singles(streams.power) : null,
  cadence: streams.cadence ? singles(streams.cadence) : null,
  timeGap: streams.timeGap ? singles(streams.timeGap) : null,
});

const READ: Read = {
  gridStepM: 10,
  lengthM: 25,
  profile: { elevationM: singles([100, 102, 106]), gradePercent: singles([1, 6, -12]) },
  laps: [
    answered('ride-a', 4, { speed: [5, 6, NaN], heartRate: [120, 125, 130] }),
    answered('ride-b', 0, { speed: [4, 4.5, 5] }),
  ],
  missing: [{ activityId: 'ride-c', startIndex: 9, reason: 'noTimeStream' }],
};

const CHOSEN = [
  lap('ride-a', 4, 'Morning'),
  lap('ride-b', 0, 'Evening'),
  lap('ride-c', 9, 'Night'),
];

describe('the effort overlay ask', () => {
  it('names the chosen laps and every series, so switching series asks nothing more', () => {
    expect(seriesAsk('section-1', 'Ride', CHOSEN)).toEqual({
      id: 'section-1',
      sportType: 'Ride',
      laps: [
        { activityId: 'ride-a', startIndex: 4 },
        { activityId: 'ride-b', startIndex: 0 },
        { activityId: 'ride-c', startIndex: 9 },
      ],
      series: ['speed', 'heartRate', 'power', 'cadence', 'timeGap'],
    });
  });

  vaultIt('asks for the first ten of eleven chosen laps, and nothing with none chosen', () => {
    const eleven = Array.from({ length: 11 }, (_, at) => lap(`ride-${at}`, at));
    expect(seriesAsk('section-1', null, eleven)?.laps).toHaveLength(10);
    expect(seriesAsk('section-1', null, eleven)?.laps.map((entry) => entry.activityId)).toEqual(
      eleven.slice(0, 10).map((entry) => entry.activityId)
    );
    expect(seriesAsk('section-1', null, [])).toBeNull();
  });

  it('reads the series from the address, speed when it names none it knows', () => {
    expect(seriesOf('power')).toBe('power');
    expect(seriesOf(null)).toBe('speed');
    expect(seriesOf('altitude')).toBe('speed');
  });

  it('puts the time gap on key 5, answered from the read like the other series', () => {
    expect(seriesOf('timeGap')).toBe('timeGap');
    expect(SERIES_KEYS.timeGap).toBe('5');
    const read: Read = {
      ...READ,
      laps: [
        answered('ride-a', 4, { timeGap: [0, 0, 0] }),
        answered('ride-b', 0, { timeGap: [0, 2.5, 7] }),
      ],
    };
    const overlay = overlayOf(read, overlayLaps(CHOSEN.slice(0, 2)), 'timeGap');
    expect(overlay.lines.map((line) => line.values)).toEqual([
      [0, 0, 0],
      [0, 2.5, 7],
    ]);
  });
});

describe('the effort overlay chart input', () => {
  it('holds a line for each answered lap in the colour the table gives its activity, and the missing lap with its reason', () => {
    const laps = overlayLaps(CHOSEN);
    const overlay = overlayOf(READ, laps, 'speed');
    const table = compareSet(['ride-a', 'ride-b', 'ride-c']);
    expect(overlay.lines.map((line) => [line.activityId, line.colour])).toEqual([
      ['ride-a', table[0]?.colour],
      ['ride-b', table[1]?.colour],
    ]);
    expect(overlay.lines[0]?.values).toEqual([5, 6, null]);
    expect(overlay.metres).toEqual([0, 10, 20]);
    expect(overlay.missing).toEqual([
      { activityId: 'ride-c', startIndex: 9, name: 'Night', reason: 'noTimeStream' },
    ]);
  });

  it('names a lap with no such stream rather than drawing it, and keeps its other series', () => {
    const laps = overlayLaps(CHOSEN.slice(0, 2));
    const heart = overlayOf(READ, laps, 'heartRate');
    expect(heart.lines.map((line) => line.activityId)).toEqual(['ride-a']);
    expect(heart.missing).toEqual([
      { activityId: 'ride-b', startIndex: 0, name: 'Evening', reason: 'noStream' },
    ]);
    expect(overlayOf(READ, laps, 'speed').missing).toEqual([]);
  });

  it('colours two laps of one activity alike, as the table and the map colour that activity', () => {
    const laps = overlayLaps([lap('ride-a', 4), lap('ride-a', 40), lap('ride-b', 0)]);
    expect(laps.map((entry) => entry.colour)).toEqual(['line-0', 'line-0', 'line-1']);
  });

  it('draws the profile as the backdrop with its grade, on the grid the laps use', () => {
    const overlay = overlayOf(READ, overlayLaps(CHOSEN), 'speed');
    expect(overlay.backdrop).toEqual({
      metres: [0, 10, 20],
      elevation: [100, 102, 106],
      grade: [1, 6, -12],
    });
  });

  vaultIt('draws no backdrop when the read has no profile', () => {
    const overlay = overlayOf({ ...READ, profile: null }, overlayLaps(CHOSEN), 'speed');
    expect(overlay.backdrop).toBeNull();
    expect(overlay.lines).toHaveLength(2);
  });

  it('turns a reverse lap to run from the far end, so every lap is on the axis of the line', () => {
    const reverse: Read = {
      ...READ,
      laps: [
        answered('ride-a', 4, { speed: [5, 6, 7] }),
        answered('ride-b', 0, { speed: [4, 8, 9] }, 'reverse'),
      ],
      missing: [],
    };
    const overlay = overlayOf(reverse, overlayLaps(CHOSEN.slice(0, 2)), 'speed');
    expect(overlay.lines.map((line) => line.values)).toEqual([
      [5, 6, 7],
      [9, 8, 4],
    ]);
    expect(overlay.lines.map((line) => line.reverse)).toEqual([false, true]);
    expect(overlay.backdrop).toEqual({
      metres: [0, 10, 20],
      elevation: [100, 102, 106],
      grade: [1, 6, -12],
    });
  });

  it('places the cursor on the line by its share of the length', () => {
    const overlay = overlayOf({ ...READ, lengthM: 20 }, overlayLaps(CHOSEN), 'speed');
    expect(overlay.lines.map((line) => line.shareAt(1))).toEqual([0.5, 0.5]);
    expect(overlay.lines.map((line) => line.shareAt(0))).toEqual([0, 0]);
    expect(overlay.lines.map((line) => line.shareAt(5))).toEqual([1, 1]);
  });
});

describe('the profile shading', () => {
  it('folds the grade into runs of one band each, a stretch taking the band it starts in', () => {
    expect(gradeRuns([0, 1, 3, 4, 12, -6, -9])).toEqual([
      { from: 0, to: 2, band: 'gentle' },
      { from: 2, to: 4, band: 'moderate' },
      { from: 4, to: 5, band: 'steep' },
      { from: 5, to: 6, band: 'gentle' },
    ]);
  });

  vaultIt(
    'puts a grade of exactly 2 % in the gentle band and exactly 6 % in the moderate one',
    () => {
      expect(gradeRuns([2, 2]).map((run) => run.band)).toEqual(['gentle']);
      expect(gradeRuns([6, 6]).map((run) => run.band)).toEqual(['moderate']);
    }
  );

  vaultIt('holds no run for a grade of one point or none', () => {
    expect(gradeRuns([4])).toEqual([]);
    expect(gradeRuns([])).toEqual([]);
  });
});

describe('a name footprint on the map', () => {
  const FOOTPRINT = encodeTrack([
    [46.5, 6.6],
    [46.51, 6.62],
    [46.52, 6.65],
  ]);

  it('draws the hovered name as a line, longitude first, and nothing without a hover', () => {
    const drawn = footprintLine(FOOTPRINT);
    expect(drawn.features).toHaveLength(1);
    const geometry = drawn.features[0]?.geometry as GeoJSON.LineString;
    expect(geometry.type).toBe('LineString');
    expect(geometry.coordinates[0]?.[0]).toBeCloseTo(6.6, 4);
    expect(geometry.coordinates[0]?.[1]).toBeCloseTo(46.5, 4);
    expect(footprintLine(null).features).toEqual([]);
    expect(footprintLine('').features).toEqual([]);
  });

  it('frames the footprint by its own box, and a dormant name draws without a section', () => {
    const bounds = boundsOfFootprint(FOOTPRINT);
    expect(bounds?.[0]).toBeCloseTo(6.6, 4);
    expect(bounds?.[1]).toBeCloseTo(46.5, 4);
    expect(bounds?.[2]).toBeCloseTo(6.65, 4);
    expect(bounds?.[3]).toBeCloseTo(46.52, 4);
    expect(boundsOfFootprint(null)).toBeNull();
  });

  it('adds one layer above the spec, and none while no footprint is lit', () => {
    const spec = { sources: {}, layers: [], interactiveLayers: [] };
    const lit = withFootprint(spec, 'light', footprintLine(FOOTPRINT));
    expect(lit.layers.map((layer) => layer.id)).toEqual(['name-footprint', 'name-footprint-core']);
    expect(withFootprint(spec, 'light', footprintLine(null))).toBe(spec);
  });
});
