/**
 * Scenario: the activity page groups its figures beside the map, shows the
 * engine's figures for a brushed range, exports the track as GPX, and marks the ends of
 * the line and colours it by grade.
 *
 * Expected behaviour: a figure the activity does not carry is left out and a
 * group with no figure is not drawn; a range shows the figures the engine gives
 * for it and leaves out any it does not; the GPX holds one
 * track point per position in order with its elevation; the endpoints source
 * holds the first and last position; the grade line is the phone's own banding.
 */

import { setUnitSystem, unitSystemNow } from '../../../web/connect/format';
import {
  rangeGroups,
  statGroups,
  keyFigures,
  fitToSave,
  gpxToSave,
  type DetailData,
} from '../../../web/connect/activity';
import {
  activityMapSpec,
  endpointsData,
  gradeLine,
  numberSections,
  speedLine,
  splitOverlay,
  trackLine,
  zoneLine,
  type ActivityMapInput,
  type LngLat,
} from '../../../web/connect/map/activityLayers';
import { zoneColour } from '../../../web/connect/theme';
import type { FfiActivityRange, FfiActivityRecord } from '../../../web/connect/schema';

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:00:00',
  movingTime: 3_600,
  distance: 30_000,
  elevationGain: 420,
  avgHr: 141.4,
  maxHr: 178,
  avgPower: 212.6,
  maxPower: 640,
  calories: 880,
  trainingLoad: 74,
  weatherTemp: 17.5,
  windSpeed: null,
} as unknown as FfiActivityRecord;

const SUMMARY = {
  id: 'ride-3',
  movingTime: 3_600,
  elapsedTime: 3_800,
  averageSpeed: 8.3,
  maxSpeed: 13,
};

const DETAIL = {
  fitnessImpact: { fitness: 1.2, fatigue: 3.4, form: -2.2, fitnessDays: 42, fatigueDays: 7 },
  highlights: { newGround: [{ activityId: 'ride-3', fraction: 0.12, tiles: 96, newTiles: 11 }] },
} as unknown as DetailData;

describe('the figures beside the map', () => {
  it('groups what the activity carries, in the order time, speed, heart rate, power, load, energy, conditions, new ground', () => {
    const groups = statGroups({ record: RECORD, summary: SUMMARY, detail: DETAIL });
    expect(groups.map((group) => group.key)).toEqual([
      'time',
      'speed',
      'heartRate',
      'power',
      'load',
      'energy',
      'conditions',
      'newGround',
    ]);
    const rows = Object.fromEntries(
      groups.map((group) => [group.key, group.rows.map((row) => row.key)])
    );
    expect(rows['time']).toEqual(['distance', 'movingTime', 'elapsedTime', 'climbing']);
    expect(rows['speed']).toEqual(['averageSpeed', 'topSpeed']);
    expect(rows['heartRate']).toEqual(['averageHr', 'maxHr']);
    expect(rows['power']).toEqual(['averagePower', 'maxPower']);
    expect(rows['load']).toEqual(['trainingLoad', 'fitness', 'fatigue', 'form']);
    expect(rows['energy']).toEqual(['calories']);
    expect(rows['conditions']).toEqual(['temperature']);
    expect(rows['newGround']).toEqual(['newGround']);
  });

  it('writes the figures with their units, and the fitness impact signed', () => {
    const flat = Object.fromEntries(
      statGroups({ record: RECORD, summary: SUMMARY, detail: DETAIL }).flatMap((group) =>
        group.rows.map((row) => [row.key, row.value])
      )
    );
    expect(flat['distance']).toBe('30.0 km');
    expect(flat['averageHr']).toBe('141 bpm');
    expect(flat['maxPower']).toBe('640 W');
    expect(flat['calories']).toBe('880 kcal');
    expect(flat['temperature']).toBe('18 °C');
    expect(flat['form']).toBe('-2.2');
    expect(flat['fitness']).toBe('+1.2');
    expect(flat['newGround']).toBe('12 %');
  });

  vaultIt(
    'leaves out the heart rate, power and conditions groups for an activity without them',
    () => {
      const bare = {
        ...RECORD,
        avgHr: null,
        maxHr: null,
        avgPower: null,
        maxPower: null,
        calories: null,
        trainingLoad: null,
        weatherTemp: null,
      } as unknown as FfiActivityRecord;
      const keys = statGroups({ record: bare, summary: SUMMARY, detail: undefined }).map(
        (group) => group.key
      );
      expect(keys).toEqual(['time', 'speed']);
    }
  );

  vaultIt('draws nothing before the record has answered', () => {
    expect(statGroups({ record: undefined, summary: SUMMARY, detail: DETAIL })).toEqual([]);
  });
});

describe('the key figures leading the page', () => {
  const figures = (record: FfiActivityRecord, detail: DetailData | undefined) =>
    keyFigures(statGroups({ record, summary: SUMMARY, detail })).map((row) => row.key);

  it('names distance, moving time, climbing, average power, average heart rate and load, in that order', () => {
    expect(figures(RECORD, DETAIL)).toEqual([
      'distance',
      'movingTime',
      'climbing',
      'averagePower',
      'averageHr',
      'trainingLoad',
    ]);
  });

  vaultIt('shows average speed where there is no power', () => {
    const noPower = { ...RECORD, avgPower: null } as unknown as FfiActivityRecord;
    expect(figures(noPower, DETAIL)).toEqual([
      'distance',
      'movingTime',
      'climbing',
      'averageSpeed',
      'averageHr',
      'trainingLoad',
    ]);
  });

  vaultIt(
    'leaves out a figure the activity does not carry and reads nothing before the record answers',
    () => {
      const bare = {
        ...RECORD,
        avgHr: null,
        trainingLoad: null,
        elevationGain: 0,
      } as unknown as FfiActivityRecord;
      expect(figures(bare, undefined)).toEqual(['distance', 'movingTime', 'averagePower']);
      expect(keyFigures([])).toEqual([]);
    }
  );
});

describe('the figures of a brushed range', () => {
  const range = {
    samples: 301,
    elapsedSeconds: 300,
    movingSeconds: 290,
    distance: 5000,
    climb: 80,
    descent: 20,
    averageGrade: 1.24,
    averageHeartRate: 151.4,
    maxHeartRate: 172,
    averageWatts: 240,
    maxWatts: 612,
    normalisedPower: 261,
    averageSpeed: 5,
    pace: { metric: '5:00 /km', imperial: '8:03 /mi' },
    averageCadence: 88,
  } as FfiActivityRange;

  const rows = (groups: ReturnType<typeof rangeGroups>) =>
    Object.fromEntries(groups.flatMap((group) => group.rows.map((row) => [row.key, row.value])));

  it("shows the engine's figures, the maximum, climb and normalised power among them", () => {
    const shown = rows(rangeGroups(range));
    expect(shown['maxPower']).toBe('612 W');
    expect(shown['normalisedPower']).toBe('261 W');
    expect(shown['climbing']).toBe('80 m');
    expect(shown['maxHr']).toBe('172 bpm');
    expect(shown['averageGrade']).toBe('1.2 %');
    expect(shown['averagePace']).toBe('5:00 /km');
  });

  vaultIt('leaves out a figure the engine left out, and a group with none', () => {
    const groups = rangeGroups({
      ...range,
      averageWatts: null,
      maxWatts: null,
      normalisedPower: null,
      averageCadence: null,
    });
    expect(groups.map((group) => group.key)).not.toContain('power');
    expect(groups.map((group) => group.key)).not.toContain('cadence');
  });

  vaultIt('is nothing for no answer', () => {
    expect(rangeGroups(null)).toEqual([]);
    expect(rangeGroups(undefined)).toEqual([]);
  });
});

describe('the GPX export', () => {
  const file = { filename: 'Lake_loop.gpx', content: '<gpx/>' };

  it('saves the file the phone wrote, as it is', () => {
    expect(gpxToSave({ outcome: 'ready', file })).toBe(file);
  });

  vaultIt('saves nothing for a missing track, a trimmed-away track or no answer', () => {
    expect(gpxToSave({ outcome: 'noTrack' })).toBeNull();
    expect(gpxToSave({ outcome: 'trimmedAway' })).toBeNull();
    expect(gpxToSave({ outcome: 'ready', file: null })).toBeNull();
    expect(gpxToSave(null)).toBeNull();
  });
});

describe('the FIT file the browser saves for an activity', () => {
  const file = { filename: 'Lake_loop.fit', content: 'RklU' };

  it('saves the bytes the phone wrote, decoded from the link answer', () => {
    const saved = fitToSave({ outcome: 'ready', file });
    expect(saved?.filename).toBe('Lake_loop.fit');
    expect(Array.from(saved?.bytes ?? [])).toEqual([70, 73, 84]);
  });

  vaultIt(
    'saves nothing for an activity with no samples, a trimmed-away track or no answer',
    () => {
      expect(fitToSave({ outcome: 'noRows' })).toBeNull();
      expect(fitToSave({ outcome: 'trimmedAway' })).toBeNull();
      expect(fitToSave({ outcome: 'ready', file: null })).toBeNull();
      expect(fitToSave(null)).toBeNull();
    }
  );
});

describe('the ends of the line and its colour', () => {
  const positions: LngLat[] = [
    [7.3, 46.2],
    [7.31, 46.21],
    [7.32, 46.22],
  ];

  it('marks the first and last position, start then end', () => {
    const collection = endpointsData(positions);
    expect(
      collection.features.map((f) => [
        f.properties?.['position'],
        (f.geometry as GeoJSON.Point).coordinates,
      ])
    ).toEqual([
      ['start', [7.3, 46.2]],
      ['end', [7.32, 46.22]],
    ]);
  });

  vaultIt('marks nothing on an empty track and one end on a single position', () => {
    expect(endpointsData([]).features).toEqual([]);
    expect(endpointsData([[7.3, 46.2]]).features).toHaveLength(1);
  });

  it('builds the phone grade banding over line-progress from the grade and distance streams', () => {
    const expression = gradeLine([0, 0, 8, 8, -8, -8], [0, 100, 200, 300, 400, 500], 'light');
    expect(expression?.[0]).toBe('step');
    expect(expression?.[1]).toEqual(['line-progress']);
  });

  vaultIt('gives no line without at least two grade samples', () => {
    expect(gradeLine([], [], 'light')).toBeNull();
    expect(gradeLine([3], [0], 'light')).toBeNull();
  });

  it('steps a power line once per zone band the ride crosses, in the zone colours', () => {
    const bands = [
      { zone: 1, upper: 100 },
      { zone: 2, upper: 200 },
      { zone: 3, upper: null },
    ];
    const watts = [50, 50, 150, 150, 300, 300];
    const distance = [0, 100, 200, 300, 400, 500];
    const expression = zoneLine(watts, distance, bands, 'light')!;
    expect(expression[0]).toBe('step');
    expect(expression[1]).toEqual(['line-progress']);
    const colours = expression.filter((_, at) => at === 2 || (at > 2 && at % 2 === 0));
    expect(colours).toEqual([zoneColour(1, false), zoneColour(2, false), zoneColour(3, false)]);
    const stops = expression.filter((_, at) => at > 2 && at % 2 === 1);
    expect(stops).toEqual([0.4, 0.8]);
  });

  vaultIt('uses the dark zone colours on a dark or satellite base', () => {
    const bands = [{ zone: 4, upper: null }];
    expect(zoneLine([1, 2], [0, 1], bands, 'satellite')![2]).toBe(zoneColour(4, true));
    expect(zoneLine([1, 2], [0, 1], bands, 'light')![2]).toBe(zoneColour(4, false));
  });

  vaultIt('gives no zone line without bands or without two samples', () => {
    expect(zoneLine([1, 2], [0, 1], [], 'light')).toBeNull();
    expect(zoneLine([1], [0], [{ zone: 1, upper: null }], 'light')).toBeNull();
  });

  it('bands speed against its own mean, faster on the cool side', () => {
    const expression = speedLine([5, 5, 10, 10, 15, 15], [0, 1, 2, 3, 4, 5], 'light')!;
    const colours = expression.filter((_, at) => at === 2 || (at > 2 && at % 2 === 0));
    expect(colours).toHaveLength(3);
    expect(new Set(colours).size).toBe(3);
    expect(speedLine([3, 3], [0, 1], 'light')).not.toBeNull();
    expect(speedLine([0, 0, 0], [0, 1, 2], 'light')).toBeNull();
  });

  vaultIt('chooses the banding by the stream the line is coloured by', () => {
    const distance = [0, 1, 2, 3];
    const grade = trackLine({ stream: 'grade', values: [0, 9, 9, -9], distance }, 'light');
    expect(grade).toEqual(gradeLine([0, 9, 9, -9], distance, 'light'));
    const power = trackLine(
      {
        stream: 'power',
        values: [50, 250],
        distance: [0, 1],
        zones: [
          { zone: 1, upper: 100 },
          { zone: 2, upper: null },
        ],
      },
      'light'
    );
    expect(power).toEqual(
      zoneLine(
        [50, 250],
        [0, 1],
        [
          { zone: 1, upper: 100 },
          { zone: 2, upper: null },
        ],
        'light'
      )
    );
    expect(
      trackLine({ stream: 'heartrate', values: [1, 2], distance: [0, 1] }, 'light')
    ).toBeNull();
  });

  it('numbers the sections by the order the track meets them, a repeat keeping its number', () => {
    expect(numberSections(['col', 'ford', 'col', 'bridge'])).toEqual(
      new Map([
        ['col', 1],
        ['ford', 2],
        ['bridge', 3],
      ])
    );
  });

  vaultIt('writes the number on each section feature and draws it with a label layer', () => {
    const overlay = splitOverlay(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { kind: 'section', id: 'col' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [0, 0],
                [1, 1],
              ],
            },
          },
          {
            type: 'Feature',
            properties: { kind: 'section', id: 'ford' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [1, 1],
                [2, 2],
              ],
            },
          },
        ],
      })
    );
    expect(overlay.sections.features.map((f) => f.properties?.['number'])).toEqual(['1', '2']);
    const spec = activityMapSpec({
      base: 'light',
      activityId: 'ride-3',
      revision: 1,
      overlay,
      crosshair: null,
      highlightedSectionId: null,
      compare: [],
    });
    const label = spec.layers.find((l) => l.id === 'section-number');
    expect(label?.type).toBe('symbol');
    expect(JSON.stringify(label)).toContain('"text-field":["get","number"]');
    expect(JSON.stringify(label)).toContain('"text-font"');
  });

  vaultIt(
    'draws the gradient layer only when a line was given, and the solid line otherwise',
    () => {
      const input: ActivityMapInput = {
        base: 'light',
        activityId: 'ride-3',
        revision: 1,
        overlay: { sections: empty(), portions: empty(), markers: empty() },
        crosshair: null,
        highlightedSectionId: null,
        compare: [],
      };
      const layer = (spec: ReturnType<typeof activityMapSpec>) =>
        spec.layers.find((l) => l.id === 'route-gradient-line');
      expect(JSON.stringify(layer(activityMapSpec(input)))).toContain('"line-opacity":0');
      const coloured = activityMapSpec({
        ...input,
        gradient: ['step', ['line-progress'], '#000', 1, '#111'],
      });
      expect(JSON.stringify(layer(coloured))).toContain('"line-gradient"');
    }
  );

  it('holds the endpoints in the source the phone layers read', () => {
    const input: ActivityMapInput = {
      base: 'light',
      activityId: 'ride-3',
      revision: 1,
      overlay: { sections: empty(), portions: empty(), markers: empty() },
      crosshair: null,
      highlightedSectionId: null,
      compare: [],
      endpoints: endpointsData(positions),
    };
    const source = activityMapSpec(input).sources['endpoints'];
    expect(JSON.stringify(source)).toContain('"position":"start"');
  });
});

function empty(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

describe('the unit system the activity page passes to the interval facts', () => {
  afterEach(() => setUnitSystem('metric'));

  vaultIt('follows the phone’s choice as it changes', () => {
    expect(unitSystemNow()).toBe('metric');
    setUnitSystem('imperial');
    expect(unitSystemNow()).toBe('imperial');
  });
});
