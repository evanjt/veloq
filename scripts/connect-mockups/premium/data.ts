// The figures the premium mock-ups show. They are drawn for the mock-ups and read nothing from a
// phone: each page's real reads supply these numbers once the page is rebuilt.

export type Sport = 'ride' | 'run' | 'strength' | 'water';

export interface Row {
  id: string;
  name: string;
  date: string;
  sport: Sport;
  distance: string;
  time: string;
  climb: string;
  effort: string;
  route: string | null;
  records: number;
}

export const ROWS: Row[] = [
  r(
    'a1',
    'Lakeshore loop',
    'Sat 28 Nov',
    'ride',
    '62.4 km',
    '2:08:14',
    '540 m',
    '212 W',
    'Lakeshore',
    1
  ),
  r(
    'a2',
    'Morning easy',
    'Fri 27 Nov',
    'run',
    '8.2 km',
    '46:31',
    '62 m',
    '141 bpm',
    'Park circuit',
    0
  ),
  r(
    'a3',
    'Hill repeats',
    'Thu 26 Nov',
    'ride',
    '38.9 km',
    '1:31:02',
    '812 m',
    '248 W',
    'Ridge road',
    2
  ),
  r('a4', 'Upper body', 'Wed 25 Nov', 'strength', '', '58:00', '', '18 sets', null, 0),
  r(
    'a5',
    'Tempo intervals',
    'Tue 24 Nov',
    'run',
    '11.6 km',
    '55:20',
    '88 m',
    '158 bpm',
    'River path',
    0
  ),
  r(
    'a6',
    'Lakeshore loop',
    'Sun 22 Nov',
    'ride',
    '61.9 km',
    '2:10:47',
    '532 m',
    '205 W',
    'Lakeshore',
    0
  ),
  r('a7', 'Recovery swim', 'Sat 21 Nov', 'water', '1.8 km', '41:12', '', '128 bpm', null, 0),
  r(
    'a8',
    'Long run',
    'Fri 20 Nov',
    'run',
    '21.1 km',
    '1:52:09',
    '174 m',
    '149 bpm',
    'River path',
    1
  ),
  r(
    'a9',
    'Ridge road',
    'Thu 19 Nov',
    'ride',
    '44.0 km',
    '1:44:38',
    '690 m',
    '226 W',
    'Ridge road',
    0
  ),
  r('a10', 'Lower body', 'Wed 18 Nov', 'strength', '', '1:04:00', '', '22 sets', null, 0),
  r(
    'a11',
    'Park circuit',
    'Tue 17 Nov',
    'run',
    '7.9 km',
    '44:02',
    '58 m',
    '139 bpm',
    'Park circuit',
    0
  ),
  r(
    'a12',
    'Valley out and back',
    'Sun 15 Nov',
    'ride',
    '88.3 km',
    '3:12:40',
    '960 m',
    '198 W',
    null,
    0
  ),
];

function r(
  id: string,
  name: string,
  date: string,
  sport: Sport,
  distance: string,
  time: string,
  climb: string,
  effort: string,
  route: string | null,
  records: number
): Row {
  return { id, name, date, sport, distance, time, climb, effort, route, records };
}

export const SPORT_NAME: Record<Sport, string> = {
  ride: 'Ride',
  run: 'Run',
  strength: 'Strength',
  water: 'Swim',
};

export const SPORT_COLOUR: Record<Sport, string> = {
  ride: 'var(--colour-sport-ride)',
  run: 'var(--colour-sport-run)',
  strength: 'var(--colour-sport-strength)',
  water: 'var(--colour-sport-water)',
};

/** A smooth deterministic series: a few overlapping waves, scaled to `low`..`high`. */
export function series(count: number, low: number, high: number, seed: number): number[] {
  return Array.from({ length: count }, (_, at) => {
    const t = at / (count - 1);
    const wave =
      0.5 +
      0.28 * Math.sin(t * 9 + seed) +
      0.14 * Math.sin(t * 23 + seed * 2.1) +
      0.08 * Math.sin(t * 57 + seed * 0.7);
    return low + (high - low) * Math.min(1, Math.max(0, wave));
  });
}

/** Closed loop and out-and-back lines in a 1000x700 map space, one per activity on the map. */
export const LINES: { id: string; sport: Sport; points: [number, number][] }[] = [
  { id: 'a1', sport: 'ride', points: loop(520, 360, 250, 150, 0.2, 9) },
  { id: 'a6', sport: 'ride', points: loop(520, 362, 246, 148, 0.2, 9.4) },
  { id: 'a3', sport: 'ride', points: loop(700, 250, 120, 90, 1.1, 5) },
  { id: 'a9', sport: 'ride', points: loop(690, 260, 150, 110, 1.0, 6) },
  { id: 'a12', sport: 'ride', points: loop(450, 340, 400, 250, 0.4, 3) },
  { id: 'a2', sport: 'run', points: loop(300, 470, 70, 50, 0.5, 4) },
  { id: 'a11', sport: 'run', points: loop(304, 472, 66, 48, 0.5, 4.3) },
  { id: 'a5', sport: 'run', points: loop(380, 500, 120, 40, 0.1, 7) },
  { id: 'a8', sport: 'run', points: loop(400, 480, 220, 90, 0.2, 8) },
];

function loop(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  twist: number,
  lobes: number
): [number, number][] {
  return Array.from({ length: 72 }, (_, at) => {
    const t = (at / 72) * Math.PI * 2;
    const bend = 1 + 0.07 * Math.sin(t * lobes + twist) + 0.025 * Math.sin(t * (lobes + 2));
    return [cx + rx * bend * Math.cos(t + twist * 0.2), cy + ry * bend * Math.sin(t)] as [
      number,
      number,
    ];
  });
}

export const MUSCLES = [
  { slug: 'quadriceps', shade: 5 },
  { slug: 'gluteal', shade: 4 },
  { slug: 'hamstring', shade: 4 },
  { slug: 'chest', shade: 3 },
  { slug: 'upper-back', shade: 4 },
  { slug: 'trapezius', shade: 3 },
  { slug: 'deltoids', shade: 3 },
  { slug: 'biceps', shade: 2 },
  { slug: 'triceps', shade: 2 },
  { slug: 'abs', shade: 2 },
  { slug: 'lower-back', shade: 2 },
  { slug: 'calves', shade: 3 },
  { slug: 'forearm', shade: 1 },
];

export const MUSCLE_NAMES: Record<string, string> = {
  quadriceps: 'Quadriceps',
  gluteal: 'Glutes',
  hamstring: 'Hamstrings',
  chest: 'Chest',
  'upper-back': 'Upper back',
  trapezius: 'Trapezius',
  deltoids: 'Shoulders',
  biceps: 'Biceps',
  triceps: 'Triceps',
  abs: 'Abdominals',
  'lower-back': 'Lower back',
  calves: 'Calves',
  forearm: 'Forearms',
};
