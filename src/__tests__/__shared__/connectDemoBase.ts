/**
 * A year of mixed training as a scripted phone answers it to the connect page:
 * the same library on every run, drawn from a fixed seed, so a screenshot of a
 * page changes only when the page does.
 */

import { deflateSync } from 'node:zlib';

import { mapPalette, type MapBase } from '@/theme/palette';

import type { Methods } from '../../../web/connect/schema';
import { packedSeries } from './seriesBytes';

export type Result<M extends keyof Methods> = Methods[M]['result'];

/** An answer for every method of the protocol: a method added to it without one fails to compile. */
export type DemoResults = { [M in keyof Methods]: Result<M> };

/** The day the library ends on, so no run depends on the clock. */
export const LIBRARY_END = Date.UTC(2026, 10, 8);
export const DAY = 86_400_000;

/** A small deterministic generator, so the library is the same every run. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return {
    next,
    between: (low: number, high: number) => low + next() * (high - low),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

export const HOME = { lat: 46.52, lng: 6.63 };

export type Sport = {
  type: string;
  family: 'ride' | 'run' | 'water' | 'foot' | 'strength';
  speed: [number, number];
  hours: [number, number];
  gps: boolean;
  names: string[];
};

export const SPORTS: Sport[] = [
  {
    type: 'Ride',
    family: 'ride',
    speed: [6.5, 9.5],
    hours: [1, 3.5],
    gps: true,
    names: ['Lakeside loop', 'Vineyard climb', 'Gruyère ramble', 'Morning spin', 'Col run'],
  },
  {
    type: 'Run',
    family: 'run',
    speed: [2.8, 3.8],
    hours: [0.4, 1.4],
    gps: true,
    names: ['Quay intervals', 'Forest easy', 'Hill repeats', 'Long run', 'Park loop'],
  },
  {
    type: 'Swim',
    family: 'water',
    speed: [0.8, 1.2],
    hours: [0.5, 1],
    gps: false,
    names: ['Pool endurance', 'Technique set', 'Lake swim'],
  },
  {
    type: 'Hike',
    family: 'foot',
    speed: [1.1, 1.6],
    hours: [2, 6],
    gps: true,
    names: ['Ridge traverse', 'Alpine lake', 'Valley walk'],
  },
  {
    type: 'WeightTraining',
    family: 'strength',
    speed: [0, 0],
    hours: [0.6, 1.1],
    gps: false,
    names: ['Strength A', 'Strength B', 'Mobility'],
  },
];

/** The weights by which a day's sport is drawn, bike-heavy as a season is. */
const WEIGHTS = [0.42, 0.3, 0.1, 0.06, 0.12];

export type DemoActivity = {
  id: string;
  sport: Sport;
  name: string;
  start: number;
  seconds: number;
  distance: number;
  gain: number;
  avgHr: number;
  avgPower: number | null;
  load: number;
  route: number | null;
};

/** The labels the demo library gives an activity: some carry one, some two, most none. */
export function labelsOf(a: DemoActivity): string[] {
  const n = [...a.id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 5;
  if (n === 0) return ['Commute'];
  if (n === 1) return ['Gravel', 'Commute'];
  return [];
}

/** Closed loops near home, each a different size, that the library repeats. */
function loop(index: number, points: number): [number, number][] {
  const radius = 0.012 + index * 0.009;
  const lean = 0.6 + (index % 3) * 0.25;
  const turn = index * 1.3;
  const out: [number, number][] = [];
  for (let at = 0; at <= points; at++) {
    const angle = (at / points) * Math.PI * 2;
    const wobble = 1 + 0.25 * Math.sin(angle * 3 + turn) + 0.1 * Math.cos(angle * 5);
    out.push([
      HOME.lat + 0.004 * index + Math.sin(angle + turn) * radius * wobble * lean,
      HOME.lng + 0.01 * index + Math.cos(angle + turn) * radius * wobble * 1.4,
    ]);
  }
  return out;
}

export const LOOPS = Array.from({ length: 6 }, (_, index) => loop(index, 90));

/** The routes each sport rides, runs or walks: the first loop of its range and how many follow. */
const ROUTES_OF: Record<string, [first: number, count: number]> = {
  Ride: [0, 3],
  Run: [3, 2],
  Hike: [5, 1],
};

export const ROUTE_NAMES = [
  'Lakeside Loop',
  'Vineyard Circuit',
  'Col Return',
  'Quay and Park',
  'Forest Lap',
  'Ridge Traverse',
];

export const SECTION_NAMES = [
  'Vineyard Climb',
  'Lakefront Sprint',
  'Col Ascent',
  'Quay Straight',
  'Forest Hill',
  'Ridge Road',
];

/** The sport each route belongs to. */
export const ROUTE_SPORT = ['Ride', 'Ride', 'Ride', 'Run', 'Run', 'Hike'];

function buildActivities(): DemoActivity[] {
  const random = generator(20260301);
  const out: DemoActivity[] = [];
  for (let back = 364; back >= 0; back--) {
    const date = LIBRARY_END - back * DAY;
    const weekday = new Date(date).getUTCDay();
    if (random.next() < (weekday === 1 ? 0.55 : 0.22)) continue;
    const roll = random.next();
    let sum = 0;
    const sport = SPORTS[WEIGHTS.findIndex((w) => (sum += w) >= roll)] ?? (SPORTS[0] as Sport);
    const hours = random.between(...sport.hours) * (weekday >= 5 ? 1.3 : 1);
    const seconds = Math.round(hours * 3600);
    const distance = Math.round(seconds * random.between(...sport.speed));
    const [first, count] = ROUTES_OF[sport.type] ?? [0, 1];
    const route = sport.gps ? first + Math.floor(random.next() * count) : null;
    const intensity = random.between(0.7, 1.15);
    out.push({
      id: `i${1_000_000 + out.length}`,
      sport,
      name: random.pick(sport.names),
      start: date + Math.round(random.between(5.5, 18) * 3_600_000),
      seconds,
      distance,
      gain: sport.gps ? Math.round((distance / 1000) * random.between(4, 18)) : 0,
      avgHr: Math.round(random.between(118, 158) * intensity),
      avgPower: sport.type === 'Ride' ? Math.round(random.between(150, 215) * intensity) : null,
      load: Math.round(hours * random.between(35, 70) * intensity),
      route,
    });
  }
  return out;
}

export const ACTIVITIES = buildActivities();

/** One empty-handed bar per day or week to the latest activity's day, each family's figures. */
function demoVolume() {
  const dayMs = 86_400_000;
  const dayOf = (ms: number) => Math.floor(ms / dayMs) * dayMs;
  const today = dayOf(Math.max(...ACTIVITIES.map((a) => a.start)));
  const monday = (ms: number) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * dayMs;
  const figures = (items: typeof ACTIVITIES) => ({
    count: items.length,
    movingSeconds: items.reduce((sum, a) => sum + a.seconds, 0),
    metres: items.reduce((sum, a) => sum + a.distance, 0),
    climbMetres: 0,
    load: items.reduce((sum, a) => sum + a.load, 0),
    loadlessCount: 0,
  });
  const families = (items: typeof ACTIVITIES) =>
    [...new Set(items.map((a) => a.sport.family))].map((family) => ({
      family,
      figures: figures(items.filter((a) => a.sport.family === family)),
    }));
  return [7, 30, 90, 180, 365].map((days) => {
    const bucket = days <= 30 ? ('day' as const) : ('week' as const);
    const step = bucket === 'day' ? dayMs : 7 * dayMs;
    const first = bucket === 'day' ? today - days * dayMs : monday(today - days * dayMs);
    const bars = [];
    for (let start = first; start <= today; start += step) {
      const inside = ACTIVITIES.filter((a) => a.start >= start && a.start < start + step);
      bars.push({
        startDay: new Date(start).toISOString().slice(0, 10),
        partial: start + step > today + dayMs - 1,
        cells: families(inside),
        total: figures(inside),
      });
    }
    const spanned = ACTIVITIES.filter((a) => a.start >= first && a.start < today + dayMs);
    const whole = bars.filter((bar) => !bar.partial);
    const mean = (pick: (t: ReturnType<typeof figures>) => number) =>
      whole.reduce((sum, bar) => sum + pick(bar.total), 0) / whole.length;
    return {
      days,
      bucket,
      bars,
      bySport: families(spanned),
      total: figures(spanned),
      average: whole.length
        ? {
            bars: whole.length,
            count: mean((t) => t.count),
            movingSeconds: mean((t) => t.movingSeconds),
            metres: mean((t) => t.metres),
            climbMetres: 0,
            load: mean((t) => t.load),
          }
        : null,
      sportAverages: whole.length
        ? [...new Set(whole.flatMap((bar) => bar.cells.map((cell) => cell.family)))].map(
            (family) => {
              const of = (bar: (typeof whole)[number]) =>
                bar.cells.find((cell) => cell.family === family)?.figures;
              const sum = (pick: (t: ReturnType<typeof figures>) => number) =>
                whole.reduce((total, bar) => {
                  const cell = of(bar);
                  return total + (cell ? pick(cell) : 0);
                }, 0) / whole.length;
              return {
                family,
                average: {
                  bars: whole.length,
                  count: sum((t) => t.count),
                  movingSeconds: sum((t) => t.movingSeconds),
                  metres: sum((t) => t.metres),
                  climbMetres: 0,
                  load: sum((t) => t.load),
                },
              };
            }
          )
        : [],
      coverage: 'loaded' as const,
    };
  });
}

export const isoLocal = (ms: number) => new Date(ms).toISOString().slice(0, 19);

// ── The track encoding the engine writes, and the float runs of a stream ──

function varint(value: number, into: number[]) {
  let rest = value;
  while (rest >= 128) {
    into.push((rest % 128) | 128);
    rest = Math.floor(rest / 128);
  }
  into.push(rest);
}

const zigzag = (value: number) => (value < 0 ? -value * 2 - 1 : value * 2);

/** `codec::encode_polyline` for points without elevation, as base64. */
export function encodeTrack(points: readonly (readonly [number, number])[]): string {
  const bytes: number[] = [];
  varint(points.length, bytes);
  bytes.push(0);
  let lat = 0;
  let lng = 0;
  for (const [a, b] of points) {
    const la = Math.round(a * 1e6);
    const lo = Math.round(b * 1e6);
    varint(zigzag(la - lat), bytes);
    varint(zigzag(lo - lng), bytes);
    lat = la;
    lng = lo;
  }
  return Buffer.from(bytes).toString('base64');
}

/** A run of 64-bit floats as the engine sends a stream: little-endian bytes in base64. */
export function doubles(values: readonly number[]): string {
  const buffer = Buffer.alloc(values.length * 8);
  values.forEach((value, at) => buffer.writeDoubleLE(value, at * 8));
  return buffer.toString('base64');
}

/** A run of 32-bit floats, as the engine sends a delta series. */
export function singles(values: readonly number[]): string {
  const buffer = Buffer.alloc(values.length * 4);
  values.forEach((value, at) => buffer.writeFloatLE(value, at * 4));
  return buffer.toString('base64');
}

// ── Heat tile ──

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

/** The colour of a `#RRGGBB` token as its three bytes. */
function bytesOf(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** A 256 px tile of soft blotches on transparency, painted in the heat ramp of `base`, which the heatmap layer overlays. */
export function heatTilePng(base: MapBase): string {
  const size = 256;
  const ramp = mapPalette(base).heat.map(bytesOf);
  const raw = Buffer.alloc(size * (1 + size * 4));
  const spots = [
    [70, 90, 60],
    [170, 150, 45],
    [110, 200, 35],
    [200, 60, 30],
  ];
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 4);
    for (let x = 0; x < size; x++) {
      let heat = 0;
      for (const [cx, cy, r] of spots as [number, number, number][]) {
        heat = Math.max(heat, 1 - Math.hypot(x - cx, y - cy) / (r as number));
      }
      const at = row + 1 + x * 4;
      if (heat > 0) {
        const [red, green, blue] = ramp[
          Math.min(ramp.length - 1, Math.floor(heat * ramp.length))
        ] as [number, number, number];
        raw[at] = red;
        raw[at + 1] = green;
        raw[at + 2] = blue;
        raw[at + 3] = Math.round(200 * heat);
      }
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

// ── Answers ──

export const withTrack = ACTIVITIES.filter((a) => a.route !== null);

export function card(a: DemoActivity): Result<'feed.page'>['cards'][number] {
  return {
    id: a.id,
    intervalsWebId: a.id,
    sportType: a.sport.type,
    name: a.name,
    startDateLocal: isoLocal(a.start),
    distance: a.distance || null,
    movingTime: a.seconds,
    elevationGain: a.gain || null,
    avgHr: a.avgHr,
    avgPower: a.avgPower,
    trainingLoad: a.load,
    calories: Math.round(a.seconds * 0.2),
    hasWeather: false,
    averageWeatherTemp: null,
    skyline: null,
    hasGps: a.sport.gps,
    hasAltitude: a.sport.gps,
    syncFailure: null,
    stub: 'notStub',
    heatmapHidden: false,
    watchQuestionOpen: false,
    labels: labelsOf(a),
    imagerySharp: null,
    averageSpeed: null,
    averagePaceMetricText: null,
    averagePaceImperialText: null,
    maxSpeed: null,
    maxHr: null,
    maxPower: null,
    normalisedPower: null,
    intensity: null,
    cadence: null,
    cadenceUnit: null,
    elapsedTime: null,
    effort: null,
    feel: null,
    deviceName: null,
    figuresOrigin: 'intervals',
    computedHere: false,
    source: 'intervals',
    terrainPose: null,
    terrainPosePanel: null,
  };
}

export const newestFirst = [...ACTIVITIES].reverse();

/** The track preview the feed draws beside a card, none for an activity with no route. */
export function previewOf(a: DemoActivity): Result<'feed.page'>['previews'][number] | null {
  return a.route === null
    ? null
    : { activityId: a.id, encodedCoords: encodeTrack(LOOPS[a.route] ?? []) };
}

export const FEED: Result<'feed.page'> = {
  cards: newestFirst.slice(0, 60).map(card),
  matchedCount: ACTIVITIES.length,
  hasMore: ACTIVITIES.length > 60,
  previews: newestFirst
    .slice(0, 60)
    .map(previewOf)
    .filter((preview) => preview !== null),
  rows: [],
  familyCounts: (['ride', 'run', 'water', 'foot', 'strength'] as const)
    .map((family) => ({
      family,
      count: ACTIVITIES.filter((a) => a.sport.family === family).length,
    }))
    .filter(({ count }) => count > 0),
};

/** Fitness, fatigue and form for each day of the library, from the loads as the standard model reads them. */
function loadSeries() {
  const byDay = new Map<number, number>();
  for (const a of ACTIVITIES) {
    const day = Math.floor(a.start / DAY);
    byDay.set(day, (byDay.get(day) ?? 0) + a.load);
  }
  const first = Math.floor(LIBRARY_END / DAY) - 364;
  let fitness = 28;
  let fatigue = 30;
  const days: { date: string; fitness: number; fatigue: number; load: number }[] = [];
  for (let day = first; day <= Math.floor(LIBRARY_END / DAY); day++) {
    const load = byDay.get(day) ?? 0;
    fitness += (load - fitness) / 42;
    fatigue += (load - fatigue) / 7;
    days.push({
      date: new Date(day * DAY).toISOString().slice(0, 10),
      fitness,
      fatigue,
      load,
    });
  }
  return days;
}

export const LOADS = loadSeries();

export const stats = (from: number, to: number) => {
  const inside = ACTIVITIES.filter((a) => a.start >= from && a.start < to);
  return {
    count: inside.length,
    totalDuration: inside.reduce((sum, a) => sum + a.seconds, 0),
    totalDistance: inside.reduce((sum, a) => sum + a.distance, 0),
    totalTss: inside.reduce((sum, a) => sum + a.load, 0),
    loadlessCount: 0,
  };
};

export const lastDay = LOADS[LOADS.length - 1] as (typeof LOADS)[number];

const FORM_ZONE_EDGES = [-30, -10, 5, 25];

/** What the engine states for absolute form: the zone it falls in and its signed text. */
const zoneOfForm = (form: number | null) => {
  if (form === null) return null;
  const at = FORM_ZONE_EDGES.findIndex((edge) => form < edge);
  return ['highRisk', 'optimal', 'greyZone', 'fresh', 'transition'][at === -1 ? 4 : at] as string;
};
const textOfForm = (form: number | null) =>
  form === null ? null : form > 0 ? `+${form}` : String(form === 0 ? 0 : form);

export const SUMMARY: Result<'feed.summary'> = {
  wellness: {
    fitness: Math.round(lastDay.fitness),
    fitnessTrend: '↑',
    form: Math.round(lastDay.fitness - lastDay.fatigue),
    formZone: zoneOfForm(Math.round(lastDay.fitness - lastDay.fatigue)),
    formText: textOfForm(Math.round(lastDay.fitness - lastDay.fatigue)),
    formPreviousText: null,
    formTrend: '↓',
    hrv: 62,
    hrvTrend: '→',
    hrvDate: null,
    rhr: 47,
    rhrTrend: '↓',
    rhrDate: null,
    weight: 71.4,
    weightTrend: '→',
    weightDate: null,
    fatigue: Math.round(lastDay.fatigue),
    fitnessPrevious: null,
    fitnessPreviousDate: null,
    fitnessBasis: null,
    formPrevious: null,
    formPreviousDate: null,
    formBasis: null,
    hrvPrevious: null,
    hrvPreviousDate: null,
    hrvBasis: null,
    hrvSource: null,
    rhrPrevious: null,
    rhrPreviousDate: null,
    rhrBasis: null,
    weightPrevious: null,
    weightPreviousDate: null,
    weightBasis: null,
  },
  currentWeek: stats(LIBRARY_END - 6 * DAY, LIBRARY_END + DAY),
  prevWeek: stats(LIBRARY_END - 13 * DAY, LIBRARY_END - 6 * DAY),
  weekHoursTrend: '↑',
  weekCountTrend: '→',
  ftpTrend: {
    latestFtp: 252,
    latestDate: Math.floor(LIBRARY_END / 1000),
    previousFtp: 246,
    previousDate: Math.floor((LIBRARY_END - 60 * DAY) / 1000),
    deltaWatts: 6,
    glyph: '↑',
    lookbackDays: 90,
    latestSource: null,
    latestComputed: false,
    previousSource: null,
    previousComputed: false,
    sampleCount: 2,
    history: [],
    historyDays: [],
    changes: [],
  },
  runPaceTrend: emptyPace(),
  swimPaceTrend: emptyPace(),
};

export function emptyPace() {
  return {
    latestPace: null,
    latestDate: null,
    previousPace: null,
    previousDate: null,
    gainPercent: null,
    deltaSeconds: null,
    glyph: null,
    latestPaceMetricText: null,
    latestPaceImperialText: null,
    previousPaceMetricText: null,
    previousPaceImperialText: null,
    latestPaceMetricParts: null,
    latestPaceImperialParts: null,
    previousPaceMetricParts: null,
    previousPaceImperialParts: null,
    sampleCount: 0,
    history: [],
  };
}

const SPARKS: Result<'feed.sparklines'> = {
  fitness: LOADS.slice(-42).map((d) => d.fitness),
  fatigue: LOADS.slice(-42).map((d) => d.fatigue),
  form: LOADS.slice(-42).map((d) => d.fitness - d.fatigue),
  formZone: LOADS.slice(-42).map((d) => zoneOfForm(d.fitness - d.fatigue)),
  formText: LOADS.slice(-42).map((d) => textOfForm(d.fitness - d.fatigue)),
  hrv: LOADS.slice(-42).map((_, at) => 60 + Math.sin(at / 3) * 6),
  rhr: LOADS.slice(-42).map((_, at) => 47 + Math.cos(at / 4) * 2),
  hrvRead: LOADS.slice(-42).map(() => true),
  rhrRead: LOADS.slice(-42).map(() => true),
  fitnessDelta: 2.4,
  fitnessRiseDays: [],
  fitnessLine: LOADS.slice(-42).map((d) => d.fitness),
  fatigueLine: LOADS.slice(-42).map((d) => d.fatigue),
  fitnessScale: null,
  fatigueScale: null,
  hrvScale: null,
};

/** How many samples an activity's streams and its track hold. */
const sampleCount = (a: DemoActivity) => (LOOPS[a.route ?? 0] ?? []).length * 4;

/** The points of an activity's track, one for each stream sample: its route's loop, nudged a little so no two passes overlap exactly. */
export function trackOf(a: DemoActivity): [number, number][] {
  const line = LOOPS[a.route ?? 0] ?? [];
  const nudge = (Number(a.id.slice(1)) % 7) - 3;
  const count = sampleCount(a);
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const p = (t * (line.length - 1)) | 0;
    const q = Math.min(line.length - 1, p + 1);
    const f = t * (line.length - 1) - p;
    const [la, lo] = line[p] as [number, number];
    const [lb, lc] = line[q] as [number, number];
    return [la + (lb - la) * f + nudge * 0.00004, lo + (lc - lo) * f - nudge * 0.00005];
  });
}

/** Counts per unit each series is packed at, as the engine's packed answer chooses them. */
const PACKED_SCALE: Record<string, number> = {
  altitude: 10,
  velocitySmooth: 100,
  distance: 10,
  gradeSmooth: 100,
  temp: 10,
};

/** The streams of one activity: a lap of its route with the effort rising and falling, as float runs or, packed, in the store's encoding. */
export function streams(a: DemoActivity, packed = false): Result<'activity.streams'> {
  const track = trackOf(a);
  const count = track.length;
  const outdoor = a.sport.gps;
  const speed = a.distance / Math.max(1, a.seconds);
  const series = (field: string, fn: (t: number) => number) => {
    const values = Array.from({ length: count }, (_, i) => fn(i / (count - 1)));
    return packed ? packedSeries(values, PACKED_SCALE[field] ?? 1) : doubles(values);
  };
  return {
    latlng: outdoor ? encodeTrack(track) : '',
    time: series('time', (t) => t * a.seconds),
    altitude: outdoor
      ? series('altitude', (t) => 420 + 90 * Math.sin(t * Math.PI * 4) + 30 * Math.sin(t * 17))
      : '',
    heartrate: series('heartrate', (t) => a.avgHr + 14 * Math.sin(t * 11) + 8 * t),
    watts: a.avgPower
      ? series('watts', (t) =>
          Math.max(0, a.avgPower! + 70 * Math.sin(t * 23) + 35 * Math.sin(t * 7))
        )
      : '',
    cadence: a.sport.family === 'ride' ? series('cadence', (t) => 84 + 8 * Math.sin(t * 13)) : '',
    velocitySmooth:
      outdoor || a.sport.family === 'water'
        ? series('velocitySmooth', (t) => speed * (1 + 0.25 * Math.sin(t * 9)))
        : '',
    distance:
      outdoor || a.sport.family === 'water' ? series('distance', (t) => t * a.distance) : '',
    gradeSmooth: outdoor ? series('gradeSmooth', (t) => 6 * Math.sin(t * Math.PI * 4)) : '',
    temp: '',
    weatherTemp: '',
    feelsLike: '',
    windSpeed: '',
    windGust: '',
    windDeg: '',
    wbal: '',
    gap: '',
    noElevation: false,
    elevationOwed: false,
  };
}

/** How many activities pass the section on route `index`. */
export const passCount = (index: number) => ACTIVITIES.filter((a) => a.route === index).length;

function routeLines(): string {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: LOOPS.map((line, index) => ({
      type: 'Feature',
      id: `route-${index}`,
      properties: {
        id: `route-${index}`,
        number: index + 1,
        name: ROUTE_NAMES[index],
        palette: index,
      },
      geometry: { type: 'LineString', coordinates: line.map(([la, lo]) => [lo, la]) },
    })),
  });
}

function sectionLines(): string {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: LOOPS.map((line, index) => ({
      type: 'Feature',
      id: `section-${index}`,
      properties: { name: SECTION_NAMES[index], palette: index },
      geometry: {
        type: 'LineString',
        coordinates: line.slice(10, 40).map(([la, lo]) => [lo, la]),
      },
    })),
  });
}

/** The lines of the activities the demo map lists, as `geo.tracks` answers them. */
function trackLines(): Result<'geo.tracks'> {
  const listed = withTrack.slice(-120).reverse();
  const text = JSON.stringify({
    type: 'FeatureCollection',
    features: listed.map((a) => ({
      type: 'Feature',
      id: a.id,
      properties: { id: a.id, sport: a.sport.type, date: Math.floor(a.start / 1000) },
      geometry: {
        type: 'LineString',
        coordinates: (LOOPS[a.route as number] ?? []).map(([la, lo]) => [lo, la]),
      },
    })),
  });
  return { text, count: listed.length, drawn: listed.length };
}

export function bounds(line: readonly (readonly [number, number])[]) {
  const lats = line.map((p) => p[0]);
  const lngs = line.map((p) => p[1]);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
  };
}

export const lengthOf = (line: readonly (readonly [number, number])[]) =>
  line.reduce((sum, p, at) => {
    const q = line[at - 1];
    return q ? sum + Math.hypot((p[0] - q[0]) * 111_000, (p[1] - q[1]) * 77_000) : 0;
  }, 0);

const MAP: Result<'map.screen'> = {
  screen: {
    activityCount: ACTIVITIES.length,
    availableSportTypes: SPORTS.map((s) => s.type),
    categoryCounts: (['ride', 'run', 'water', 'foot', 'strength'] as const).map((family) => ({
      family,
      count: ACTIVITIES.filter((a) => a.sport.family === family).length,
    })),
    keptCount: Math.min(withTrack.length, 120),
    keptBounds: null,
    results: [],
    routeCount: LOOPS.length,
    routeLines: null,
    sectionCount: LOOPS.length,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: ACTIVITIES.length - withTrack.length, downloading: 0 },
    heatmapToken: null,
    marksKey: '',
    openingFrame: null,
  },
  activities: withTrack.slice(-120).map((a) => ({
    activityId: a.id,
    sportType: a.sport.type,
    isVirtual: false,
    bounds: bounds(LOOPS[a.route as number] ?? []),
    startLat: (LOOPS[a.route as number] ?? [])[0]?.[0] ?? null,
    startLng: (LOOPS[a.route as number] ?? [])[0]?.[1] ?? null,
    date: Math.floor(a.start / 1000),
    name: a.name,
    distance: a.distance,
    duration: a.seconds,
  })),
  routeGeneration: 1,
  sectionStamp: 1,
};

export function routeGroups(): Result<'routes.screen'>['groups'] {
  return LOOPS.map((line, index) => ({
    groupId: `route-${index}`,
    representativeId: (withTrack.find((a) => a.route === index) ?? withTrack[0]!).id,
    activityCount: withTrack.filter((a) => a.route === index).length,
    customName: ROUTE_NAMES[index] ?? null,
    bounds: bounds(line),
    distanceMeters: Math.round(lengthOf(line)),
    encodedPolyline: encodeTrack(line),
    sportTypes: [ROUTE_SPORT[index] ?? 'Ride'],
    bestTime: 600 + index * 120,
    nearbyDistanceMeters: null,
    usualTimeS: 700 + index * 120,
    climbMeters: 40 + index * 25,
    lastDate: 1_740_000_000 + index * 86_400,
  }));
}

/** The auto sections the athlete has not accepted yet: the last loops, which the review queue holds. */
const AWAITING_REVIEW = 3;

/** Whether the athlete has accepted the auto section at `index`; an accepted one is user-defined. */
const isAccepted = (index: number) => index < LOOPS.length - AWAITING_REVIEW;

export function sectionRows(): Result<'routes.screen'>['sections'] {
  return LOOPS.map((line, index) => {
    const part = line.slice(10, 40);
    return {
      id: `section-${index}`,
      sectionType: 'auto',
      name: SECTION_NAMES[index] ?? null,
      visitCount: passCount(index),
      distanceMeters: Math.round(lengthOf(part)),
      activityCount: passCount(index),
      confidence: 0.9,
      scale: null,
      bounds: bounds(part),
      encodedPolyline: encodeTrack(part),
      sportTypes: [ROUTE_SPORT[index] ?? 'Ride'],
      isUserDefined: isAccepted(index),
      disabled: false,
      supersededBy: null,
      elevationGainM: 40 + index * 25,
      elevationLossM: 5,
      avgGradePercent: 4 + index,
      maxGradePercent: 9 + index,
      elevationM: 40 + index * 25,
      elevationIsLoss: false,
      klass: null,
      isLift: false,
      rankScore: 1 - index / 10,
      sportRankScore: 1 - index / 10,
      latestIsRecord: index % 2 === 0,
      latestIsRecentRecord: false,
      wellnessLink: null,
      trend: index % 3 === 0 ? 1 : -1,
      nearbyDistanceMeters: null,
      bestTimeSecs: 300 + index * 30,
      lastAttempt: Math.floor(LIBRARY_END / 1000) - index * 86_400,
    };
  });
}

const ROUTES: Result<'routes.screen'> = {
  activityCount: ACTIVITIES.length,
  groupCount: LOOPS.length,
  sectionCount: LOOPS.length,
  oldestDate: Math.floor((ACTIVITIES[0] as DemoActivity).start / 1000),
  newestDate: Math.floor(LIBRARY_END / 1000),
  groups: routeGroups(),
  sections: sectionRows(),
  hasMoreGroups: false,
  hasMoreSections: false,
  groupsDirty: false,
  groupsHold: null,
  filteredGroupCount: LOOPS.length,
  filteredSectionCount: LOOPS.length,
  sectionLengthMinM: 500,
  sectionLengthMaxM: 12_000,
  routeLengthMinM: 500,
  routeLengthMaxM: 12_000,
  routeUsualTimeMinS: 700,
  routeUsualTimeMaxS: 700 + (LOOPS.length - 1) * 120,
  routeClimbPerKmMin: 4,
  routeClimbPerKmMax: 38,
  routeSportFamilies: ['ride', 'run', 'foot'],
  unacceptedAutoCount: AWAITING_REVIEW,
  acceptedAutoCount: LOOPS.length - AWAITING_REVIEW,
  customCount: 0,
  removedCount: 0,
  ledgerRetiredCount: 0,
  archivedRetiredCount: 0,
  availableSportTypes: ['Ride', 'Run', 'Hike'],
  groupEmptyReason: null,
  sectionEmptyReason: null,
};

export const SETTINGS: Result<'settings.get'> = {
  values: [
    { key: 'veloq-unit-preference', value: 'metric' },
    { key: 'veloq-theme-preference', value: null },
    {
      key: 'veloq-experimental',
      value: JSON.stringify({ features: { sectionCorrelations: true } }),
    },
  ],
  refused: [],
};

const PREFERENCES: Result<'settings.preferences'> = {
  maps: {
    defaultStyle: 'light',
    exploreStyle: 'satellite',
    terrainMode: 'smart',
    sports: [{ activityType: 'Run', style: 'dark', terrainMode: 'off' }],
  },
  summaryCard: {
    enabled: true,
    heroMetric: 'fitness',
    showSparkline: true,
    showFatigueLine: false,
    supportingMetrics: ['fitness', 'ftp', 'weekHours', 'weight'],
    period: '1m',
  },
  notifications: { enabled: true, sectionPr: true, fitnessMilestone: false },
};

const PROFILE: Result<'settings.profile'> = {
  id: 'i100001',
  name: 'Sam Rivers',
  nameSource: 'profile',
  profileMedium: null,
  sex: 'F',
  birthDate: '1991-03-14',
  ageYears: 35,
  measurementPreference: 'meters',
  unitSystem: 'metric',
  unitSystemSource: 'intervals.icu',
  formAsPercent: false,
  weightKg: 71.4,
  weightSource: 'profile',
  restingHr: 51,
  garminSyncsActivities: true,
  garminDownloadsWellness: true,
  garminUploadsWorkouts: false,
  workoutUploadServices: [],
};

// ── Fitness ──

export const seconds = (ms: number) => Math.floor(ms / 1000);

function range(from: number, to: number) {
  return { startTs: seconds(from), endTs: seconds(to) };
}

function comparison(days: number): Result<'fitness.screen'>['comparisons']['week'] {
  const now = LIBRARY_END + DAY;
  const current = stats(now - days * DAY, now);
  const previous = stats(now - 2 * days * DAY, now - days * DAY);
  const trend = (a: number, b: number) => ({
    glyph: a >= b ? '↑' : '↓',
    percent: b === 0 ? null : Math.round(((a - b) / b) * 100),
    change: a - b,
  });
  return {
    current: range(now - days * DAY, now),
    previous: range(now - 2 * days * DAY, now - days * DAY),
    currentStats: current,
    previousStats: previous,
    count: trend(current.count, previous.count),
    duration: trend(current.totalDuration, previous.totalDuration),
    distance: trend(current.totalDistance, previous.totalDistance),
    load: trend(current.totalTss, previous.totalTss),
    currentCoverage: 'loaded',
    previousCoverage: 'loaded',
  };
}

function months(): Result<'fitness.screen'>['months'] {
  const out: Result<'fitness.screen'>['months'] = [];
  const end = new Date(LIBRARY_END);
  for (let back = 11; back >= 0; back--) {
    const first = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - back, 1);
    const next = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - back + 1, 1);
    const at = new Date(first);
    out.push({
      year: at.getUTCFullYear(),
      month: at.getUTCMonth() + 1,
      stats: stats(first, next),
    });
  }
  return out;
}

function fitnessScreen(): Result<'fitness.screen'> {
  const ride = ACTIVITIES.filter((a) => a.sport.type === 'Ride');
  const recent = ACTIVITIES.filter((a) => a.start > LIBRARY_END - 42 * DAY);
  const yearStart = Date.UTC(new Date(LIBRARY_END).getUTCFullYear(), 0, 1);
  const season = (from: number, to: number) => ({
    ...comparison(30),
    current: range(from, to),
    currentStats: stats(from, to),
  });
  return {
    newBestEffortsDays: null,
    blocks: [],
    ftpTrend: {
      ...SUMMARY.ftpTrend,
      history: Array.from({ length: 90 }, (_, n) => ({
        activityId: null,
        metricText: null,
        imperialText: null,
        date: Math.floor((LIBRARY_END - (89 - n) * DAY) / 1000),
        value: 240 + Math.round(12 * (n / 89) + 3 * Math.sin(n / 5)),
      })),
      historyDays: Array.from({ length: 90 }, (_, n) =>
        new Date(LIBRARY_END - (89 - n) * DAY).toISOString().slice(0, 10)
      ),
    },
    ftpTrendCoverage: 'loaded',
    thresholdPaces: [],
    sportMix: {
      rides: recent.filter((a) => a.sport.type === 'Ride').length,
      runs: recent.filter((a) => a.sport.type === 'Run').length,
      swims: recent.filter((a) => a.sport.type === 'Swim').length,
      dominant: 'ride',
    },
    sportFamilies: ['Ride', 'Run', 'Water', 'Foot', 'Strength'],
    sportHeld: ['Ride', 'Run', 'Swim'].map((sport) => ({
      sport,
      activity: true,
      heartRate: true,
      power: sport === 'Ride',
      curve: true,
      threshold: true,
      decoupling: sport === 'Ride',
    })),
    fitnessDays: 42,
    fatigueDays: 7,
    cyclingFtpSetting: 252,
    runningLthr: 168,
    decouplingSources: [42, 90].map((days) => {
      const ride = ACTIVITIES.filter((a) => a.sport.type === 'Ride' && a.seconds >= 1800).at(-1);
      return {
        days,
        source: ride
          ? {
              activityId: ride.id,
              name: ride.name,
              startDateLocal: isoLocal(ride.start),
              decoupling: 3.4,
              computedHere: false,
            }
          : null,
      };
    }),
    loadDots: ride.slice(-60).map((a) => ({
      activityId: a.id,
      name: a.name,
      sportType: a.sport.type,
      family: a.sport.family,
      startDateLocal: isoLocal(a.start),
      movingTime: a.seconds,
      distance: a.distance,
      load: a.load,
    })),
    loadTrend: null,
    volume: demoVolume(),
    heatmap: LOADS.map((day) => {
      const inside = ACTIVITIES.filter((a) => isoLocal(a.start).startsWith(day.date));
      return {
        date: day.date,
        intensity: Math.min(4, Math.ceil(day.load / 40)),
        maxDuration: Math.max(0, ...inside.map((a) => a.seconds)),
        totalDuration: inside.reduce((sum, a) => sum + a.seconds, 0),
        activityCount: inside.length,
      };
    }),
    calendarFirstDay: (LOADS[0] as (typeof LOADS)[number]).date,
    calendarOlderOwed: 0,
    servedRides: 0,
    months: months(),
    seasonYear: season(yearStart, LIBRARY_END + DAY),
    seasonMonths: [season(LIBRARY_END - 30 * DAY, LIBRARY_END + DAY)],
    comparisons: {
      week: comparison(7),
      month: comparison(30),
      threeMonths: comparison(90),
      sixMonths: comparison(180),
    },
  };
}

function powerCurve(): Result<'fitness.powerCurve'> {
  const secs = [1, 5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600];
  const watts = [940, 820, 610, 480, 395, 340, 305, 280, 262, 252, 236];
  return {
    curve: {
      sport: 'Ride',
      secs,
      watts,
      wattsPerKg: watts.map((w) => w / 71.4),
      activityIds: null,
      wkgActivityIds: null,
      weight: 71.4,
      models: [{ kind: 'critical power', criticalPower: 248, wPrime: 21_500, ftp: 252, pMax: 940 }],
      activities: {},
      startDate: LOADS[0]!.date,
      endDate: lastDay.date,
      days: 365,
      fetchedAt: seconds(LIBRARY_END),
      source: 'demo',
      localPoints: 0,
    },
  };
}

/** Every day of wellness the library holds: a slow trend under a day's own scatter, with sleep and weight that vary. */
function wellnessDays(): Result<'fitness.wellness'>['days'] {
  const noise = generator(20_261_108);
  const scatter = (spread: number) => (noise.next() - 0.5) * 2 * spread;
  return LOADS.map((day, at) => ({
    date: day.date,
    ctl: day.fitness,
    atl: day.fatigue,
    rampRate: at > 7 ? day.fitness - (LOADS[at - 7] as (typeof LOADS)[number]).fitness : null,
    hrv: 58 + (at / LOADS.length) * 6 + Math.sin(at / 9) * 3 + scatter(5),
    restingHr: 49 - (at / LOADS.length) * 3 + Math.cos(at / 11) * 1.5 + scatter(1.8),
    weight: 72.4 - (at / LOADS.length) * 1.1 + scatter(0.35),
    sleepSecs: Math.round((7.1 + scatter(0.9) + (day.load > 100 ? 0.3 : 0)) * 3600),
    sleepScore: Math.round(78 + scatter(9)),
    soreness: null,
    fatigue: null,
    stress: null,
    mood: null,
    motivation: null,
    sportLoad: [],
    source: null,
    loadSource: 'intervals',
    hrvSource: 'intervals',
    restingHrSource: 'intervals',
    weightSource: 'intervals',
    sleepSource: 'intervals',
    bodySource: null,
    hrvMethod: null,
    loadComputed: false,
    steps: null,
    stepsSource: null,
    vo2max: null,
    vo2maxSource: null,
    bodyFat: null,
    garmin: null,
  }));
}

/** What the engine sends for form: rounded fitness less rounded fatigue, in absolute TSB. */
const formOfDay = (day: { ctl: number | null; atl: number | null }) =>
  day.ctl === null || day.atl === null ? null : Math.round(day.ctl) - Math.round(day.atl);

const WELLNESS_DAYS = wellnessDays();

export const WELLNESS = {
  days: WELLNESS_DAYS,
  coverage: 'loaded',
  form: WELLNESS_DAYS.map(formOfDay),
  formZone: WELLNESS_DAYS.map((day) => zoneOfForm(formOfDay(day))),
  formText: WELLNESS_DAYS.map((day) => textOfForm(formOfDay(day))),
  tsbText: WELLNESS_DAYS.map((day) => textOfForm(formOfDay(day))),
  fitnessText: WELLNESS_DAYS.map((day) => (day.ctl === null ? null : String(Math.round(day.ctl)))),
  fatigueText: WELLNESS_DAYS.map((day) => (day.atl === null ? null : String(Math.round(day.atl)))),
  formAsPercent: false,
  formZoneEdges: FORM_ZONE_EDGES,
} satisfies Result<'fitness.wellness'>;

function fitnessAnswers() {
  return {
    'fitness.screen': fitnessScreen(),
    'fitness.wellness': WELLNESS,
    'fitness.loads': {
      days: LOADS.map((day) => ({
        date: day.date,
        status: day.load > 0 ? 'complete' : 'rest',
        total: day.load > 0 ? day.load : null,
        activityCount: ACTIVITIES.filter((a) => isoLocal(a.start).startsWith(day.date)).length,
      })),
      total: LOADS.reduce((sum, day) => sum + day.load, 0),
    } satisfies Result<'fitness.loads'>,
    'fitness.periods': {
      total: {
        current: ZERO_PERIOD,
        previous: ZERO_PERIOD,
        count: null,
        duration: null,
        distance: null,
        climb: null,
        load: null,
      },
      families: [],
      currentCoverage: 'empty',
      previousCoverage: 'empty',
      currentForm: null,
      previousForm: null,
    } satisfies Result<'fitness.periods'>,
    'fitness.zones': {
      seconds: [41_000, 118_000, 52_000, 21_000, 8_000, 2_000, 600],
      shares: [17, 48, 21, 9, 3, 1, 1],
      names: [
        'Recovery',
        'Endurance',
        'Tempo',
        'Threshold',
        'VO2 max',
        'Anaerobic',
        'Neuromuscular',
      ],
      series: [],
    } satisfies Result<'fitness.zones'>,
    'fitness.zoneSeries': {
      names: [
        'Recovery',
        'Endurance',
        'Tempo',
        'Threshold',
        'VO2 max',
        'Anaerobic',
        'Neuromuscular',
      ],
      buckets: [
        {
          startTs: 1_789_948_800,
          seconds: [4_000, 12_000, 5_000, 2_000, 800, 200, 0],
          shares: [17, 50, 21, 8, 3, 1, 0],
        },
      ],
    } satisfies Result<'fitness.zoneSeries'>,
    'fitness.activities': {
      ids: [],
      names: [],
      startDateLocal: [],
      sports: [],
      families: [],
      distance: '',
      movingTime: '',
      climb: '',
      load: '',
      averageHeartRate: '',
      maxHeartRate: '',
      averagePower: '',
      normalisedPower: '',
      intensity: '',
      efficiencyFactor: '',
      decoupling: '',
      averageSpeed: '',
      calories: '',
      matchedCount: 0,
      trend: null,
    } satisfies Result<'fitness.activities'>,
    'fitness.totals': {
      buckets: [],
      cumulative: [],
      coverage: 'loaded',
    } satisfies Result<'fitness.totals'>,
    'fitness.powerCurve': powerCurve(),
    'fitness.paceCurve': { curve: null },
    'compare.series': { xs: singles([]), activities: [] },
    'compare.curves': { curves: [] },
    'fitness.hrCurve': {
      curve: {
        sport: 'Ride',
        secs: [],
        bpm: [],
        activityIds: [],
        activities: {},
        startDate: null,
        endDate: null,
        days: 42,
        owed: 0,
        computedAt: 0,
        source: 'veloq',
      },
    },
    'fitness.curveSet': {
      curves: [{ power: powerCurve().curve, pace: null, hr: null }],
      checkpoints: [],
    },
  } satisfies Partial<DemoResults>;
}

const ZERO_PERIOD = { count: 0, duration: 0, distance: 0, climb: 0, load: 0, loadlessCount: 0 };

// ── Insights ──

type DemoCandidate = Result<'insights.data'>['candidates'][number];

function demoCandidate(
  fields: Pick<
    DemoCandidate,
    'category' | 'key' | 'args' | 'sourceDate' | 'priority' | 'confidence'
  > &
    Partial<DemoCandidate>
): DemoCandidate {
  return {
    sectionId: null,
    routeId: null,
    sportType: null,
    repetitionCount: null,
    signalDelta: null,
    direction: null,
    verdict: null,
    rows: [],
    history: [],
    changes: [],
    ...fields,
  };
}

function insights(): Result<'insights.data'> {
  const efforts = (best: number) =>
    Array.from({ length: 6 }, (_, at) => ({
      value: best + (5 - at) * 4,
      date: seconds(LIBRARY_END - (5 - at) * 21 * DAY),
      activityId: null,
      metricText: null,
      imperialText: null,
    }));
  const weeks: Result<'insights.data'>['weeklyTotals'] = [];
  for (let back = 25; back >= 0; back--) {
    const from = LIBRARY_END + DAY - (back + 1) * 7 * DAY;
    weeks.push({ start: seconds(from), stats: stats(from, from + 7 * DAY), partial: back === 0 });
  }
  const week = stats(LIBRARY_END - 6 * DAY, LIBRARY_END + DAY);
  const ranked = LOOPS.slice(0, 4).map((_, index) => ({
    sectionId: `section-${index}`,
    sectionName: SECTION_NAMES[index] ?? '',
    relevanceScore: 0.9 - index * 0.1,
    recencyScore: 0.7,
    improvementScore: 0.6,
    improvementChange: 0.04 - index * 0.02,
    improvementBasis: 'medianOfThree' as const,
    // The oldest of the six efforts the median windows compare.
    improvementSince: seconds(LIBRARY_END - 5 * 21 * DAY),
    anomalyScore: 0.1,
    engagementScore: 0.5,
    traversalCount: 12 - index * 2,
    bestTimeSecs: 240 + index * 50,
    medianRecentSecs: 252 + index * 52,
    daysSinceLast: 3 + index * 6,
    trend: index % 2 === 0 ? 1 : -1,
    recentEfforts: efforts(240 + index * 50),
    bestActivityId: null,
  }));
  return {
    blocks: [],
    currentWeek: week,
    previousWeek: stats(LIBRARY_END - 13 * DAY, LIBRARY_END - 6 * DAY),
    chronicPeriod: stats(LIBRARY_END - 27 * DAY, LIBRARY_END + DAY),
    chronicWeekAverage: {
      count: 5,
      totalDuration: 27_000,
      totalDistance: 130_000,
      totalTss: 330,
      loadlessCount: 0,
    },
    weeklyTotals: weeks,
    ftpTrend: SUMMARY.ftpTrend,
    runPaceTrend: emptyPace(),
    swimPaceTrend: emptyPace(),
    recentPrCounts: [{ sportType: 'Ride', count: 1 }],
    recentPrs: [
      {
        sectionId: 'section-0',
        sectionName: SECTION_NAMES[0] ?? '',
        bestTime: 238,
        bestEstimated: false,
        daysAgo: 5,
        achievedDate: seconds(LIBRARY_END - 5 * DAY),
        sportType: 'Ride',
        traversalCount: 12,
        standingCount: 1,
        percentileFaster: 92,
        previousBestTime: 246,
        previousBestDate: seconds(LIBRARY_END - 70 * DAY),
        deltaSeconds: -8,
        recentEfforts: efforts(238),
        encodedPolyline: encodeTrack(LOOPS[0]!.slice(10, 40)),
        bestActivityId: null,
      },
    ],
    sectionCount: LOOPS.length,
    sportTypes: ['Ride', 'Run'],
    rankedSections: [{ sportType: 'Ride', sections: ranked }],
    trendSections: [{ sportType: 'Ride', sections: ranked }],
    routeInsights: [],
    efficiencyTrends: [],
    hasStrengthData: false,
    strengthSeries: null,
    weekOverWeek: {
      metric: 'tss',
      current: week.totalTss,
      previous: stats(LIBRARY_END - 13 * DAY, LIBRARY_END - 6 * DAY).totalTss,
      ratio: 1.8,
      comparedStart: seconds(LIBRARY_END - 13 * DAY),
      direction: 'up',
      verdict: 'moved',
    },
    weekAgainstChronic: null,
    hrvTrend: null,
    hrvWithheldSince: null,
    recentSectionChanges: [],
    stalePrOpportunities: [],
    servedRides: 0,
    libraryEmpty: false,
    // The engine's record, volume and eFTP cards over the rows above, then its
    // section trend summary over `ranked`: faster rows first by gain, then
    // slower by smallest loss, and the bars in relevance order.
    candidates: [
      demoCandidate({
        category: 'section_pr',
        key: 'section_pr.record',
        args: [{ name: 'best_time', number: 238, text: null }],
        sourceDate: seconds(LIBRARY_END - 5 * DAY),
        sectionId: 'section-0',
        sportType: 'Ride',
        priority: 1,
        confidence: 1,
        rows: [{ id: 'section-0', sportType: 'Ride' }],
      }),
      demoCandidate({
        category: 'period_comparison',
        key: 'period_comparison.week',
        args: [
          { name: 'ratio', number: 1.8, text: null },
          { name: 'current', number: week.totalTss, text: null },
          {
            name: 'previous',
            number: stats(LIBRARY_END - 13 * DAY, LIBRARY_END - 6 * DAY).totalTss,
            text: null,
          },
          { name: 'metric', number: null, text: 'tss' },
        ],
        sourceDate: seconds(LIBRARY_END),
        priority: 2,
        confidence: 1,
        direction: 'up',
        verdict: 'moved',
      }),
      demoCandidate({
        category: 'fitness_milestone',
        key: 'fitness_milestone.eftp_up',
        args: [
          { name: 'change', number: 6, text: null },
          { name: 'latest', number: 252, text: null },
          { name: 'previous', number: 246, text: null },
        ],
        sourceDate: Math.floor(LIBRARY_END / 1000),
        priority: 2,
        confidence: 0.1,
        direction: 'up',
        verdict: 'improved',
      }),
      {
        category: 'section_trend',
        key: 'section_trend.summary',
        args: [
          { name: 'faster', number: 2, text: null },
          { name: 'slower', number: 2, text: null },
        ],
        sourceDate: seconds(LIBRARY_END - 3 * DAY),
        sectionId: null,
        routeId: null,
        sportType: null,
        priority: 3,
        confidence: 1,
        repetitionCount: 12,
        signalDelta: null,
        direction: 'flat',
        verdict: 'flat',
        rows: [0, 2, 1, 3].map((index) => ({ id: `section-${index}`, sportType: 'Ride' })),
        history: [],
        changes: ranked.map((section) => ({
          key: section.sectionId,
          value: section.improvementChange,
        })),
      },
    ],
    scores: [],
    dropped: [],
  };
}

/** The answers by method that are the same whatever the page asks. */
export function baseResults() {
  return {
    ...fitnessAnswers(),
    'insights.data': insights(),
    'feed.page': FEED,
    'feed.summary': SUMMARY,
    'feed.sparklines': SPARKS,
    'map.screen': MAP,
    'geo.routeLines': { text: routeLines(), packedLine: null },
    'geo.sections': { text: sectionLines(), packedLine: null },
    'geo.tracks': trackLines(),
    'heatmap.progress': { processed: ACTIVITIES.length, total: ACTIVITIES.length },
    'routes.screen': ROUTES,
    'settings.get': SETTINGS,
    'settings.profile': PROFILE,
    'settings.preferences': PREFERENCES,
    'status.sync': {
      state: 'idle',
      inFlight: 0,
      completed: 0,
      total: 0,
      stepItemsDone: 0,
      stepItemsTotal: 0,
      step: null,
      lastError: null,
      lastErrorReason: null,
      lastSuccessAt: isoLocal(LIBRARY_END),
      retryAtMs: null,
      tracks: null,
      heldBackInLastDownload: 0,
    },
    'status.coverage': {
      upstream: ACTIVITIES.length,
      fetched: ACTIVITIES.length,
      tracksUpstream: withTrack.length,
      tracksStored: withTrack.length,
    },
    'status.linkedDevices': {
      devices: [
        {
          id: '1',
          name: 'Studio laptop',
          createdAt: 1,
          lastSeenAt: null,
          expiresAt: 2_592_001,
          connectedSince: 2,
          kind: 'browser',
          scope: ['read', 'edit', 'import'],
          onlyDirect: false,
        },
        {
          id: '2',
          name: 'Desk',
          createdAt: 1,
          lastSeenAt: null,
          expiresAt: 2_592_001,
          connectedSince: null,
          kind: 'browser',
          scope: ['read'],
          onlyDirect: false,
        },
      ],
      thisBrowser: '1',
    },
    'status.connections': {
      connections: [
        {
          deviceId: '1',
          startedAt: Math.floor(LIBRARY_END / 1000) - 3600,
          endedAt: null,
          endReason: null,
          remoteAddress: '192.0.2.42',
          thisNetwork: true,
          country: null,
          route: 'direct',
          client: {
            kind: 'browser',
            browser: null,
            os: null,
            tool: null,
            toolVersion: null,
            keepsCopy: null,
          },
        },
        {
          deviceId: '1',
          startedAt: Math.floor(LIBRARY_END / 1000) - 86_400,
          endedAt: Math.floor(LIBRARY_END / 1000) - 86_000,
          endReason: 'closed',
          remoteAddress: '203.0.113.9',
          thisNetwork: false,
          country: 'CH',
          route: 'relay',
          client: null,
        },
      ],
    },
    'status.cache': {
      streamStoreBytes: 48_000_000,
      originalStoreBytes: 212_000_000,
      workingDataBytes: 31_000_000,
      activityYearCounts: [],
    },
    'status.library': {
      rows: [],
      byYear: [],
      bySource: [],
      total: {
        year: null,
        source: null,
        activities: 0,
        withTrack: 0,
        withStreams: 0,
        withOriginal: 0,
        streamBytes: 0,
        originalBytes: 0,
        firstStart: 0,
        lastStart: 0,
      },
      check: null,
      rebuilds: [],
      sources: [
        {
          kind: 'intervals',
          scheme: 'oauth',
          accountRef: null,
          enabled: true,
          state: 'connected',
          addedAt: 1_700_000_000,
          removedAt: null,
          lastSuccessAt: 1_700_000_000,
          lastError: null,
          lastErrorReason: null,
          needsAccess: false,
          run: 'idle',
        },
      ],
      state: {
        running: false,
        resumesAtMs: null,
        resumesKind: null,
        failed: [],
        lastSuccessAt: null,
        settled: false,
        rides: {
          returning: 0,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 0,
          imported: 0,
        },
        capabilities: [],
      },
    },
    'status.backup': {
      exportTrim: { around: 'ends', radiusM: 250, chosen: false },
      homeLat: null,
      homeLng: null,
      radiusM: null,
      suggestion: null,
      notRestored: 0,
      namesNotRestored: 0,
      recordBackupRun: null,
      lastBackupAt: null,
      destinations: [],
      sealed: false,
      recordSealed: false,
      scopes: ['metadata', 'activity', 'wellness'] as ('metadata' | 'activity' | 'wellness')[],
      ridesTotal: 0,
      ridesBackedUp: 0,
      monthsPending: 0,
      monthsTotal: 0,
      resealing: false,
      wellnessWrittenAt: null,
      ridesNoSourceReturns: 0,
      wellnessHeld: true,
      wellnessUnprotected: [],
      catchUp: null,
    },
    'status.jobsList': {
      rows: [],
      dailyLimit: null,
      stagedHistory: null,
      headline: { needsYou: 0, running: 0, waiting: 0 },
      recent: [],
    },
  } satisfies Partial<DemoResults>;
}
