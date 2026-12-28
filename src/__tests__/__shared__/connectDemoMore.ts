/**
 * The demo library's answers for everything beyond the feed, the map and the fitness
 * screens: one activity's detail, routes and sections with their passes, strength
 * sessions, recordings and the writes. Each is drawn from the same activities as the
 * base answers, so a route's attempts are the activities that ride it.
 */

import {
  ACTIVITIES,
  baseResults,
  DAY,
  LIBRARY_END,
  LOADS,
  LOOPS,
  ROUTE_NAMES,
  ROUTE_SPORT,
  SECTION_NAMES,
  bounds,
  encodeTrack,
  heatTilePng,
  isoLocal,
  labelsOf,
  lengthOf,
  newestFirst,
  seconds,
  sectionRows,
  singles,
  stats,
  streams,
  trackOf,
  type DemoActivity,
  type DemoResults,
  type Result,
} from './connectDemoBase';
import { helloOf } from './connectPhoneShim';

type Rows<T> = Record<string, T>;

const sectionPart = (index: number) => (LOOPS[index] ?? []).slice(10, 40);
const sectionLength = (index: number) => Math.round(lengthOf(sectionPart(index)));
const routeLength = (index: number) => Math.round(lengthOf(LOOPS[index] ?? []));
const onRoute = (index: number) => ACTIVITIES.filter((a) => a.route === index);
const speedOf = (a: DemoActivity) => a.distance / Math.max(1, a.seconds);

/** The seconds an activity took over the section of route `index`. */
const passTime = (a: DemoActivity, index: number) =>
  Math.max(20, Math.round(sectionLength(index) / (speedOf(a) * 1.08)));

const geoText = (features: unknown[]) => ({
  text: JSON.stringify({ type: 'FeatureCollection', features }),
  packedLine: null,
});

const lineFeature = (
  line: readonly (readonly [number, number])[],
  properties: Record<string, unknown> = {}
) => ({
  type: 'Feature',
  properties,
  geometry: { type: 'LineString', coordinates: line.map(([la, lo]) => [lo, la]) },
});

const range = (count: number) => Array.from({ length: count }, (_, at) => at);
const done: Result<'section.rename'> = { ok: true };

// ── One activity ──

const MAX_HR = 186;

function zoneBands(a: DemoActivity) {
  const shares = [0.12, 0.46, 0.24, 0.13, 0.05];
  const edges = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
  return shares.map((share, at) => ({
    zone: at + 1,
    minBpm: Math.round(MAX_HR * (edges[at] as number)),
    maxBpm: Math.round(MAX_HR * (edges[at + 1] as number)),
    seconds: Math.round(a.seconds * share),
    percent: Math.round(share * 100),
    share,
  }));
}

function powerBands(a: DemoActivity) {
  const shares = [0.2, 0.38, 0.22, 0.12, 0.05, 0.02, 0.01];
  const edges = [0, 140, 190, 228, 266, 304, 380];
  return shares.map((share, at) => ({
    zone: at + 1,
    minWatts: edges[at] as number,
    maxWatts: at === shares.length - 1 ? null : (edges[at + 1] as number),
    seconds: Math.round(a.seconds * share),
    percent: Math.round(share * 100),
    share,
  }));
}

function sumSeconds(bands: readonly { seconds: number }[]) {
  return bands.reduce((total, band) => total + band.seconds, 0);
}

const STRENGTH = [
  { category: 0, label: 'Bench press', equipment: 'barbell', base: 62 },
  { category: 28, label: 'Back squat', equipment: 'barbell', base: 85 },
  { category: 8, label: 'Deadlift', equipment: 'barbell', base: 105 },
  { category: 23, label: 'Bent-over row', equipment: 'barbell', base: 55 },
  { category: 24, label: 'Shoulder press', equipment: 'dumbbell', base: 24 },
  { category: 21, label: 'Pull-up', equipment: 'bodyweight', base: 0 },
  { category: 7, label: 'Biceps curl', equipment: 'dumbbell', base: 14 },
  { category: 19, label: 'Plank', equipment: 'bodyweight', base: 0 },
] as const;

const MUSCLES = [
  { slug: 'chest', region: 'upper' },
  { slug: 'deltoids', region: 'upper' },
  { slug: 'biceps', region: 'upper' },
  { slug: 'upper-back', region: 'upper' },
  { slug: 'abs', region: 'core' },
  { slug: 'quadriceps', region: 'lower' },
  { slug: 'gluteal', region: 'lower' },
  { slug: 'hamstring', region: 'lower' },
];

const strengthActivities = ACTIVITIES.filter((a) => a.sport.family === 'strength');

/** The exercises a strength activity holds: four or five, chosen by its position in the year. */
function exercisesOf(a: DemoActivity) {
  const at = strengthActivities.indexOf(a);
  const count = 4 + (at % 2);
  const progress = 1 + at * 0.004;
  return range(count).map((step) => {
    const spec = STRENGTH[(at * 3 + step) % STRENGTH.length] as (typeof STRENGTH)[number];
    return { spec, weight: Math.round(spec.base * progress * 2) / 2 };
  });
}

function exerciseSets(a: DemoActivity): Result<'activity.exerciseSets'> {
  const groups: Result<'activity.exerciseSets'>['groups'] = [];
  const sets: Result<'activity.exerciseSets'>['sets'] = [];
  let order = 0;
  const exercises = a.sport.family === 'strength' ? exercisesOf(a) : [];
  for (const { spec, weight } of exercises) {
    const mine = range(3).map((n) => {
      const timed = spec.category === 19;
      return {
        activityId: a.id,
        setOrder: order++,
        exerciseCategory: spec.category,
        exerciseName: null,
        displayName: spec.label,
        setType: 1,
        repetitions: timed ? null : 10 - n,
        weightKg: timed || weight === 0 ? null : weight + n * 2.5,
        durationSecs: timed ? 45 + n * 10 : null,
        startTime: seconds(a.start) + order * 150,
        recordedDisplayName: null,
        side: null,
      };
    });
    sets.push(...mine);
    groups.push({
      name: spec.label,
      exerciseCategory: spec.category,
      sets: mine,
      bestSet: mine[2] ?? null,
      restSeconds: [90, 90],
      hasReps: true,
      hasWeight: true,
      hasTime: true,
      bestSetStandsOut: true,
    });
  }
  return {
    sets,
    groups,
    activeSetCount: sets.length,
    exerciseCount: groups.length,
    totalVolumeKg: Math.round(
      sets.reduce((sum, s) => sum + (s.weightKg ?? 0) * (s.repetitions ?? 0), 0)
    ),
    totalDurationSecs: a.seconds,
    phoneRecorded: false,
    uploaded: false,
    replacementOwed: false,
    watchOffers: [],
    replacementParked: null,
  };
}

/** A swim speed as the engine writes it: per 100 m and per 100 yd, in whole seconds. */
function swimPace(speed: number) {
  const text = (metres: number) => {
    const seconds = Math.round(metres / speed);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  return { metricText: text(100), imperialText: text(91.44) };
}

function poolSwim(a: DemoActivity): Result<'activity.detail'>['poolSwim'] {
  const lengthCount = Math.max(8, Math.round(a.distance / 25));
  const lengths = range(Math.min(lengthCount, 60)).map((index) => {
    const elapsed = 28 + (index % 5) + (index > 40 ? 2 : 0);
    const strokes = 17 + (index % 3);
    return {
      index,
      active: true,
      stroke: 2,
      strokeKey: 'freestyle',
      elapsedSecs: elapsed,
      strokes,
      speedMps: 25 / elapsed,
      pace: swimPace(25 / elapsed),
      swolf: elapsed + strokes,
    };
  });
  const elapsed = lengths.reduce((sum, l) => sum + (l.elapsedSecs ?? 0), 0);
  return {
    state: 'read',
    poolLengthM: 25,
    poolUnit: 'metres',
    lengths,
    strokeTotals: [
      {
        stroke: 2,
        strokeKey: 'freestyle',
        lengths: lengths.length,
        distanceM: lengths.length * 25,
        elapsedSecs: elapsed,
        speedMps: (lengths.length * 25) / elapsed,
        pace: swimPace((lengths.length * 25) / elapsed),
        avgSwolf: 47,
      },
    ],
  };
}

function highlightsOf(a: DemoActivity): Result<'feed.highlights'> {
  const route = a.route;
  const prRoute = route !== null && newestFirst.find((x) => x.route === route) === a;
  return {
    indicators: [],
    sectionCounts: [],
    routeHighlights:
      route === null
        ? []
        : [
            {
              activityId: a.id,
              routeId: `route-${route}`,
              routeName: ROUTE_NAMES[route] ?? '',
              label: prRoute ? `${ROUTE_NAMES[route] ?? ''} PR` : (ROUTE_NAMES[route] ?? ''),
              isPr: prRoute,
              isRecentPr: prRoute && LIBRARY_END - a.start <= 14 * DAY,
              trend: prRoute ? 1 : 0,
              timeDeltaSeconds: prRoute ? -41 : 18,
              trendSeconds: null,
              usualGapSeconds: null,
              usualLossSeconds: null,
              prImprovementSeconds: prRoute ? 41 : null,
            },
          ],
    newGround: a.sport.gps ? [{ activityId: a.id, fraction: 0.12, tiles: 96, newTiles: 11 }] : [],
    strengthCards:
      a.sport.family === 'strength'
        ? [
            {
              activityId: a.id,
              settled: true,
              activeSetCount: 15,
              exerciseCount: 5,
              totalVolumeKg: 6200,
              muscles: MUSCLES.slice(0, 5).map((m, at) => ({
                slug: m.slug,
                intensity: 1 - at / 6,
              })),
            },
          ]
        : [],
  };
}

type SectionRow = Result<'routes.screen'>['sections'][number];

/** A section row as a link answer about one item carries it: without the ranks among all sections. */
function withoutRanks(row: SectionRow): Omit<SectionRow, 'rankScore' | 'sportRankScore'> {
  const { rankScore: _rank, sportRankScore: _sport, ...rest } = row;
  return rest;
}

function sectionObject(index: number): NonNullable<Result<'section.detail'>['section']> {
  const part = sectionPart(index);
  const passes = onRoute(index);
  const row = sectionRows()[index];
  return {
    id: `section-${index}`,
    sectionType: 'auto',
    name: SECTION_NAMES[index] ?? null,
    sportTypes: [ROUTE_SPORT[index] ?? 'Ride'],
    encodedPolyline: encodeTrack(part),
    distanceMeters: sectionLength(index),
    representativeActivityId: passes[0]?.id ?? null,
    activityIds: passes.map((a) => a.id),
    activityPortions: passes.map((a) => ({
      activityId: a.id,
      startIndex: 40,
      endIndex: 160,
      distanceMeters: sectionLength(index),
      direction: 'forward',
    })),
    visitCount: passes.length,
    lastDate: null,
    confidence: 0.9,
    observationCount: passes.length,
    averageSpread: 6.5,
    pointDensity: null,
    scale: null,
    isUserDefined: false,
    stability: 0.92,
    elevationGainM: row?.elevationGainM ?? null,
    avgGradePercent: row?.avgGradePercent ?? null,
    version: 3,
    updatedAt: isoLocal(LIBRARY_END),
    createdAt: isoLocal(LIBRARY_END - 300 * DAY),
    routeIds: [`route-${index}`],
    sourceActivityId: null,
    startIndex: null,
    endIndex: null,
    disabled: false,
    supersededBy: null,
    elevationLossM: row?.elevationLossM ?? null,
    elevationM: row?.elevationM ?? null,
    elevationIsLoss: row?.elevationIsLoss ?? false,
    maxGradePercent: row?.maxGradePercent ?? null,
    klass: null,
    isLift: false,
  };
}

function routeGroupOf(index: number): NonNullable<Result<'route.detail'>['group']> {
  const passes = onRoute(index);
  const timed = passes.map((a) => a.seconds);
  const best = passes.reduce((x, y) => (y.seconds < x.seconds ? y : x), passes[0] as DemoActivity);
  return {
    groupId: `route-${index}`,
    representativeId: passes[0]?.id ?? '',
    activityIds: passes.map((a) => a.id),
    bounds: bounds(LOOPS[index] ?? []),
    customName: ROUTE_NAMES[index] ?? null,
    bestTime: Math.min(...timed),
    avgTime: Math.round(timed.reduce((s, t) => s + t, 0) / timed.length),
    bestPace: speedOf(best),
    bestActivityId: best.id,
    representativeChosen: false,
  };
}

function activityDetail(a: DemoActivity): Result<'activity.detail'> {
  const route = a.route;
  const sets = a.sport.family === 'strength' ? exerciseSets(a).groups : [];
  const day = LOADS.find((d) => d.date === isoLocal(a.start).slice(0, 10));
  const speed = speedOf(a);
  const encounter =
    route === null
      ? []
      : [
          {
            sectionId: `section-${route}`,
            sectionType: 'auto',
            sectionName: SECTION_NAMES[route] ?? '',
            direction: 'forward',
            distanceMeters: sectionLength(route),
            startIndex: 40,
            lapTime: passTime(a, route),
            lapPace: speed,
            lapPaceMetricText: null,
            lapPaceImperialText: null,
            isPr: false,
            isRecentPr: false,
            isComplete: true,
            rank: 3,
            bestTime: Math.min(
              ...onRoute(route).map((x) => passTime(x, route)),
              passTime(a, route)
            ),
            bestPaceMetricText: null,
            bestPaceImperialText: null,
            visitCount: onRoute(route).length,
            historyTimes: onRoute(route)
              .slice(-8)
              .map((x) => passTime(x, route)),
            historyPaceMetricTexts: [],
            historyPaceImperialTexts: [],
            historyActivityIds: onRoute(route)
              .slice(-8)
              .map((x) => x.id),
            historyDates: onRoute(route)
              .slice(-8)
              .map((x) => seconds(x.start)),
          },
        ];
  return {
    exerciseGroups: sets,
    strengthRecord: null,
    liftPairing: null,
    watchQuestion: null,
    fitnessImpact: day
      ? {
          fitness: day.fitness,
          fatigue: day.fatigue,
          form: day.fitness - day.fatigue,
          fitnessDays: 42,
          fatigueDays: 7,
        }
      : null,
    fitnessStep: null,
    notificationClaim: null,
    hasGpsTrack: a.sport.gps,
    hasSamples: true,
    trackWithoutTimes: false,
    fitSource: 'rebuilt',
    fitKeptFrom: null,
    routeGroups: route === null ? [] : [routeGroupOf(route)],
    representativeSignature: '',
    matchedSections: route === null ? [] : [withoutRanks(sectionRows()[route] as SectionRow)],
    customSections: [],
    encounters: encounter,
    sectionCardCount: encounter.length,
    memberships: [],
    highlights: highlightsOf(a),
    sectionTraces:
      route === null
        ? []
        : [{ sectionId: `section-${route}`, encodedCoords: encodeTrack(sectionPart(route)) }],
    prSectionIds: [],
    preview: { records: [] },
    maxHr: MAX_HR,
    maxHrSource: 'sportSettings',
    hrZones: zoneBands(a),
    hrZoneSeconds: sumSeconds(zoneBands(a)),
    summary: {
      movingTime: a.seconds,
      elapsedTime: Math.round(a.seconds * 1.04),
      averageSpeed: speed,
      shownAverageSpeed: speed,
      shownAveragePaceMetricText: null,
      shownAveragePaceImperialText: null,
      maxSpeed: speed * 1.6,
      maxPaceMetricText: null,
      maxPaceImperialText: null,
      averageCadence: a.sport.type === 'Run' ? 168 : a.sport.type === 'Ride' ? 86 : null,
      cadenceUnit: a.sport.type === 'Run' ? 'stepsPerMinute' : 'rpm',
    },
    powerZones: a.avgPower ? powerBands(a) : [],
    powerZoneSeconds: a.avgPower ? sumSeconds(powerBands(a)) : 0,
    ledgerChanges: [],
    routeChanges: [],
    bestEfforts: [],
    changeState: 'unchanged',
    changedSectionCount: 0,
    intervalsId: a.id,
    poolSwim: a.sport.family === 'water' && !a.sport.gps ? poolSwim(a) : null,
    syncFailure: null,
    heldBack: null,
    stub: 'notStub',
    lostTrack: false,
    originalUnreadable: false,
    lostSeries: [],
    provenance: 'intervals',
    provenanceWriter: null,
    figuresOrigin: 'intervals',
    zonesOrigin: 'intervals',
    seriesOrigin: 'intervals',
    seriesComputedHere: false,
    weather: null,
    suppliedParts: [],
    filledSeries: [],
    placesSummary: { heldAt: [], attention: null },
    serverFigures: true,
    heatmapHidden: false,
    replacedClimb: null,
    edits: {
      edited: { name: null, sport: null, description: null, rpe: null },
      changes: [],
      source: { name: a.name, sport: a.sport.type, description: null, rpe: null },
      editedAt: null,
      joined: false,
    },
    labels: labelsOf(a),
    planSteps: [],
    planEntry: null,
    planStay: null,
    imagerySharp: null,
    terrainPose: null,
    terrainPosePanel: null,
    blocks: [],
  };
}

function activityRecord(a: DemoActivity): Result<'activity.record'> {
  return {
    record: {
      id: a.id,
      isDetail: true,
      name: a.name,
      sportType: a.sport.type,
      startDateLocal: isoLocal(a.start),
      description: null,
      deviceName: 'Wrist unit',
      movingTime: a.seconds,
      distance: a.distance,
      elevationGain: a.gain,
      avgHr: a.avgHr,
      maxHr: Math.round(a.avgHr * 1.18),
      avgPower: a.avgPower,
      maxPower: a.avgPower ? Math.round(a.avgPower * 3.1) : null,
      calories: Math.round(a.seconds * 0.2),
      trainingLoad: a.load,
      intensity: a.avgPower ? Math.round((a.avgPower / 252) * 1000) / 10 : null,
      ftp: a.avgPower ? 252 : null,
      eftp: a.avgPower ? 249 : null,
      trimp: Math.round(a.load * 1.4),
      strainScore: null,
      hrRecovery: 28,
      efficiencyFactor: a.avgPower ? Math.round((a.avgPower / a.avgHr) * 100) / 100 : null,
      decoupling: 2.4,
      hasWeather: false,
      weatherTemp: null,
      sensorTemp: null,
      feelsLike: null,
      windSpeed: null,
      streamTypes: a.sport.gps
        ? ['time', 'latlng', 'altitude', 'heartrate']
        : ['time', 'heartrate'],
    },
  };
}

/** A warm-up, four hard efforts with recoveries between, and a cool-down, as sample ranges of the streams. A ride only: any other activity holds none. */
function activityIntervals(a: DemoActivity): Result<'activity.intervals'> {
  if (a.sport.type !== 'Ride') return { intervals: { intervals: [] } };
  const samples = (LOOPS[0] as unknown[]).length * 4;
  const step = Math.floor(samples / 11);
  const power = a.avgPower ?? 0;
  const make = (at: number, kind: 'work' | 'recovery' | 'warmup' | 'cooldown') => ({
    id: at,
    kind,
    zone: kind === 'work' ? 4 : kind === 'recovery' ? 1 : 2,
    startTime: seconds(a.start) + Math.round((at * a.seconds) / 11),
    endTime: seconds(a.start) + Math.round(((at + 1) * a.seconds) / 11),
    startIndex: at * step,
    endIndex: (at + 1) * step - 1,
    averageWatts: power
      ? Math.round(power * (kind === 'work' ? 1.35 : kind === 'recovery' ? 0.6 : 0.8))
      : null,
    averageHeartrate: Math.round(a.avgHr * (kind === 'work' ? 1.12 : 0.9)),
    averageSpeed: speedOf(a) * (kind === 'work' ? 1.2 : 0.85),
    averageSpeedMetricText: null,
    averageSpeedImperialText: null,
    movingTime: Math.round(a.seconds / 11),
    distance: Math.round(a.distance / 11),
    label: kind === 'work' ? `Effort ${Math.ceil(at / 2)}` : null,
  });
  const kinds = [
    'warmup',
    'work',
    'recovery',
    'work',
    'recovery',
    'work',
    'recovery',
    'work',
    'recovery',
    'cooldown',
  ] as const;
  return { intervals: { intervals: kinds.map((kind, at) => make(at, kind)) } };
}

function activitySections(a: DemoActivity): Result<'activity.sections'> {
  return { sections: a.route === null ? [] : [sectionObject(a.route)] };
}

function activityOverlay(a: DemoActivity) {
  if (a.route === null) return geoText([]);
  const part = sectionPart(a.route);
  const best = onRoute(a.route).reduce(
    (x, y) => (passTime(y, a.route as number) < passTime(x, a.route as number) ? y : x),
    a
  );
  return geoText([
    lineFeature(part, { kind: 'section', id: `section-${a.route}` }),
    lineFeature(part.slice(4, 24), { kind: 'portion', id: `section-${a.route}` }),
    ...(best === a
      ? [
          {
            type: 'Feature',
            properties: { kind: 'pr', id: `section-${a.route}` },
            geometry: {
              type: 'Point',
              coordinates: [(part[0] as [number, number])[1], (part[0] as [number, number])[0]],
            },
          },
        ]
      : []),
  ]);
}

// ── Routes and sections ──

type Attempt = { a: DemoActivity; time: number };

const attemptsOn = (index: number): Attempt[] =>
  onRoute(index).map((a) => ({ a, time: passTime(a, index) }));

const CURVE_POINTS = 40;

/**
 * Each attempt's time ahead of (negative) or behind (positive) the fastest one along the route:
 * zero at the start, the whole gap at the end, a gentle wobble between. The typical line is the
 * median of the others.
 */
function deltaCurves(
  attempts: Attempt[],
  distance: number
): Result<'section.performance'>['curves'] {
  const reference = attempts.reduce((x, y) => (y.time < x.time ? y : x), attempts[0] as Attempt);
  const along = (time: number, index: number) =>
    range(CURVE_POINTS).map((k) => {
      const share = k / (CURVE_POINTS - 1);
      return (time - reference.time) * (share + 0.06 * Math.sin(share * 9 + index));
    });
  const lines = attempts.map((attempt, index) => along(attempt.time, index));
  const others = lines.filter((_, index) => attempts[index] !== reference);
  const median = (values: number[]) => {
    const sorted = [...values].sort((x, y) => x - y);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
  };
  return {
    gridStepM: distance / (CURVE_POINTS - 1),
    splitStepM: distance / 10,
    sectionLengthM: distance,
    forward: {
      referenceActivityId: reference.a.id,
      referenceSource: 'record',
      laps: attempts.map((attempt, index) => ({
        activityId: attempt.a.id,
        startIndex: 40,
        activityDate: seconds(attempt.a.start),
        deltaSecs: singles(lines[index] as number[]),
        splitDeltaSecs: singles([]),
        splitSecs: singles([]),
        endDeltaSecs: attempt.time - reference.time,
      })),
      missing: [],
      peakDeltaSecs: Math.max(...lines.flat().map(Math.abs)),
      splitSummary: {
        medianSecs: singles(range(10).map((k) => (reference.time / 10) * (1 + 0.04 * Math.sin(k)))),
        lowerQuartileSecs: singles(
          range(10).map((k) => (reference.time / 10) * (0.97 + 0.04 * Math.sin(k)))
        ),
        upperQuartileSecs: singles(
          range(10).map((k) => (reference.time / 10) * (1.03 + 0.04 * Math.sin(k)))
        ),
        laps: range(attempts.length),
      },
      typicalDeltaSecs: singles(
        range(CURVE_POINTS).map((k) => median(others.map((line) => line[k] as number)))
      ),
      previousRecord: null,
      defaultReference: 'record',
    },
    reverse: null,
  };
}

/**
 * The streams of the attempts along a line on the grid the delta curves use: each attempt's
 * speed holds its average with a gentle swell, heart rate drifts up with the effort, and the line
 * climbs to a crest and falls away. One script answers every ask, so it holds every attempt and the
 * page picks the laps it chose.
 */
function lapSeries(
  attempts: Attempt[],
  distance: number,
  startIndex: number
): Result<'section.series'> {
  const grid = range(CURVE_POINTS);
  const share = (k: number) => k / (CURVE_POINTS - 1);
  const quickest = Math.min(...attempts.map((attempt) => attempt.time));
  return {
    gridStepM: distance / (CURVE_POINTS - 1),
    lengthM: distance,
    profile: {
      elevationM: singles(grid.map((k) => 120 + 60 * Math.sin(share(k) * Math.PI))),
      gradePercent: singles(grid.map((k) => 8 * Math.cos(share(k) * Math.PI))),
    },
    laps: attempts.map((attempt, index) => {
      const mean = distance / Math.max(1, attempt.time);
      return {
        activityId: attempt.a.id,
        startIndex,
        direction: 'same',
        speed: singles(grid.map((k) => mean * (1 + 0.1 * Math.sin(share(k) * 7 + index)))),
        heartRate: singles(grid.map((k) => 128 + 22 * share(k) + 3 * Math.sin(k + index))),
        power: singles(grid.map((k) => 190 + 40 * Math.sin(share(k) * 5 + index))),
        cadence: singles(grid.map((k) => 84 + 6 * Math.sin(share(k) * 3 + index))),
        cadenceUnit: 'rpm',
        timeGap: singles(grid.map((k) => (attempt.time - quickest) * share(k))),
      };
    }),
    missing: [],
  };
}

/** Grid points of the demo's trend band, and its kernel's width in seconds. */
const TREND_POINTS = 12;
const TREND_BANDWIDTH = (60 * DAY) / 1000;

/**
 * The demo's trend band over the attempts: a Gaussian-weighted mean of the times on a grid of dates,
 * with one weighted standard deviation either side. Null with fewer than two attempts.
 */
function demoTrendBand(
  attempts: Attempt[]
): Result<'section.performance'>['trendCurves']['forwardTime'] {
  if (attempts.length < 2) return null;
  const dates = attempts.map(({ a }) => seconds(a.start));
  const first = Math.min(...dates);
  const last = Math.max(...dates);
  return range(TREND_POINTS).map((step) => {
    const at = first + ((last - first) * step) / (TREND_POINTS - 1);
    const weights = dates.map((date) => Math.exp(-(((date - at) / TREND_BANDWIDTH) ** 2) / 2));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const mean =
      attempts.reduce((sum, { time }, i) => sum + (weights[i] as number) * time, 0) / total;
    const variance =
      attempts.reduce((sum, { time }, i) => sum + (weights[i] as number) * (time - mean) ** 2, 0) /
      total;
    const spread = Math.sqrt(variance);
    return { time: Math.round(at), value: mean, lower: mean - spread, upper: mean + spread };
  });
}

/** A time band as a speed band over a distance: slower times are lower speeds. */
function speedBandOf(
  band: Result<'section.performance'>['trendCurves']['forwardTime'],
  distance: number
): Result<'section.performance'>['trendCurves']['forwardSpeed'] {
  return (
    band?.map((point) => ({
      time: point.time,
      value: distance / point.value,
      lower: distance / point.upper,
      upper: distance / point.lower,
    })) ?? null
  );
}

function performanceData(
  attempts: Attempt[],
  distance: number,
  sport: string
): Result<'section.performance'> {
  // The second quickest attempt cut the corner: a tenth short of the section's usual distance,
  // outside the five per cent band, so it is shown and never the record.
  const shortcutId =
    attempts.length > 3 ? [...attempts].sort((x, y) => x.time - y.time)[1]?.a.id : undefined;
  const records = attempts.map(({ a, time }) => ({
    activityId: a.id,
    activityName: a.name,
    activityDate: seconds(a.start),
    laps: [
      {
        id: `${a.id}-0`,
        activityId: a.id,
        time,
        pace: (a.id === shortcutId ? distance * 0.9 : distance) / time,
        distance: a.id === shortcutId ? distance * 0.9 : distance,
        direction: 'forward',
        startIndex: 40,
        endIndex: 160,
        avgHr: a.avgHr,
        avgPower: a.avgPower,
        coverage: 1,
        excluded: false,
        outsideDistanceBand: a.id === shortcutId,
        matchPercentage: 96,
        isRecord: false,
        isRecentRecord: false,
        estimated: false,
        vamMPerH: null,
        verticalWPerKg: null,
        paceText: null,
      },
    ],
    lapCount: 1,
    bestTime: time,
    bestPace: distance / time,
    bestPaceText: null,
    bestForwardTime: time,
    bestReverseTime: null,
    bestEstimated: false,
    avgTime: time,
    avgPace: distance / time,
    avgPaceText: null,
    direction: 'forward',
    sectionDistance: distance,
  }));
  const best = records.reduce((x, y) => (y.bestTime < x.bestTime ? y : x), records[0] as never);
  const times = attempts.map((t) => t.time);
  const average = Math.round(times.reduce((s, t) => s + t, 0) / times.length);
  const fastest = Math.min(...times);
  const slowest = Math.max(...times);
  const width = Math.max(1, Math.ceil((slowest - fastest) / 8));
  const counts = range(9).map(
    (bin) => times.filter((t) => Math.floor((t - fastest) / width) === bin).length
  );
  const years = [...new Set(attempts.map((t) => new Date(t.a.start).getUTCFullYear()))];
  const bestOf = (list: Attempt[]) => {
    const top = list.reduce((x, y) => (y.time < x.time ? y : x), list[0] as Attempt);
    return {
      count: list.length,
      bestTime: top.time,
      bestPace: distance / top.time,
      bestPaceText: null,
      bestActivityId: top.a.id,
      bestActivityName: top.a.name,
    };
  };
  const progression: Result<'section.performance'>['recordProgression']['forward'] = [];
  let record = Infinity;
  for (const t of attempts) {
    if (t.time < record) {
      progression.push({
        activityId: t.a.id,
        lapId: `${t.a.id}-0`,
        activityDate: seconds(t.a.start),
        sectionTime: t.time,
        speed: distance / t.time,
        improvementSecs: Number.isFinite(record) ? record - t.time : null,
        improvementSpeed: null,
        improvementPace: null,
      });
      record = t.time;
    }
  }
  const ranked = attempts
    .map((t, at) => ({ t, at }))
    .sort((x, y) => x.t.time - y.t.time || x.at - y.at)
    .map(({ t }) => t);
  const rankOf = new Map(ranked.map((t, at) => [t.a.id, at + 1]));
  const bestEfforts = ranked.slice(0, 5).map((t, at) => ({
    rank: at + 1,
    activityId: t.a.id,
    lapId: `${t.a.id}-0`,
    activityName: t.a.name,
    activityDate: seconds(t.a.start),
    timeSecs: t.time,
    speed: distance / t.time,
    paceText: null,
    avgHr: t.a.avgHr,
    avgPower: t.a.avgPower,
    isRecord: attempts.length > 1 && t.time === fastest,
    isRecentRecord: false,
    estimated: false,
  }));
  const median = (three: number[]) => [...three].sort((x, y) => x - y)[1] as number;
  const n = times.length;
  const [earlier, later, basis] =
    n >= 6
      ? [median(times.slice(n - 6, n - 3)), median(times.slice(n - 3)), 'medianOfThree' as const]
      : n >= 3
        ? [times[0] as number, times[n - 1] as number, 'firstToLast' as const]
        : [0, 0, null];
  // The oldest effort the improvement compared: the sixth from the newest, or the first.
  const comparedFrom = attempts[n >= 6 ? n - 6 : 0];
  const falls = progression.slice(1);
  return {
    sportType: sport,
    sportCounts: [{ sportType: sport, count: attempts.length }],
    calendarSummary: {
      years: years.map((year) => {
        const inYear = attempts.filter((t) => new Date(t.a.start).getUTCFullYear() === year);
        return {
          year,
          traversalCount: inYear.length,
          activityCount: inYear.length,
          forward: bestOf(inYear),
          reverse: null,
          months: [...new Set(inYear.map((t) => new Date(t.a.start).getUTCMonth()))].map((m) => {
            const inMonth = inYear.filter((t) => new Date(t.a.start).getUTCMonth() === m);
            return {
              month: m + 1,
              traversalCount: inMonth.length,
              activityCount: inMonth.length,
              forward: bestOf(inMonth),
              reverse: null,
            };
          }),
        };
      }),
      forwardPr: bestOf(attempts),
      reversePr: null,
      forwardPrIsRecent: false,
      reversePrIsRecent: false,
      sectionDistance: distance,
    },
    performances: {
      records,
      bestForwardRecord: best,
      bestReverseRecord: null,
      bestForwardIsPr: true,
      bestReverseIsPr: false,
      outingCopies: [],
      forwardStats: {
        avgTime: average,
        lastActivity: seconds((attempts[attempts.length - 1] as Attempt).a.start),
        count: attempts.length,
        avgSpeed: distance / average,
        avgPaceText: null,
        outsideBandCount: shortcutId === undefined ? 0 : 1,
      },
      reverseStats: null,
    },
    chartData: {
      points: attempts.map((t) => ({
        lapId: `${t.a.id}-0`,
        activityId: t.a.id,
        activityName: t.a.name,
        activityDate: seconds(t.a.start),
        speed: distance / t.time,
        speedPace: null,
        sectionTime: t.time,
        sectionDistance: distance,
        direction: 'forward',
        isBest: t.time === fastest,
        isRecentBest: false,
        avgPower: t.a.avgPower,
        outsideDistanceBand: t.a.id === shortcutId,
        matchPercentage: 96,
        offScale: 'none' as const,
        recordGapSecs: t.time - fastest,
        recordGapSpeed: distance / fastest - distance / t.time,
        recordGapPace: null,
        estimated: false,
        rank: rankOf.get(t.a.id) ?? null,
      })),
      minSpeed: distance / slowest,
      maxSpeed: distance / fastest,
      hasReverseRuns: false,
      bestTimeSecs: fastest,
      bestTimeEstimated: false,
      bestTimeIsRecord: false,
      firstActivityDate: seconds((attempts[0] as Attempt).a.start),
      lastActivityDate: seconds((attempts[attempts.length - 1] as Attempt).a.start),
      totalActivities: attempts.length,
    },
    excludedPoints: [],
    lapRecords: records,
    bestForwardIsRecord: true,
    bestReverseIsRecord: false,
    bestForwardIsRecentRecord: false,
    bestReverseIsRecentRecord: false,
    trendCurves: {
      forwardSpeed: speedBandOf(demoTrendBand(attempts), distance),
      forwardTime: demoTrendBand(attempts),
      reverseSpeed: null,
      reverseTime: null,
    },
    histograms: {
      forward: {
        startSecs: fastest,
        binWidthSecs: width,
        counts,
        edgeSpeeds: null,
        edgePace: null,
        binned: attempts.length,
        unbinnedOutsideBand: 0,
      },
      reverse: null,
    },
    correlations: [
      {
        direction: 'same',
        variable: 'ctl',
        familySize: 2,
        strength: 'moderate',
        fasterWhen: 'lower',
        largestN: 18,
        reading: 'none',
        attemptsNeeded: null,
        demoted: false,
        hrvSources: [],
        result: { mover: { r: -0.42, n: 18, low: -0.7, high: -0.05 } },
      },
      {
        direction: 'same',
        variable: 'hrv',
        familySize: 2,
        strength: 'none',
        fasterWhen: null,
        largestN: 18,
        reading: 'none',
        attemptsNeeded: null,
        demoted: false,
        hrvSources: [],
        result: { inconclusive: { r: 0.12, n: 18, low: -0.35, high: 0.55 } },
      },
    ],
    correlationFloor: 0.3,
    curves: attempts.length > 1 ? deltaCurves(attempts, distance) : null,
    curvesPending: false,
    efficiencyTrend: {
      sectionId: 'demo-section',
      sportType: 'Run',
      sectionName: 'Demo section',
      points: [],
      hrChangeIntervalBpm: 2,
      comparison: null,
      effortsNeeded: 0,
      direction: 'improving',
      hrChangeBpm: -2.5,
      effortCount: attempts.length,
      referencePaceSecsPerKm: 300,
      referencePowerWatts: null,
      signalDelta: null,
    },
    scatterFocus: { forward: null, reverse: null },
    recordProgression: { forward: progression, reverse: [] },
    forwardLine: best
      ? {
          bestTimeSecs: best.bestTime,
          bestEstimated: false,
          bestIsRecord: attempts.length > 1,
          bestIsRecentRecord: false,
          bestPaceText: null,
          recordTimeSecs: attempts.length > 1 ? best.bestTime : null,
          recordActivityId: attempts.length > 1 ? best.activityId : null,
          recordPaceText: null,
          avgTimeSecs: average,
          avgPaceText: null,
        }
      : null,
    reverseLine: null,
    preview: { best: null, latest: null },
    bestEfforts: { forward: bestEfforts, reverse: [] },
    progress: {
      forward:
        n > 0
          ? {
              effortCount: n,
              improvementChange: basis && earlier > 0 ? (earlier - later) / earlier : null,
              improvementBasis: basis && earlier > 0 ? basis : null,
              improvementSince:
                basis && earlier > 0 && comparedFrom ? seconds(comparedFrom.a.start) : null,
              recordFalls: falls.length,
              latestRecordFall: falls[falls.length - 1]?.activityDate ?? null,
            }
          : null,
      reverse: null,
    },
    gradeAdjusted: null,
    // Every demo attempt runs forward, so no run has two directions to bring together.
    gradeAdjustedWithheld: !sport.endsWith('Run')
      ? 'sport'
      : n > 0
        ? 'oneDirection'
        : 'tooFewAttempts',
  };
}

function routeAttempts(index: number): Result<'route.attempts'> {
  const list = onRoute(index);
  // The engine's place and gap: a place is one more than the attempts that took less time, a tie
  // for first shows second, and a lone attempt has none.
  const quickest = Math.min(...list.map((a) => a.seconds));
  const placeOf = (seconds: number) => {
    if (list.length < 2) return null;
    const place = 1 + list.filter((a) => a.seconds < seconds).length;
    return place === 1 && list.filter((a) => a.seconds === seconds).length > 1 ? 2 : place;
  };
  const performances = list.map((a, at) => ({
    activityId: a.id,
    name: a.name,
    date: seconds(a.start),
    speed: speedOf(a),
    paceText: null,
    duration: Math.round(a.seconds * 1.04),
    movingTime: a.seconds,
    distance: a.distance,
    elevationGain: a.gain,
    avgHr: a.avgHr,
    avgPower: a.avgPower,
    isCurrent: at === list.length - 1,
    direction: 'forward',
    matchPercentage: 97,
    outsideDistanceBand: false,
    isRecord: false,
    rank: placeOf(a.seconds),
    gap: a.seconds - quickest,
  }));
  const best = performances.reduce(
    (x, y) => (y.movingTime < x.movingTime ? y : x),
    performances[0] as never
  );
  const times = list.map((a) => a.seconds);
  const fastest = Math.min(...times);
  const width = Math.max(1, Math.ceil((Math.max(...times) - fastest) / 8));
  return {
    performances,
    activityMetrics: list.map((a) => ({
      activityId: a.id,
      name: a.name,
      date: seconds(a.start),
      distance: a.distance,
      movingTime: a.seconds,
      elapsedTime: Math.round(a.seconds * 1.04),
      elevationGain: a.gain,
      avgHr: a.avgHr,
      avgPower: a.avgPower,
      sportType: a.sport.type,
      trainingLoad: a.load,
      ftp: a.avgPower ? 252 : null,
    })),
    best,
    bestForward: best,
    bestReverse: null,
    currentDirectionBest: best,
    forwardStats: {
      avgTime: Math.round(times.reduce((s, t) => s + t, 0) / times.length),
      lastActivity: seconds((list[list.length - 1] as DemoActivity).start),
      count: list.length,
      avgSpeed: routeLength(index) / (times.reduce((s, t) => s + t, 0) / times.length),
      avgPaceText: null,
      outsideBandCount: 0,
    },
    reverseStats: null,
    currentRank: 4,
    attemptCount: list.length,
    percentileRank: 71,
    trendCurves: { forwardSpeed: null, forwardTime: null, reverseSpeed: null, reverseTime: null },
    histograms: {
      forward: {
        startSecs: fastest,
        binWidthSecs: width,
        counts: range(9).map(
          (bin) => times.filter((t) => Math.floor((t - fastest) / width) === bin).length
        ),
        edgeSpeeds: null,
        edgePace: null,
        binned: list.length,
        unbinnedOutsideBand: 0,
      },
      reverse: null,
    },
  };
}

function routeDetail(index: number): Result<'route.detail'> {
  const list = onRoute(index);
  return {
    group: routeGroupOf(index),
    distanceMeters: routeLength(index),
    elevationGainMeters: Math.round((routeLength(index) / 1000) * 11),
    encodedRepresentative: encodeTrack(LOOPS[index] ?? []),
    excludedAttempts: [],
    mapSignatures: list.slice(-6).map((a) => {
      const track = trackOf(a);
      return {
        activityId: a.id,
        encodedCoords: encodeTrack(track),
        centerLat: (track[0] as [number, number])[0],
        centerLng: (track[0] as [number, number])[1],
      };
    }),
    imagerySharp: null,
    missingTimeStreamIds: [],
    blocks: [
      { id: 'stats', shown: true, anchor: false, sportFamilies: [] },
      { id: 'directions', shown: true, anchor: false, sportFamilies: [] },
      { id: 'performance', shown: true, anchor: true, sportFamilies: [] },
      { id: 'calendar', shown: true, anchor: false, sportFamilies: [] },
      { id: 'history', shown: true, anchor: false, sportFamilies: [] },
      { id: 'export', shown: true, anchor: false, sportFamilies: [] },
    ],
    historyCount: 0,
    recordedSince: null,
    retirement: null,
  };
}

function sectionEventDetails(
  partial: Partial<NonNullable<Result<'section.history'>['history'][number]['details']>>
): NonNullable<Result<'section.history'>['history'][number]['details']> {
  return {
    around: [],
    forkAround: [],
    prs: [],
    prFrom: null,
    prTo: null,
    prSport: null,
    prDirection: null,
    siblings: [],
    version: null,
    reanchoredFrom: null,
    reanchoredTo: null,
    moved: null,
    splitFrom: null,
    splitInto: [],
    boundaries: [],
    summary: null,
    memberCount: null,
    sportFrom: null,
    sportTo: null,
    ...partial,
  };
}

/** The hover card of an activity: its figures, a thinned track, a profile, its sections and its route. */
function activityPreview(a: DemoActivity): Result<'activity.preview'> {
  const route = a.route;
  const detail = activityDetail(a);
  const track = a.route === null ? [] : trackOf(a);
  const step = Math.max(1, Math.ceil(track.length / 100));
  const passes = route === null ? [] : onRoute(route);
  return {
    id: a.id,
    name: a.name,
    sportType: a.sport.type,
    date: seconds(a.start),
    distanceMeters: a.distance,
    movingTimeSecs: a.seconds,
    elevationGainM: a.gain,
    avgHr: a.avgHr,
    avgPower: a.avgPower,
    trainingLoad: a.load,
    hasGpsTrack: a.sport.gps,
    hasSamples: true,
    fitSource: 'rebuilt',
    fitKeptFrom: null,
    track: track.length < 2 ? '' : encodeTrack(track.filter((_, at) => at % step === 0)),
    profile:
      route === null || a.gain <= 0
        ? []
        : Array.from({ length: 200 }, (_, at) => 100 + (a.gain * (1 + Math.sin(at / 20))) / 2),
    sections: detail.encounters.map((e) => ({
      id: e.sectionId,
      name: e.sectionName,
      direction: e.direction,
      distanceMeters: e.distanceMeters,
      lapTimeSecs: e.lapTime,
      isRecord: e.isPr,
    })),
    route:
      route === null
        ? null
        : {
            id: `route-${route}`,
            name: ROUTE_NAMES[route] ?? null,
            rank: 1 + passes.filter((x) => x.seconds < a.seconds).length,
            attempts: passes.length,
            excluded: false,
          },
  };
}

/** Where a route stands: its best, its outings and its newest attempt. */
function routeStanding(index: number): Result<'route.standing'> {
  const passes = onRoute(index);
  const best = passes.reduce((x, y) => (y.seconds < x.seconds ? y : x), passes[0] as DemoActivity);
  const newest = passes[passes.length - 1] as DemoActivity;
  const mean = passes.reduce((sum, a) => sum + a.seconds, 0) / passes.length;
  return {
    id: `route-${index}`,
    name: ROUTE_NAMES[index] ?? null,
    sportType: ROUTE_SPORT[index] ?? 'Ride',
    distanceMeters: routeLength(index),
    attempts: passes.length,
    best: {
      forward: {
        activityId: best.id,
        activityName: best.name,
        date: seconds(best.start),
        timeSecs: best.seconds,
        isRecord: true,
      },
      reverse: null,
    },
    recent: passes.slice(-STANDING_RECENT).reverse().map(recentAttempt),
    trend: {
      windowDays: 365,
      forward: {
        count: passes.length,
        avgTimeSecs: mean,
        trendStartSecs: (passes[0] as DemoActivity).seconds,
        trendEndSecs: newest.seconds,
      },
      reverse: null,
    },
  };
}

/** The newest attempts the standing reads list, as many as the page asks for. */
const STANDING_RECENT = 12;

const recentAttempt = (a: DemoActivity) => ({
  activityId: a.id,
  activityName: a.name,
  date: seconds(a.start),
  timeSecs: a.seconds,
  speed: speedOf(a),
  paceText: null,
  direction: 'same',
});

function sectionStanding(id: string, index: number): Result<'section.standing'> {
  const row = sectionRows()[index];
  return {
    id,
    name: row?.name ?? null,
    sportType: ROUTE_SPORT[index] ?? 'Ride',
    distanceMeters: sectionLength(index),
    elevationGainM: null,
    traversalCount: row?.visitCount ?? 0,
    best: { forward: null, reverse: null },
    recent: attemptsOn(index)
      .slice(-STANDING_RECENT)
      .reverse()
      .map(({ a, time }) => ({ ...recentAttempt(a), timeSecs: time })),
    trend: { windowDays: 365, forward: null, reverse: null },
  };
}

/** One page of a route's history: it formed, then an outing joined it, with its own name for the line. */
function routeHistory(index: number): Result<'route.history'> {
  const passes = onRoute(index);
  const first = passes[0] as DemoActivity;
  const last = passes[passes.length - 1] as DemoActivity;
  const base = {
    quietCount: 0,
    countBefore: null,
    countAfter: null,
    activitiesIn: [],
    activitiesOut: [],
    routes: [],
    referenceAfter: null,
    lengthBefore: null,
    lengthAfter: null,
    nameBefore: null,
    nameAfter: null,
  };
  return {
    events: [
      {
        ...base,
        id: index * 10 + 2,
        at: isoLocal(LIBRARY_END - 20 * DAY),
        kind: 'joined',
        countBefore: passes.length - 1,
        countAfter: passes.length,
        activitiesIn: [{ id: last.id, name: last.name }],
      },
      {
        ...base,
        id: index * 10 + 1,
        at: isoLocal(LIBRARY_END - 300 * DAY),
        kind: 'formed',
        countAfter: 1,
        activitiesIn: [{ id: first.id, name: first.name }],
        referenceAfter: { id: first.id, name: first.name },
        lengthAfter: routeLength(index),
      },
    ],
    nextBefore: null,
  };
}

function sectionHistory(index: number): Result<'section.history'> {
  const attempts = attemptsOn(index);
  const best = Math.min(...attempts.map((t) => t.time));
  const sport = ROUTE_SPORT[index] ?? 'Ride';
  return {
    history: [
      {
        id: index * 10 + 1,
        at: isoLocal(LIBRARY_END - 300 * DAY),
        kind: 'formed',
        details: null,
        geometryVersion: 1,
        quietCount: 0,
        quietFrom: null,
        quietTo: null,
      },
      {
        id: index * 10 + 2,
        at: isoLocal(LIBRARY_END - 140 * DAY),
        kind: 'recut',
        details: sectionEventDetails({ version: 2, moved: false }),
        geometryVersion: 2,
        quietCount: 0,
        quietFrom: null,
        quietTo: null,
      },
      {
        id: index * 10 + 3,
        at: isoLocal(LIBRARY_END - 20 * DAY),
        kind: 'pr_rebased',
        details: sectionEventDetails({
          prs: [{ sport, direction: 'forward', time: best }],
          prFrom: best + 9,
          prTo: best,
          prSport: sport,
          prDirection: 'forward',
        }),
        geometryVersion: 2,
        quietCount: 0,
        quietFrom: null,
        quietTo: null,
      },
    ],
    geometryVersions: [
      {
        version: 1,
        createdAt: isoLocal(LIBRARY_END - 300 * DAY),
        milestone: true,
        pinned: false,
        lengthMetres: sectionLength(index),
        eventId: index * 10 + 1,
        eventKind: 'formed',
      },
      {
        version: 2,
        createdAt: isoLocal(LIBRARY_END - 140 * DAY),
        milestone: false,
        pinned: false,
        lengthMetres: sectionLength(index),
        eventId: index * 10 + 2,
        eventKind: 'recut',
      },
    ],
    pinnedVersion: null,
    names: attempts.map((t) => ({
      activityId: t.a.id,
      name: t.a.name,
      date: seconds(t.a.start),
    })),
  };
}

/** The track of the ride a section was cut from, and where the section's line runs on it. */
function sectionExtension(index: number): Result<'section.extensionTrack'> {
  const reference = onRoute(index)[0];
  const part = sectionPart(index);
  return {
    activityId: reference?.id ?? '',
    encodedTrack: encodeTrack(reference ? trackOf(reference) : (LOOPS[index] ?? [])),
    sectionStartIdx: 10,
    sectionEndIdx: 10 + part.length - 1,
  };
}

/** A neighbouring section that shares most of this one's ground, drawn a few metres to one side of it. */
function mergeCandidate(index: number): Result<'section.detail'>['mergeCandidates'][number] {
  const other = (index + 1) % LOOPS.length;
  return {
    sectionId: `section-${other}`,
    name: SECTION_NAMES[other] ?? null,
    sportTypes: [ROUTE_SPORT[other] ?? 'Ride'],
    distanceMeters: sectionLength(index) - 120,
    visitCount: onRoute(other).length,
    overlapPct: 62,
    centerDistanceMeters: 55,
    encodedPolyline: encodeTrack(
      sectionPart(index).map(([lat, lng]) => [lat + 0.0005, lng + 0.0004] as [number, number])
    ),
  };
}

function sectionDetail(index: number): Result<'section.detail'> {
  const history = sectionHistory(index);
  const part = sectionPart(index);
  return {
    section: sectionObject(index),
    retirement: null,
    mergeCandidates: [mergeCandidate(index)],
    excludedActivityIds: [],
    hasOriginalBounds: true,
    activityRows: onRoute(index).map((a) => ({
      activityId: a.id,
      name: a.name,
      sportType: a.sport.type,
      startTime: seconds(a.start),
      distance: a.distance,
      movingTime: a.seconds,
      averageSpeed: speedOf(a),
    })),
    mapSignatures: onRoute(index)
      .slice(-6)
      .map((a) => ({
        activityId: a.id,
        encodedCoords: encodeTrack(part),
        centerLat: (part[0] as [number, number])[0],
        centerLng: (part[0] as [number, number])[1],
      })),
    missingTimeStreamIds: [],
    historyCount: history.history.length,
    geometryVersions: history.geometryVersions,
    imagerySharp: null,
    startReason: null,
    endReason: null,
    pinnedVersion: null,
    waiting: [],
    blocks: [
      { id: 'performance', shown: true, anchor: true, sportFamilies: [] },
      { id: 'calendar', shown: true, anchor: false, sportFamilies: [] },
      { id: 'laps', shown: true, anchor: false, sportFamilies: [] },
      { id: 'history', shown: true, anchor: false, sportFamilies: [] },
      { id: 'export', shown: true, anchor: false, sportFamilies: [] },
    ],
  };
}

// ── Strength ──

const summaryWeek = (start: number, scale: number): Result<'strength.screen'>['summary'] => {
  const volumes = MUSCLES.map((m, at) => {
    const sets = Math.round((9 - at) * scale);
    return {
      slug: m.slug,
      primarySets: sets,
      secondarySets: Math.round(sets / 3),
      weightedSets: sets + sets / 6,
      totalReps: sets * 9,
      volume: sets * 9 * 40,
      exerciseNames: [STRENGTH[at % STRENGTH.length]?.label ?? ''],
      shade: Math.min(5, Math.max(1, Math.ceil((sets / 9) * 5))),
    };
  });
  return {
    startTs: seconds(start),
    muscleVolumes: volumes,
    activityCount: Math.max(1, Math.round(2 * scale)),
    totalSets: volumes.reduce((s, v) => s + v.primarySets, 0),
    balance: [
      ['chest_back', 0, 3],
      ['quads_hamstrings', 5, 7],
    ].map(([id, left, right]) => {
      const l = volumes[left as number];
      const r = volumes[right as number];
      const lw = l?.weightedSets ?? 0;
      const rw = r?.weightedSets ?? 0;
      const ratio = Math.min(lw, rw) === 0 ? null : Math.max(lw, rw) / Math.min(lw, rw);
      return {
        id: id as string,
        leftSlug: l?.slug ?? '',
        rightSlug: r?.slug ?? '',
        leftWeightedSets: lw,
        rightWeightedSets: rw,
        dominantSlug: lw === rw ? null : lw > rw ? (l?.slug ?? null) : (r?.slug ?? null),
        ratio,
        status:
          ratio === null
            ? 'one-sided'
            : ratio < 1.35
              ? 'balanced'
              : ratio < 2
                ? 'watch'
                : 'imbalanced',
      };
    }),
    maxWeightedSets: Math.max(...volumes.map((v) => v.weightedSets)),
    shadeCeilings: [1, 2, 3, 4, 5].map(
      (step) => Math.round(((Math.max(...volumes.map((v) => v.weightedSets)) * step) / 5) * 10) / 10
    ),
  };
};

function strengthScreen(): Result<'strength.screen'> {
  return {
    weightSymbol: 'kg',
    summary: summaryWeek(LIBRARY_END - 27 * DAY, 1),
    weekly: range(12).map((at) =>
      summaryWeek(LIBRARY_END - (12 - at) * 7 * DAY, 0.7 + (at % 4) * 0.2)
    ),
    progressions: MUSCLES.map((m, at) => ({
      muscleSlug: m.slug,
      weeklyWeightedSets: range(12).map((week) => 6 + ((week + at) % 5) + week / 6),
      recentAverage: 9 - at / 2,
      baselineAverage: 8 - at / 3,
      peakWeightedSets: 12,
      changePct: 8 - at,
      trend: at % 3 === 0 ? 'rising' : 'steady',
      signalDelta: null,
    })),
    exercises: MUSCLES.map((m, at) => ({
      muscleSlug: m.slug,
      exercises: [STRENGTH[at % STRENGTH.length], STRENGTH[(at + 3) % STRENGTH.length]].map(
        (spec, order) => ({
          exerciseName: spec?.label ?? '',
          exerciseCategory: spec?.category ?? 0,
          exerciseNameId: null,
          totalSets: 36 - order * 8,
          totalReps: 320 - order * 60,
          volume: 14_000 - order * 3000,
          activityCount: 22 - order * 5,
          isPrimary: order === 0,
        })
      ),
    })),
    owedCount: 0,
  };
}

function exerciseDetail(spec: (typeof STRENGTH)[number]): Result<'strength.exercise'> {
  const volumes = new Map<string, number>();
  const held = { weight: 0, estimate: 0, volume: 0 };
  const sessions = strengthActivities
    .filter((a) => exercisesOf(a).some((e) => e.spec.category === spec.category))
    .slice(-14)
    .map((a) => {
      const hit = exerciseSets(a).groups.find((g) => g.exerciseCategory === spec.category);
      const best = hit?.bestSet as NonNullable<typeof hit>['bestSet'] & object;
      const kg = best?.weightKg ?? null;
      const listed = hit?.sets ?? [];
      const volume = listed.reduce(
        (sum, set) => sum + (set.weightKg ?? 0) * (set.repetitions ?? 0),
        0
      );
      volumes.set(a.id, volume);
      const estimate =
        kg === null ? null : Math.round(kg * (1 + (best?.repetitions ?? 1) / 30) * 10) / 10;
      const setBestSetRecord = kg !== null && kg > held.weight;
      const setOneRepRecord = estimate !== null && estimate > held.estimate;
      const setVolumeRecord = volume > held.volume;
      held.weight = Math.max(held.weight, kg ?? 0);
      held.estimate = Math.max(held.estimate, estimate ?? 0);
      held.volume = Math.max(held.volume, volume);
      return {
        activityId: a.id,
        activityName: a.name,
        date: seconds(a.start),
        bestSet: { repetitions: best?.repetitions ?? null, weight: kg },
        estimatedOneRepMax: estimate,
        sets: listed.map((set) => ({
          setOrder: set.setOrder,
          repetitions: set.repetitions ?? null,
          weight: set.weightKg ?? null,
          durationSecs: set.durationSecs ?? null,
          estimatedOneRepMax:
            set.weightKg == null
              ? null
              : Math.round(set.weightKg * (1 + (set.repetitions ?? 1) / 30) * 10) / 10,
        })),
        volume,
        setCount: listed.length,
        setBestSetRecord,
        setOneRepRecord,
        setVolumeRecord,
      };
    });
  const highest = <T>(items: T[], value: (item: T) => number): T | undefined =>
    items.reduce<T | undefined>(
      (top, item) => (top === undefined || value(item) >= value(top) ? item : top),
      undefined
    );
  const heaviest = highest(sessions, (s) => s.bestSet?.weight ?? 0);
  const estimated = highest(
    sessions.filter((s) => s.estimatedOneRepMax !== null),
    (s) => s.estimatedOneRepMax ?? 0
  );
  const biggest = highest(sessions, (s) => volumes.get(s.activityId) ?? 0);
  return {
    weightSymbol: 'kg',
    exerciseCategory: spec.category,
    exerciseNameId: null,
    exerciseName: spec.label,
    sessions,
    records: {
      bestSet: heaviest ?? null,
      oneRepMax: estimated
        ? {
            activityId: estimated.activityId,
            date: estimated.date,
            value: estimated.estimatedOneRepMax ?? 0,
          }
        : null,
      bestVolume: biggest
        ? {
            activityId: biggest.activityId,
            date: biggest.date,
            value: volumes.get(biggest.activityId) ?? 0,
          }
        : null,
    },
  };
}

function exerciseIndex(): Result<'strength.exercises'> {
  const exercises = STRENGTH.map((spec) => {
    const detail = exerciseDetail(spec);
    const dates = detail.sessions.map((session) => session.date);
    return {
      exerciseCategory: spec.category,
      exerciseNameId: null,
      exerciseName: spec.label,
      primaryMuscles: [MUSCLES[spec.category % MUSCLES.length]?.slug ?? 'chest'],
      secondaryMuscles: [MUSCLES[(spec.category + 1) % MUSCLES.length]?.slug ?? 'chest'],
      sessions: detail.sessions.length,
      firstDone: Math.min(...dates),
      lastDone: Math.max(...dates),
      bestSet: detail.records.bestSet,
      oneRepMax: detail.records.oneRepMax,
      bestVolume: detail.records.bestVolume,
      recentOneRepMax: detail.sessions
        .flatMap((session) =>
          session.estimatedOneRepMax === null
            ? []
            : [
                {
                  activityId: session.activityId,
                  date: session.date,
                  value: session.estimatedOneRepMax,
                },
              ]
        )
        .slice(-8),
    };
  }).filter((row) => row.sessions > 0);
  return {
    weightSymbol: 'kg',
    exercises: exercises.sort((a, b) => b.lastDone - a.lastDone),
  };
}

const draftSet = (reps: number | null, weight: number | null) => ({
  reps,
  weight,
  durationSecs: null,
  side: null,
  warmUp: false,
});

const draftExercises = (picks: readonly (typeof STRENGTH)[number][]) =>
  picks
    .map((spec, at) => ({
      category: spec.category,
      name: null,
      groupNo: null,
      restSecs: 90,
      sets: range(3).map((n) => draftSet(10 - n, spec.base ? spec.base + n * 2.5 : null)),
      order: at,
    }))
    .map(({ order: _order, ...rest }) => rest);

function liveSession(): NonNullable<Result<'strength.live'>['session']> {
  const picks = [STRENGTH[0], STRENGTH[3], STRENGTH[4]] as (typeof STRENGTH)[number][];
  return {
    id: 'live-1',
    weightUnit: 'kilogram',
    begun: true,
    startedAt: seconds(LIBRARY_END) - 1500,
    endedAt: null,
    watchPausedAt: null,
    watchFinishOffered: false,
    staleAfter: seconds(LIBRARY_END) - 40 + 10_800,
    lastTickAt: seconds(LIBRARY_END) - 40,
    exercises: picks.map((spec, at) => ({
      category: spec.category,
      name: null,
      labelKey: `exercise.${spec.category}`,
      displayName: spec.label,
      equipment: spec.equipment,
      oneSided: false,
      groupNo: null,
      restSecs: 90,
      lastDaysAgo: 3,
      weighted: spec.equipment !== 'bodyweight',
      timed: false,
      restAfterSecs: 90,
      volume: [1200, 280, 0][at],
      sets: range(3).map((n) => ({
        workingNo: n + 1,
        lastReps: 10 - n,
        lastDisplayWeight: spec.base + n * 2.5,
        lastDurationSecs: null,
        reps: 10 - n,
        weightKg: spec.base + n * 2.5,
        displayWeight: spec.base + n * 2.5,
        durationSecs: null,
        side: null,
        warmUp: false,
        done: at === 0 || (at === 1 && n < 1),
        needsValue: false,
        fromWatchFile: false,
      })),
    })),
    groups: [],
    currentExercise: 1,
    currentSet: 1,
    restStartedAt: seconds(LIBRARY_END) - 40,
    notes: [],
    setsDone: 4,
    setCount: 9,
    workingSetsDone: 4,
    volume: 1480,
    heartRateAvg: null,
    latestHeartRate: null,
    heartRateTrace: [],
    lastDoneExercise: 1,
    pairedEventId: null,
    lineId: null,
    planAnswer: null,
  };
}

function liveFocus(): NonNullable<Result<'strength.live'>['focus']> {
  return {
    phase: 'rest',
    startedAt: seconds(LIBRARY_END) - 900,
    current: {
      exerciseCategory: 23,
      exerciseName: null,
      setNumber: 2,
      setCount: 3,
      reps: 9,
      weightKg: 57.5,
      displayWeight: 57.5,
      weightUnit: 'kilogram',
      weightStep: 2.5,
      weightDownKg: 55,
      weightUpKg: 60,
      durationSecs: null,
      warmUp: false,
      muscles: [
        { slug: 'upper-back', intensity: 2 },
        { slug: 'biceps', intensity: 2 },
        { slug: 'lower-back', intensity: 1 },
        { slug: 'forearm', intensity: 1 },
      ],
      loading: {
        kind: 'plates',
        bar: 'barbell',
        barWeight: 20,
        fixed: null,
        platesPerSide: [
          { weightKg: 15, displayWeight: 15, count: 1 },
          { weightKg: 2.5, displayWeight: 2.5, count: 1 },
          { weightKg: 1.25, displayWeight: 1.25, count: 1 },
        ],
        pieces: 1,
        weight: null,
        below: null,
        above: null,
        fromPlates: true,
      },
    },
    previous: { exerciseCategory: 0, exerciseName: null, setsDone: 3, setCount: 3 },
    next: { exerciseCategory: 24, exerciseName: null, setsDone: 0, setCount: 3 },
    restStartedAt: seconds(LIBRARY_END) - 40,
    restSecs: 90,
    restEndsAt: seconds(LIBRARY_END) + 50,
    endedAt: null,
    canPreviousSet: true,
    canNextSet: true,
    canNextExercise: true,
    sessionVolumes: [
      {
        slug: 'chest',
        primarySets: 3,
        secondarySets: 0,
        weightedSets: 3,
        totalReps: 24,
        volumeKg: 960,
        exerciseNames: ['Bench Press'],
        shade: 5,
      },
      {
        slug: 'deltoids',
        primarySets: 0,
        secondarySets: 3,
        weightedSets: 1.5,
        totalReps: 12,
        volumeKg: 480,
        exerciseNames: ['Bench Press'],
        shade: 3,
      },
    ],
  };
}

function strengthLive(): Result<'strength.live'> {
  return {
    session: liveSession(),
    weightSymbol: 'kg',
    exerciseVolumes: [1200, 280, 0],
    focus: liveFocus(),
  };
}

const WORKOUTS = [
  {
    id: 'workout-1',
    name: 'Upper body',
    picks: [STRENGTH[0], STRENGTH[3], STRENGTH[4], STRENGTH[6]],
  },
  { id: 'workout-2', name: 'Lower body', picks: [STRENGTH[1], STRENGTH[2], STRENGTH[7]] },
  { id: 'workout-3', name: 'Pull day', picks: [STRENGTH[5], STRENGTH[3], STRENGTH[6]] },
] as const;

const workoutFile = (id: string): Result<'export.strengthWorkout'> => ({
  filename: `${id}.fit`,
  content: 'RklU',
});

function workoutAnswer(id: string): Result<'strength.workout'> {
  const hit = WORKOUTS.find((w) => w.id === id) ?? WORKOUTS[0];
  return {
    weightSymbol: 'kg',
    workout: {
      id: hit.id,
      name: hit.name,
      exercises: draftExercises(hit.picks),
      groups: [],
    },
  };
}

function strengthGroups(): Result<'strength.groups'> {
  return {
    weightSymbol: 'kg',
    groups: WORKOUTS.map((w, at) => ({
      signature: w.id,
      times: 14 - at * 3,
      lastDone: seconds(LIBRARY_END) - (at + 1) * 4 * 86_400,
      latestActivityId: (strengthActivities[strengthActivities.length - 1 - at] as DemoActivity).id,
      muscles: MUSCLES.slice(at, at + 4).map((m, order) => ({
        slug: m.slug,
        intensity: 1 - order / 5,
      })),
      equipment: [...new Set(w.picks.map((p) => p.equipment))],
      exercises: draftExercises(w.picks),
    })),
  };
}

// ── Recordings ──

const RECORDINGS: Result<'recordings.list'>['recordings'] = [
  ['Morning ride', 'Ride', 5_400, 38_000],
  ['Easy run', 'Run', 2_700, 8_100],
  ['Evening ride', 'Ride', 3_600, 26_500],
].map(([name, type, duration, distance], at) => ({
  id: `recording-${at + 1}`,
  kind: 'ride',
  fitPath: `recordings/recording-${at + 1}.fit`,
  streamsPath: null,
  activityType: type as string,
  name: name as string,
  nameTyped: false,
  startTime: LIBRARY_END - (at + 1) * 2 * DAY,
  durationSeconds: duration as number,
  distanceMeters: distance as number,
  elevationGain: 310 - at * 90,
  avgHeartrate: 138 + at * 4,
  pairedEventId: null,
  createdAt: LIBRARY_END - (at + 1) * 2 * DAY,
  uploadStatus: at === 2 ? 'pending' : 'uploaded',
  retryCount: 0,
  lastAttemptAt: null,
  lastError: null,
  engineActivityId: null,
  athleteId: 'i100001',
  notes: null,
  rpe: at === 0 ? 6 : null,
  uploads: [
    {
      target: 'intervals',
      accountRef: 'i100001',
      state: at === 2 ? 'pending' : 'uploaded',
      upstreamRef: at === 2 ? null : `i${900_000 + at}`,
      attempts: 0,
      lastAttemptAt: null,
      lastError: null,
      linked: false,
      effortSent: at === 0,
    },
  ],
}));

// ── Calendar ──

type CalendarEvent = Result<'calendar.screen'>['days'][number]['events'][number];

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The days the demo calendar holds: from before the library starts to two months past its end. */
const CALENDAR_FIRST = LIBRARY_END - 400 * DAY;
const CALENDAR_LAST = LIBRARY_END + 60 * DAY;

/** The days the source has been asked for, so a month outside them is fetched before it is trusted. */
const PLANNED_WINDOW = {
  oldest: isoDay(LIBRARY_END - 60 * DAY),
  newest: isoDay(LIBRARY_END + 30 * DAY),
};

type ReceivedFacts = Pick<
  CalendarEvent,
  | 'lastDay'
  | 'startsAt'
  | 'forWeek'
  | 'raceLevel'
  | 'sourceCategory'
  | 'indoor'
  | 'targetSeconds'
  | 'targetMetres'
  | 'targetLoad'
  | 'availability'
  | 'maxTrainingSeconds'
  | 'canTrainSports'
  | 'tags'
  | 'attachments'
  | 'planName'
  | 'madeElsewhere'
  | 'figures'
  | 'changes'
  | 'changedHere'
>;

/** What an event the athlete made on the source carries beyond its name and figures, on one day. */
function receivedFacts(day: string, sourceCategory: string, takesActivity = true): ReceivedFacts {
  return {
    lastDay: day,
    startsAt: null,
    forWeek: false,
    raceLevel: sourceCategory === 'RACE_A' ? 'a' : null,
    sourceCategory,
    indoor: false,
    targetSeconds: null,
    targetMetres: null,
    targetLoad: null,
    availability: null,
    maxTrainingSeconds: null,
    canTrainSports: [],
    tags: [],
    attachments: [],
    planName: null,
    madeElsewhere: false,
    figures: [],
    changes: {
      moveDays: 'yes',
      name: 'yes',
      words: 'yes',
      delete: 'askFirst',
      pair: takesActivity ? 'yes' : 'no',
      locked: null,
    },
    changedHere: null,
  };
}

/** A planned ride with the threshold workout's steps, on the day `offset` days from the library's end. */
function plannedRide(
  id: number,
  name: string,
  offset: number,
  seconds: number,
  load: number,
  paired: string | null
): CalendarEvent {
  const threshold = plannedEvents().events[0] as CalendarEvent;
  const day = isoDay(LIBRARY_END + offset * DAY);
  return {
    ...threshold,
    ...receivedFacts(day, 'WORKOUT'),
    id,
    name,
    day,
    movingTime: seconds,
    trainingLoad: load,
    pairedActivityId: paired,
    description: null,
    fitness: null,
    fatigue: null,
  };
}

/** A planned event with no steps: a run, a session, a note or a race. */
function plannedPlain(
  id: number,
  name: string,
  offset: number,
  sport: string,
  category: CalendarEvent['category'],
  seconds: number | null,
  load: number | null
): CalendarEvent {
  const day = isoDay(LIBRARY_END + offset * DAY);
  const session = category === 'workout' || category === 'race';
  return {
    ...receivedFacts(day, category.toUpperCase(), session),
    id,
    owner: 'source',
    key: String(id),
    line: null,
    name,
    day,
    sport,
    category,
    target: null,
    movingTime: seconds,
    trainingLoad: load,
    lines: [],
    bar: [],
    pairedActivityId: null,
    distance: null,
    description: null,
    fitness: null,
    fatigue: null,
  };
}

/**
 * The plan the demo calendar holds: the last three rides of the library's final four weeks, each
 * answering a planned ride; two planned workouts that went unanswered; and the coming fortnight,
 * one day of it crowded past what a cell lists.
 */
function calendarEvents(): CalendarEvent[] {
  const recentRides = newestFirst
    .filter((a) => a.sport.type === 'Ride' && a.start > LIBRARY_END - 28 * DAY)
    .slice(0, 3);
  const answered = recentRides.map((a, at) =>
    plannedRide(
      10 + at,
      'Planned endurance',
      Math.round((Date.parse(`${isoLocal(a.start).slice(0, 10)}T00:00:00Z`) - LIBRARY_END) / DAY),
      a.seconds,
      Math.round(a.load),
      a.id
    )
  );
  const upcoming = plannedEvents().events.map((event) => event as CalendarEvent);
  return [
    ...answered,
    plannedPlain(20, 'Long run', -16, 'Run', 'workout', 5_400, 85),
    plannedRide(21, 'Recovery spin', -9, 2_700, 25, null),
    ...upcoming,
    plannedRide(30, 'Endurance ride', 3, 7_200, 90, null),
    plannedPlain(31, 'Easy run', 3, 'Run', 'workout', 2_400, 30),
    plannedPlain(32, 'Core session', 3, 'WeightTraining', 'workout', 1_800, 20),
    plannedPlain(33, 'Bike fit', 3, 'Ride', 'note', null, null),
    plannedPlain(34, 'Tempo run', 5, 'Run', 'workout', 3_000, 55),
  ];
}

const blankFigure = { kind: 'blank' as const, value: null, source: null, sets: [] };

/** One figure of a demo row: blank when nothing gave it. */
function figureOf(kind: 'seconds' | 'metres' | 'load', value: number | null | undefined) {
  return value == null
    ? blankFigure
    : { kind, value, source: kind === 'load' ? 'intervals' : null, sets: [] };
}

/** The rows the engine reads for a demo pair: time, distance and load, planned beside done. */
function besideOf(
  event: ReturnType<typeof calendarEvents>[number] | undefined,
  a: DemoActivity
): Result<'calendar.screen'>['days'][number]['activities'][number]['beside'] {
  if (!event) return null;
  const row = (
    kind: 'time' | 'distance' | 'load',
    figure: 'seconds' | 'metres' | 'load',
    planned: number | null,
    done: number
  ) => ({
    kind,
    category: null,
    exerciseName: null,
    label: '',
    planned: figureOf(figure, planned),
    done: figureOf(figure, done),
  });
  return {
    showPlanned: true,
    steps: [],
    rows: [
      row('time', 'seconds', event.movingTime, a.seconds),
      row('distance', 'metres', event.distance, a.distance),
      row('load', 'load', event.trainingLoad, a.load),
    ],
  };
}

/**
 * The demo library's calendar over every day it holds: each day's activities and planned events,
 * and each Monday-to-Sunday week with its totals against the week before. The scripted phone cuts
 * it to the window asked.
 */
function calendarScreen(): Result<'calendar.screen'> {
  const events = calendarEvents();
  const pairedWith = new Map(
    events.flatMap((event) =>
      event.pairedActivityId === null ? [] : [[event.pairedActivityId, event.id] as const]
    )
  );
  const byDay = new Map<string, DemoActivity[]>();
  for (const a of ACTIVITIES) {
    const date = isoLocal(a.start).slice(0, 10);
    byDay.set(date, [...(byDay.get(date) ?? []), a]);
  }
  const count = Math.round((CALENDAR_LAST - CALENDAR_FIRST) / DAY) + 1;
  const days = range(count).map((offset) => {
    const date = isoDay(CALENDAR_FIRST + offset * DAY);
    const held = byDay.get(date) ?? [];
    const loaded = held.filter((a) => a.load > 0);
    return {
      date,
      load: {
        date,
        status: loaded.length === 0 ? ('rest' as const) : ('complete' as const),
        total: loaded.length === 0 ? null : loaded.reduce((sum, a) => sum + a.load, 0),
        activityCount: held.length,
      },
      activities: held.map((a) => ({
        id: a.id,
        name: a.name,
        sportType: a.sport.type,
        family: a.sport.family,
        startDateLocal: isoLocal(a.start),
        movingTime: a.seconds,
        distance: a.distance,
        trainingLoad: a.load,
        hasTrack: a.sport.gps,
        plannedEventId: pairedWith.get(a.id) ?? null,
        beside: besideOf(
          events.find((event) => event.pairedActivityId === a.id),
          a
        ),
      })),
      events: events.filter((event) => event.day === date),
    };
  });
  const trend = (current: number, previous: number) => ({
    glyph: current >= previous ? '↑' : '↓',
    percent: previous === 0 ? null : Math.round(((current - previous) / previous) * 100),
    change: current - previous,
  });
  // The first Monday on or before the first day held.
  const firstMonday = CALENDAR_FIRST - ((new Date(CALENDAR_FIRST).getUTCDay() + 6) % 7) * DAY;
  const weekCount = Math.ceil((CALENDAR_LAST + DAY - firstMonday) / (7 * DAY));
  const weeks = range(weekCount).map((at) => {
    const monday = firstMonday + at * 7 * DAY;
    const sunday = monday + 6 * DAY;
    const planned = events.filter(
      (event) =>
        (event.category === 'workout' || event.category === 'race') &&
        event.day >= isoDay(monday) &&
        event.day <= isoDay(sunday)
    );
    const current = stats(monday, sunday + DAY);
    const previous = stats(monday - 7 * DAY, monday);
    return {
      start: isoDay(monday),
      end: isoDay(sunday),
      partial: monday <= LIBRARY_END && LIBRARY_END < sunday,
      plannedDuration: planned.reduce((sum, event) => sum + (event.movingTime ?? 0), 0),
      plannedLoad: planned.reduce((sum, event) => sum + (event.trainingLoad ?? 0), 0),
      undated: [],
      comparison: {
        current: { startTs: seconds(monday), endTs: seconds(sunday + DAY) - 1 },
        previous: { startTs: seconds(monday - 7 * DAY), endTs: seconds(monday) - 1 },
        currentStats: current,
        previousStats: previous,
        count: trend(current.count, previous.count),
        duration: trend(current.totalDuration, previous.totalDuration),
        distance: trend(current.totalDistance, previous.totalDistance),
        load: trend(current.totalTss, previous.totalTss),
        currentCoverage: 'loaded' as const,
        previousCoverage: 'loaded' as const,
      },
    };
  });
  return {
    today: isoDay(LIBRARY_END),
    firstWeekday: 1,
    plannedWindow: PLANNED_WINDOW,
    planSource: true,
    days,
    weeks,
  };
}

// ── Planned events ──

function plannedEvents(): Result<'insights.plannedEvents'> {
  const day = (n: number) => new Date(LIBRARY_END + n * DAY).toISOString().slice(0, 10);
  return {
    events: [
      {
        id: 1,
        owner: 'source',
        key: '1',
        line: null,
        name: 'Threshold intervals',
        day: day(1),
        ...receivedFacts(day(1), 'WORKOUT'),
        sport: 'Ride',
        category: 'workout',
        target: 'power',
        movingTime: 4_500,
        trainingLoad: 78,
        pairedActivityId: null,
        distance: 41_000,
        description: 'Two threshold blocks after a long warm-up',
        fitness: 58.2,
        fatigue: 64.9,
        lines: [
          {
            kind: 'work',
            text: '15m warm-up',
            durationSeconds: 900,
            distanceMetres: null,
            ramp: null,
            targets: [],
          },
          {
            kind: 'work',
            text: '3x10m threshold',
            durationSeconds: 1_800,
            distanceMetres: null,
            ramp: null,
            targets: [
              {
                metric: 'power',
                low: 0.95,
                high: 1.05,
                units: '%ftp',
                absolute: { low: 240, high: 265, units: 'watts' },
              },
            ],
          },
          {
            kind: 'rest',
            text: '5m easy',
            durationSeconds: 300,
            distanceMetres: null,
            ramp: null,
            targets: [],
          },
        ],
        bar: [
          { seconds: 900, zone: 2, rest: false },
          { seconds: 600, zone: 4, rest: false },
          { seconds: 300, zone: 1, rest: true },
          { seconds: 600, zone: 4, rest: false },
          { seconds: 300, zone: 1, rest: true },
          { seconds: 600, zone: 4, rest: false },
        ],
      },
      {
        id: 2,
        owner: 'source',
        key: '2',
        line: null,
        name: 'Lake half marathon',
        day: day(24),
        ...receivedFacts(day(24), 'RACE_A'),
        sport: 'Run',
        category: 'race',
        target: null,
        movingTime: null,
        trainingLoad: null,
        pairedActivityId: null,
        distance: null,
        description: null,
        fitness: null,
        fatigue: null,
        lines: [],
        bar: [],
      },
    ],
  };
}

// ── Best efforts ──

function bestEfforts(): Result<'fitness.bestEfforts'> {
  const rides = ACTIVITIES.filter((a) => a.sport.type === 'Ride');
  const named = (a: DemoActivity | undefined) =>
    a ? { activityId: a.id, name: a.name, date: seconds(a.start) } : null;
  const checkpoints = [5, 60, 300, 1200, 3600];
  const watts = [920, 410, 330, 268, 238];
  return {
    sports: [
      {
        sport: 'Ride',
        held: true,
        fetched: true,
        efforts: checkpoints.map((checkpoint, at) => ({
          kind: 'duration' as const,
          checkpoint,
          value: watts[at] as number,
          time: checkpoint,
          activityId: rides[at]?.id ?? null,
          wattsPerKg: (watts[at] as number) / 71.4,
          wkgActivityId: rides[at]?.id ?? null,
          activity: named(rides[at]),
          paceMetricText: null,
          paceImperialText: null,
          isNew: false,
        })),
      },
    ],
    climbing: [
      {
        sport: 'Ride',
        owed: 0,
        sourceExcluded: 0,
        bests: [
          {
            label: '5 min',
            windowS: 300,
            vam: 1_180,
            wattsPerKg: 4.4,
            activityId: rides[0]?.id ?? null,
            activity: named(rides[0]),
            isNew: false,
          },
          {
            label: '20 min',
            windowS: 1200,
            vam: 980,
            wattsPerKg: 3.8,
            activityId: rides[1]?.id ?? null,
            activity: named(rides[1]),
            isNew: false,
          },
        ],
      },
    ],
    newPeriods: [],
  };
}

/** Two names given to ground. The second is dormant: no section on the library covers its ground now. */
function names(): Result<'sections.names'> {
  return {
    names: [
      {
        intentId: 'ni-demo-1',
        name: SECTION_NAMES[0] ?? 'Vineyard Climb',
        encodedFootprint: encodeTrack(sectionPart(0)),
        sportType: 'Ride',
        createdAt: isoLocal(LIBRARY_END - 30 * DAY),
        sectionId: 'section-0',
        coverage: 1,
        primary: true,
      },
      {
        intentId: 'ni-demo-2',
        name: 'Mill rise',
        encodedFootprint: encodeTrack(sectionPart(1)),
        sportType: 'Ride',
        createdAt: isoLocal(LIBRARY_END - 60 * DAY),
        sectionId: null,
        coverage: 0,
        primary: true,
      },
    ],
  };
}

function retired(): Result<'sections.retired'> {
  return {
    retired: [
      {
        section: {
          sectionId: 'section-old-1',
          kind: 'merged',
          at: isoLocal(LIBRARY_END - 90 * DAY),
          into: 'section-0',
          versions: [1],
          name: 'Vineyard Climb (short)',
          distanceMeters: 420,
          visitCount: 6,
          restorableVersion: 1,
        },
        encodedPolyline: encodeTrack(sectionPart(0).slice(0, 12)),
      },
    ],
    current: range(LOOPS.length).map((index) => ({
      id: `section-${index}`,
      name: SECTION_NAMES[index] ?? null,
      isUserDefined: false,
      pinned: false,
      hidden: false,
      supersededBy: null,
      distanceMeters: sectionLength(index),
      visitCount: onRoute(index).length,
      encodedPolyline: encodeTrack(sectionPart(index)),
    })),
    pairs: [
      { retiredId: 'section-old-1', currentId: 'section-0', link: 'supersedes', overlap: 0.74 },
    ],
    pairsPending: false,
  };
}

function lastTime(): Result<'strength.lastTime'> {
  return {
    weightSymbol: 'kg',
    lastTime: { daysAgo: 6, sets: range(3).map((n) => draftSet(10 - n, 60 + n * 2.5)) },
  };
}

// ── The answers ──

const known = newestFirst.slice(0, 60);
/** Every activity of the library, so the phone answers for one the feed does not list with its own record, never another's. */
const everyActivity = newestFirst;
const groupIds = range(LOOPS.length).map((index) => `route-${index}`);
const sectionIds = range(LOOPS.length).map((index) => `section-${index}`);

/** The figures of the first half of an activity, as the engine answers a range over it. */
function activityRange(a: DemoActivity): Result<'activity.range'> {
  const speed = speedOf(a);
  const seconds = Math.round(a.seconds / 2);
  return {
    range: {
      samples: seconds + 1,
      elapsedSeconds: seconds,
      movingSeconds: seconds,
      distance: Math.round(a.distance / 2),
      climb: Math.round(a.gain / 2),
      descent: Math.round(a.gain / 2),
      averageGrade: 0,
      averageHeartRate: a.avgHr,
      maxHeartRate: Math.round(a.avgHr * 1.15),
      averageWatts: a.avgPower,
      maxWatts: a.avgPower === null ? null : Math.round(a.avgPower * 1.8),
      normalisedPower: a.avgPower === null ? null : Math.round(a.avgPower * 1.05),
      averageSpeed: speed,
      pace: null,
      averageCadence: a.sport.type === 'Run' ? 168 : a.sport.type === 'Ride' ? 86 : null,
      cadenceUnit: a.sport.type === 'Run' ? 'stepsPerMinute' : 'rpm',
    },
  };
}

/** The activities either side of one in the feed, newest first, as the engine answers them. */
function neighboursOf(a: DemoActivity): Result<'activity.neighbours'> {
  const at = everyActivity.indexOf(a);
  return {
    newer: everyActivity[at - 1]?.id ?? null,
    older: everyActivity[at + 1]?.id ?? null,
  };
}

/** What a method answers for one key, ahead of its default: by method and then the id, group, section or exercise asked for. */
export function keyedResults(): Record<string, Rows<unknown>> {
  const forActivities = <T>(
    make: (a: DemoActivity) => T,
    list: readonly DemoActivity[] = everyActivity
  ) => Object.fromEntries(list.map((a) => [a.id, make(a)]));
  return {
    'activity.summary': forActivities((a) => activityDetail(a).summary),
    'activity.streams': forActivities((a) => streams(a)),
    'activity.streams#packed': forActivities((a) => streams(a, true)),
    'activity.detail': forActivities(activityDetail),
    'activity.neighbours': forActivities(neighboursOf),
    'activity.preview': forActivities(activityPreview),
    'activity.record': forActivities(activityRecord),
    'activity.intervals': forActivities(activityIntervals),
    'activity.sections': forActivities(activitySections),
    'activity.exerciseSets': forActivities(exerciseSets),
    'geo.track': forActivities((a) => geoText(a.route === null ? [] : [lineFeature(trackOf(a))])),
    'export.activityGpx': forActivities((a) =>
      a.route === null
        ? { outcome: 'noTrack' }
        : { outcome: 'ready', file: { filename: `${a.id}.gpx`, content: '<gpx/>' } }
    ),
    'export.activityFit': forActivities((a) =>
      a.route === null
        ? { outcome: 'noRows' }
        : { outcome: 'ready', file: { filename: `${a.id}.fit`, content: 'RklU' } }
    ),
    'export.activityOriginalFit': forActivities((a) =>
      a.route === null
        ? { outcome: 'noOriginal' }
        : { outcome: 'ready', file: { filename: `${a.id}.fit`, content: 'RklU' } }
    ),
    'export.strengthJson': forActivities((a) =>
      a.sport.family === 'strength'
        ? { outcome: 'ready', file: { filename: `${a.id}.json`, content: '{}' } }
        : { outcome: 'noSets' }
    ),
    'export.strengthCsv': forActivities((a) =>
      a.sport.family === 'strength'
        ? { outcome: 'ready', file: { filename: `${a.id}.csv`, content: 'order\r\n' } }
        : { outcome: 'noSets' }
    ),
    'geo.activityOverlay': forActivities(activityOverlay),
    'export.routeGpx': Object.fromEntries(
      groupIds.map((id) => [id, { file: { filename: `${id}.gpx`, content: '<gpx/>' } }])
    ),
    'export.routeFit': Object.fromEntries(
      groupIds.map((id) => [id, { file: { filename: `${id}.fit`, content: 'RklU' } }])
    ),
    'export.sectionGpx': Object.fromEntries(
      sectionIds.map((id) => [id, { file: { filename: `${id}.gpx`, content: '<gpx/>' } }])
    ),
    'export.sectionFit': Object.fromEntries(
      sectionIds.map((id) => [id, { file: { filename: `${id}.fit`, content: 'RklU' } }])
    ),
    'route.detail': Object.fromEntries(groupIds.map((id, at) => [id, routeDetail(at)])),
    'route.performance': Object.fromEntries(
      groupIds.map((id, at) => [
        id,
        performanceData(
          onRoute(at).map((a) => ({ a, time: a.seconds })),
          routeLength(at),
          ROUTE_SPORT[at] ?? 'Ride'
        ),
      ])
    ),
    'route.attempts': Object.fromEntries(groupIds.map((id, at) => [id, routeAttempts(at)])),
    'route.standing': Object.fromEntries(groupIds.map((id, at) => [id, routeStanding(at)])),
    'route.history': Object.fromEntries(groupIds.map((id, at) => [id, routeHistory(at)])),
    'section.detail': Object.fromEntries(sectionIds.map((id, at) => [id, sectionDetail(at)])),
    'section.performance': Object.fromEntries(
      sectionIds.map((id, at) => [
        id,
        performanceData(attemptsOn(at), sectionLength(at), ROUTE_SPORT[at] ?? 'Ride'),
      ])
    ),
    'route.series': Object.fromEntries(
      groupIds.map((id, at) => [
        id,
        lapSeries(
          onRoute(at).map((a) => ({ a, time: a.seconds })),
          routeLength(at),
          0
        ),
      ])
    ),
    'section.series': Object.fromEntries(
      sectionIds.map((id, at) => [id, lapSeries(attemptsOn(at), sectionLength(at), 40)])
    ),
    'section.standing': Object.fromEntries(
      sectionIds.map((id, at) => [id, sectionStanding(id, at)])
    ),
    'section.history': Object.fromEntries(sectionIds.map((id, at) => [id, sectionHistory(at)])),
    'section.extensionTrack': Object.fromEntries(
      sectionIds.map((id, at) => [id, sectionExtension(at)])
    ),
    'section.excluded': Object.fromEntries(sectionIds.map((id) => [id, { activityIds: [] }])),
    'geo.route': Object.fromEntries(
      groupIds.map((id, at) => [
        id,
        geoText([lineFeature(LOOPS[at] ?? [], { groupId: id, palette: at })]),
      ])
    ),
    'geo.routeLatest': Object.fromEntries(
      groupIds.map((id, at) => [
        id,
        geoText([
          lineFeature(trackOf(onRoute(at)[onRoute(at).length - 1] as DemoActivity), {
            palette: at,
          }),
        ]),
      ])
    ),
    'geo.routeAttempts': Object.fromEntries(
      groupIds.map((id, at) => [
        id,
        geoText(
          onRoute(at).map((activity) => lineFeature(trackOf(activity), { activityId: activity.id }))
        ),
      ])
    ),
    'geo.section': Object.fromEntries(
      sectionIds.map((id, at) => [
        id,
        geoText([lineFeature(sectionPart(at), { sectionId: id, palette: at })]),
      ])
    ),
    'geo.sectionVersion': Object.fromEntries(
      sectionIds.map((id, at) => [
        id,
        geoText([lineFeature(sectionPart(at), { sectionId: id, palette: at })]),
      ])
    ),
    'geo.sectionPasses': Object.fromEntries(
      sectionIds.map((id, at) => [
        id,
        geoText(
          onRoute(at)
            .slice(-12)
            .map((a) => lineFeature(trackOf(a).slice(40, 160), { activityId: a.id }))
        ),
      ])
    ),
    'strength.exercise': Object.fromEntries(
      STRENGTH.map((spec) => [String(spec.category), exerciseDetail(spec)])
    ),
    'strength.workout': Object.fromEntries(WORKOUTS.map((w) => [w.id, workoutAnswer(w.id)])),
    'export.strengthWorkout': Object.fromEntries(WORKOUTS.map((w) => [w.id, workoutFile(w.id)])),
    'recordings.get': Object.fromEntries(RECORDINGS.map((r) => [r.id, { recording: r }])),
  };
}

/** The totals of the whole library, each figure summed over the rows that carry it. */
function totalsOf(library: readonly DemoActivity[]): Result<'feed.totals'> {
  const summed = (values: readonly (number | null)[]) => {
    const present = values.filter((v): v is number => v !== null);
    return { sum: present.reduce((a, b) => a + b, 0), rows: present.length };
  };
  return {
    count: library.length,
    distance: summed(library.map((a) => a.distance || null)),
    movingTime: summed(library.map((a) => a.seconds)),
    elapsedTime: summed([]),
    climb: summed(library.map((a) => a.gain || null)),
    load: summed(library.map((a) => a.load)),
    calories: summed(library.map((a) => Math.round(a.seconds * 0.2))),
  };
}

/** The totals of the library per label, the labelled activities in each group and the rest apart. */
function labelTotalsOf(library: readonly DemoActivity[]): Result<'feed.labelTotals'> {
  const names = [...new Set(library.flatMap(labelsOf))];
  const groups = names
    .map((label) => ({
      label,
      totals: totalsOf(library.filter((a) => labelsOf(a).includes(label))),
    }))
    .sort((a, b) => b.totals.count - a.totals.count || a.label.localeCompare(b.label));
  return {
    total: totalsOf(library),
    labels: groups,
    unlabelled: totalsOf(library.filter((a) => labelsOf(a).length === 0)),
  };
}

/** Every label of the library and how many activities carry it, the most used first. */
function labelListOf(library: readonly DemoActivity[]): Result<'labels.list'> {
  return {
    labels: labelTotalsOf(library).labels.map((group) => ({
      label: group.label,
      activityCount: group.totals.count,
    })),
  };
}

/** The library's span as the engine answers it: every start, and only the positive distances and times. */
function filterBoundsOf(library: readonly DemoActivity[]): Result<'feed.filterBounds'> {
  const distances = library.map((a) => a.distance).filter((d) => d > 0);
  const times = library.map((a) => a.seconds).filter((s) => s > 0);
  const starts = library.map((a) => a.start);
  return {
    oldestTs: Math.min(...starts) / 1000,
    newestTs: Math.max(...starts) / 1000,
    minDistance: Math.min(...distances),
    maxDistance: Math.max(...distances),
    minMovingTime: Math.min(...times),
    maxMovingTime: Math.max(...times),
    figures: [],
    sports: [],
    devices: [],
    labels: [],
  };
}

/** The answers the base file does not hold, for every other method of the protocol. */
export function moreResults(
  methods: readonly string[]
): Omit<DemoResults, keyof ReturnType<typeof baseResults>> {
  const keyed = keyedResults();
  const first = <M extends string>(method: M) => Object.values(keyed[method] ?? {})[0] as never;
  const shown = known.find((a) => a.sport.type === 'Ride') as DemoActivity;
  return {
    'link.hello': helloOf({ methods: [...methods], device: 'Sam’s phone' }),
    'feed.highlights': {
      indicators: [],
      routeHighlights: known.flatMap((a) => highlightsOf(a).routeHighlights).filter((h) => h.isPr),
      newGround: known.flatMap((a) => highlightsOf(a).newGround),
      strengthCards: known.flatMap((a) => highlightsOf(a).strengthCards),
      sectionCounts: [],
    },
    'feed.filterBounds': filterBoundsOf(everyActivity),
    'feed.totals': totalsOf(everyActivity),
    'feed.labelTotals': labelTotalsOf(everyActivity),
    'labels.list': labelListOf(everyActivity),
    'activity.summary': activityDetail(shown).summary,
    'activity.detail': activityDetail(shown),
    'activity.range': activityRange(shown),
    'activity.neighbours': neighboursOf(shown),
    'activity.preview': activityPreview(shown),
    'activity.record': activityRecord(shown),
    'activity.streams': streams(shown),
    'activity.intervals': activityIntervals(shown),
    'activity.sections': activitySections(shown),
    'activity.exerciseSets': exerciseSets(
      strengthActivities[strengthActivities.length - 1] as DemoActivity
    ),
    'insights.plannedEvents': plannedEvents(),
    'insights.workoutSections': {
      sections: range(3).map((index) => {
        const times = attemptsOn(index).map((t) => t.time);
        const best = Math.min(...times);
        return {
          id: `section-${index}`,
          name: SECTION_NAMES[index] ?? '',
          prTimeSecs: best,
          previousBestTimeSecs: best + 7,
          lastTimeSecs: times[times.length - 1] ?? null,
          daysSinceLast: 4 + index * 5,
          prDaysAgo: 20 + index * 15,
          trend: index === 1 ? -1 : 1,
        };
      }),
    },
    'route.detail': first('route.detail'),
    'route.performance': first('route.performance'),
    'route.attempts': first('route.attempts'),
    'route.series': first('route.series'),
    'route.standing': first('route.standing'),
    'route.history': first('route.history'),
    'section.detail': first('section.detail'),
    'section.performance': first('section.performance'),
    'section.series': first('section.series'),
    'section.standing': first('section.standing'),
    'section.history': first('section.history'),
    'section.extensionTrack': first('section.extensionTrack'),
    'section.excluded': { activityIds: [] },
    'sections.retired': retired(),
    'sections.names': names(),
    'fitness.bestEfforts': bestEfforts(),
    'strength.screen': strengthScreen(),
    'strength.exercise': exerciseDetail(STRENGTH[0]),
    'strength.exercises': exerciseIndex(),
    'strength.muscle': {
      slug: 'chest',
      exercises: [
        { name: 'Bench press', role: 'primary', sets: 36, reps: 330, volumeKg: 20_500 },
        { name: 'Shoulder press', role: 'secondary', sets: 24, reps: 220, volumeKg: 5_800 },
      ],
      totalSets: 60,
      totalReps: 550,
      volumeKg: 26_300,
      primaryExercises: 1,
      secondaryExercises: 1,
    },
    'strength.picker': {
      weightSymbol: 'kg',
      rows: STRENGTH.map((spec, at) => ({
        category: spec.category,
        name: 0,
        labelKey: `exercise.${spec.category}`,
        displayName: spec.label,
        equipment: spec.equipment,
        lastDoneDays: 3 + at * 4,
        usuallyNext: at < 2,
      })),
      equipment: ['barbell', 'dumbbell', 'bodyweight'],
      muscles: MUSCLES,
    },
    'strength.lastTime': lastTime(),
    'strength.groups': strengthGroups(),
    'strength.workouts': {
      workouts: WORKOUTS.map((w, at) => ({
        id: w.id,
        name: w.name,
        exerciseCount: w.picks.length,
        setCount: w.picks.length * 3,
        lastUsedAt: seconds(LIBRARY_END) - (at + 1) * 5 * 86_400,
        createdAt: seconds(LIBRARY_END) - 200 * 86_400,
      })),
    },
    'strength.workout': workoutAnswer(WORKOUTS[0].id),
    'strength.equipment': {
      weightSymbol: 'kg',
      setup: {
        bars: [
          { kind: 'dumbbellHandle', weight: 2, count: 2 },
          { kind: 'barbell', weight: 20, count: 1 },
        ],
        plates: [
          { weight: 5, count: 8 },
          { weight: 1.25, count: 4 },
        ],
        fixed: [{ kind: 'kettlebell', weight: 16, count: 1 }],
      },
    },
    'export.strengthWorkout': workoutFile(WORKOUTS[0].id),
    'strength.live': strengthLive(),
    'strength.readSession': {
      outcome: 'read',
      preview: {
        start: null,
        needsLength: true,
        sport: null,
        exerciseCount: 1,
        setCount: 3,
        exerciseNames: ['Bench press'],
        unmatched: [],
        leftOutSetCount: 0,
        isPlan: false,
      },
      refusal: null,
      needsStart: true,
      needsLength: true,
      keptReason: null,
    },
    'recordings.list': { recordings: RECORDINGS },
    'recordings.get': { recording: RECORDINGS[0] ?? null },
    'geo.track': first('geo.track'),
    'export.activityGpx': first('export.activityGpx'),
    'export.activityFit': first('export.activityFit'),
    'export.activityOriginalFit': first('export.activityOriginalFit'),
    'export.strengthJson': first('export.strengthJson'),
    'export.strengthCsv': first('export.strengthCsv'),
    'export.routeGpx': first('export.routeGpx'),
    'export.routeFit': first('export.routeFit'),
    'export.sectionGpx': first('export.sectionGpx'),
    'export.sectionFit': first('export.sectionFit'),
    'geo.activityOverlay': first('geo.activityOverlay'),
    'geo.route': first('geo.route'),
    'geo.routeLatest': first('geo.routeLatest'),
    'geo.routeAttempts': first('geo.routeAttempts'),
    'geo.section': first('geo.section'),
    'nearby.places': { places: [] },
    'nearby.fit': { anchor: 'none', places: [] },
    'geo.sectionVersion': first('geo.sectionVersion'),
    'geo.sectionPasses': first('geo.sectionPasses'),
    'export.begin': { exportId: 'demo-export' },
    'export.estimate': { rides: known.length, bytes: known.length * 180_000 },
    'sync.changes': {
      epoch: 'demo',
      revision: 0,
      reset: false,
      domains: [],
      changed: {},
      gone: {},
    },
    'export.status': {
      state: 'ready',
      bytes: 0,
      rides: 0,
      ridesDone: 0,
      sha256: null,
      error: null,
      unreadableOriginals: [],
    },
    'export.read': { length: 0 },
    'export.done': { ok: true },
    'heatmap.tile': { png: heatTilePng('dark') },
    'heatmap.underPoint': { total: 0, truncated: false, traceCap: 100, groups: [], activities: [] },
    'detection.settings': {
      enabled: true,
      strictness: { minMatchPct: 75, endpointThreshold: 200 },
      sectionConfig: {
        proximityThreshold: 50,
        minSectionLength: 300,
        maxSectionLength: 3_000,
        minActivities: 3,
        divergenceThreshold: 30,
      },
    },
    'detection.previewAreas': {
      areas: [
        {
          binKey: '1027:162',
          lat: 46.2,
          lng: 7.35,
          visitTotal: 18,
          sectionCount: 3,
          routeCount: 1,
          name: 'Demo valley',
          source: 'sections',
        },
      ],
    },
    'detection.previewCurrent': {
      sections: [
        {
          id: 'section-0',
          liveId: null,
          status: 'unchanged',
          name: 'Demo climb',
          packedLine: [2, 0, 4_620_000, 735_000, 100, 100],
          visits: 6,
          distanceM: 1_200,
          elevationGainM: 80,
          avgGradePercent: 6.5,
          pinned: false,
        },
      ],
    },
    'detection.previewProgress': {
      state: 'complete',
      phase: '',
      completed: 0,
      total: 0,
      percent: 100,
    },
    'detection.previewTake': {
      payload: {
        pool: { activities: 12, empty: 0, unreadable: 0 },
        elapsedMs: 420,
        config: {
          proximityThreshold: 50,
          minSectionLength: 200,
          maxSectionLength: 5_000,
          minActivities: 2,
          divergenceThreshold: 30,
        },
        counts: { current: 1, proposed: 2, unchanged: 1, changed: 0, new: 1, gone: 0 },
        sections: [
          {
            id: 'section-0',
            liveId: 'section-0',
            status: 'unchanged',
            name: 'Demo climb',
            packedLine: [2, 0, 4_620_000, 735_000, 100, 100],
            visits: 6,
            distanceM: 1_200,
            elevationGainM: 80,
            avgGradePercent: 6.5,
            pinned: false,
          },
          {
            id: 'preview-1',
            liveId: null,
            status: 'new',
            name: null,
            packedLine: [2, 0, 4_621_000, 735_500, 120, 90],
            visits: 3,
            distanceM: 900,
            elevationGainM: null,
            avgGradePercent: null,
            pinned: false,
          },
        ],
      },
    },
    'detection.groupingPreview': {
      outcome: 'grouped',
      groups: [{ key: 'preview-group-0', activityIds: ['demo-test-0', 'demo-test-1'] }],
      spreads: [{ groupId: 'route-0', previewGroups: 1 }],
    },
    'detection.previewStart': { outcome: 'started', retryAtMs: null, hold: null },
    'detection.previewCancel': { cancelled: true },
    'settings.thresholds': {
      profile: [
        { field: 'restingHr', value: 47, source: 'file', others: [] },
        { field: 'weightKg', value: 71.4, source: 'garmin', others: [] },
      ],
      sports: [
        {
          sport: 'Ride',
          hrZones: { upper: [120, 140, 155, 170, 185], source: 'sportSettings' },
          powerZones: [55, 75, 90, 105, 120, 150, 999],
          powerZoneSource: 'sportSettings',
          powerZoneWatts: [131, 179, 214, 250, 286, 357, null],
          hrZoneBpm: [120, 140, 155, 170, 185],
          paceZones: null,
          figures: [
            { field: 'ftp', value: 238, source: 'sportSettings', others: [] },
            {
              field: 'thresholdHr',
              value: 168,
              source: 'sportSettings',
              others: [],
            },
            { field: 'maxHr', value: 189, source: 'file', others: [] },
          ],
        },
        {
          sport: 'Run',
          hrZones: { upper: [60, 70, 80, 90, 100], source: 'default' },
          powerZones: [55, 75, 90, 105, 120, 150, 999],
          powerZoneSource: 'default',
          powerZoneWatts: [],
          hrZoneBpm: [115, 134, 153, 172, 191],
          paceZones: { upper: [77.5, 87.7, 94.3, 100, 103.4, 111.5, 999], source: 'default' },
          figures: [
            { field: 'ftp', value: null, source: null, others: [] },
            { field: 'thresholdHr', value: 172, source: 'file', others: [] },
            { field: 'maxHr', value: 191, source: 'garmin', others: [] },
            {
              field: 'thresholdPace',
              value: 3.6,
              source: 'sportSettings',
              others: [],
            },
          ],
        },
      ],
      hrZoneDefaultPercents: [60, 70, 80, 90, 100],
    },
    'settings.thresholdHistory': {
      sports: [
        {
          sport: 'Ride',
          lanes: [
            {
              field: 'ftp',
              inForce: 238,
              changes: [],
            },
          ],
        },
      ],
      eftp: { history: [], historyDays: [], changes: [], coverage: 'empty' },
      thresholdPaces: [],
      activityCoverage: 'loaded',
      completeFrom: null,
    },
    'section.rename': done,
    'section.removeName': done,
    'section.setLift': done,
    'section.accept': done,
    'section.acceptMany': { ok: true, ids: [] },
    'section.acceptAll': { ok: true, ids: [] },
    'section.unaccept': done,
    'section.enable': done,
    'section.disable': done,
    'section.setEnabledMany': done,
    'section.delete': { ok: true, departed: [] },
    'section.excludeActivity': done,
    'section.includeActivity': done,
    'section.excludeLap': done,
    'section.includeLap': done,
    'section.editBounds': { ok: true, departed: [] },
    'section.create': { sectionId: 'section-0' },
    'section.boundsPreview': { distanceMeters: 1800, avgGradePercent: 2.5, lapsRemeasured: 6 },
    'section.mergePreview': { dropped: [], lapsRemeasured: 3 },
    'section.merge': { sectionId: 'section-0', departed: [] },
    'section.restore': { ok: true, departed: [] },
    'route.rename': done,
    'route.excludeActivity': done,
    'route.includeActivity': done,
    'route.setReference': done,
    'route.resetReference': done,
    'heatmap.setHidden': done,
    'heatmap.setHiddenMany': done,
    'activity.setEdit': {
      edited: { name: null, sport: null, description: null, rpe: null },
      changes: [],
      source: { name: null, sport: null, description: null, rpe: null },
      editedAt: null,
      joined: false,
    },
    'activity.setLabels': { changes: [] },
    'labels.rename': { activityIds: [] },
    'labels.remove': { activityIds: [] },
    'activity.readyMany': done,
    'activity.stopReadyMany': done,
    'jobs.command': { done: true, reason: null },
    'detection.setEnabled': done,
    'detection.setStrictness': done,
    'detection.setSectionConfig': done,
    'settings.set': done,
    'garmin.connectKey': {
      status: 'connected',
      account: 'Demo Rider',
      pull: null,
      removal: null,
      replaced: null,
    },
    'garmin.disconnect': {
      status: 'off',
      account: null,
      pull: null,
      removal: null,
      replaced: null,
    },
    'garmin.state': { status: 'off', account: null, pull: null, removal: null, replaced: null },
    'strength.saveWorkout': { id: 'workout-4' },
    'strength.importSession': {
      outcome: 'saved',
      workoutId: 'workout-4',
      activityId: null,
      keptReason: null,
      refusal: null,
    },
    'strength.renameWorkout': done,
    'strength.deleteWorkout': done,
    'strength.restoreWorkout': done,
    'strength.setEquipment': done,
    'strength.liveEdit': {
      session: liveSession(),
      focus: liveFocus(),
      prefilledDaysAgo: 6,
      carriedTo: [],
    },
    'strength.correctSets': exerciseSets(
      strengthActivities[strengthActivities.length - 1] as DemoActivity
    ),
    'strength.revertSets': exerciseSets(
      strengthActivities[strengthActivities.length - 1] as DemoActivity
    ),
    'calendar.screen': calendarScreen(),
    'views.list': { views: [] },
    'views.save': {
      view: {
        id: 'view-demo-1',
        name: 'Demo view',
        address: '#/fitness',
        position: 0,
        createdAt: 1,
        updatedAt: 1,
      },
      replaced: false,
    },
    'views.rename': {
      id: 'view-demo-1',
      name: 'Demo view',
      address: '#/fitness',
      position: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    'views.reorder': done,
    'views.remove': done,
    'link.unlink': done,
    'calendar.weekAdd': {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    },
    'calendar.weekEdit': {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    },
    'calendar.weekMove': {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    },
    'calendar.weekRemove': {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    },
    'calendar.weekFillAccept': {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    },
    'calendar.weekFillPreview': {
      fromWeek: '2026-01-05',
      fromEnd: '2026-01-11',
      fromActivities: false,
      lines: [],
      weeks: [
        { week: '2026-01-05', planned: 2, done: 3, received: 0 },
        { week: '2025-12-29', planned: 0, done: 4, received: 0 },
      ],
    },
    'calendar.fetchWindow': {
      oldest: new Date(LIBRARY_END - 30 * DAY).toISOString().slice(0, 10),
      newest: new Date(LIBRARY_END).toISOString().slice(0, 10),
    },
    'import.begin': { importId: 1, offset: 0 },
    'import.check': { files: [] },
    'import.commit': { jobId: 1 },
    'import.entries': { page: { runId: 1, count: 0, months: [], undated: 0, entries: [] } },
    'import.summary': {
      summary: {
        runId: 1,
        confirmed: false,
        totals: {
          new: 39,
          enhances: 0,
          held: 2,
          notActivity: 0,
          unsupported: 1,
          unreadable: 0,
          copies: 0,
        },
        possibleDuplicates: 0,
        firstStart: null,
        lastStart: null,
        distance: 0,
        elapsed: 0,
        sports: [],
        years: [],
        undated: { new: 0, enhances: 0, held: 0 },
        refusals: [],
        wellnessDays: 0,
      },
    },
    'import.result': {
      result: {
        runId: 1,
        state: 'done',
        halt: null,
        stored: 39,
        firstStart: null,
        lastStart: null,
        distance: 0,
        elapsed: 0,
        sports: [],
        linked: 0,
        held: 2,
        possibleDuplicates: 0,
        failed: 0,
        failures: [],
        notActivity: 0,
        copies: 0,
        skipped: 1,
        wellnessDays: 0,
        wellnessFound: 0,
        wellnessUnread: false,
      },
    },
    'import.resultPage': { entries: [] },
    'import.confirm': done,
    'import.cancel': done,
    'import.stop': done,
    'import.status': {
      state: 'done',
      stopped: null,
      detail: null,
      seen: 42,
      stored: 39,
      alreadyStored: 2,
      failed: 0,
      notActivity: 0,
      copies: 0,
      otherFormat: 1,
      skipped: 0,
      ambiguous: 0,
      current: null,
      failures: [],
      runId: null,
    },
  };
}
