import {
  readStreams,
  requestStreams,
  DETAIL_STREAM_TYPES,
  streamTypesKey,
  PREVIEW_STREAM_TYPES,
} from '@/features/activity/lib/engineStreams';
import { resolveDetailCoordinates } from '@/features/activity/lib/detailCoordinates';
import { useAuthStore } from '@/shared/app/AuthStore';
import { getActivityStreams } from '@/shared/demo/activity';
import { getEngine } from '@/shared/native/engine';
import { streamBuffers } from '@/__tests__/__shared__/streamBuffers';
import { encodeTrack } from '@/__tests__/__shared__/trackBytes';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
        ...Object.fromEntries(
          ['decodeCoords', 'decodeCoordsFlat'].map((name) => {
            const decode = jest.requireActual('../../../../../modules/veloqrs/src/coords')[name];
            return [
              name,
              (buf: ArrayBuffer) => {
                const out = decode(buf);
                mockDecoded.push(out);
                return out;
              },
            ];
          })
        ),
      }),
  ])
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

const engine = {
  getActivityStreams: jest.fn(),
  syncActivityStreams: jest.fn(),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

function setDemoMode(on: boolean) {
  useAuthStore.setState({ isDemoMode: on });
}

const mockDecoded: unknown[] = [];

const SAMPLES = 18_000;

const OBJECTS_PER_SAMPLE = 3;

function longRide(samples: number) {
  const series = (f: (i: number) => number) => Array.from({ length: samples }, (_, i) => f(i));
  return streamBuffers({
    latlng: encodeTrack(
      Array.from({ length: samples }, (_, i) => ({
        latitude: 46 + i * 1e-5,
        longitude: 7 + i * 1e-5,
      }))
    ),
    time: series((i) => i),
    altitude: series((i) => 400 + (i % 100)),
    heartrate: series((i) => 120 + (i % 40)),
    watts: series((i) => 180 + (i % 60)),
    cadence: series((i) => 85 + (i % 10)),
    velocitySmooth: series((i) => 8 + (i % 5) * 0.1),
    distance: series((i) => i * 8),
    gradeSmooth: series((i) => (i % 20) - 10),
    temp: series(() => 18),
    wbal: series((i) => 20_000 - (i % 500)),
    gap: series((i) => 4 + (i % 7) * 0.1),
  });
}

function countObjects(roots: unknown[]): number {
  const seen = new Set<object>();
  const stack: unknown[] = [...roots];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) continue;
    for (const child of Object.values(value)) stack.push(child);
  }
  return seen.size;
}

function openActivity(samples: number): { objects: number; points: number } {
  const engine = { getActivityStreams: jest.fn(() => longRide(samples)) };
  (getEngine as jest.Mock).mockReturnValue(engine);
  mockDecoded.length = 0;

  const streams = readStreams('ride-1', DETAIL_STREAM_TYPES);
  const coordinates = resolveDetailCoordinates({ streamLatLng: streams?.latlng });

  return {
    objects: countObjects([streams, coordinates, ...mockDecoded]),
    points: coordinates.length,
  };
}

afterAll(settleVariants);

describe('engineStreams', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the engine's stream store is a bounded LRU, far smaller than the
   * demo fixture set, so demo activities are usually absent from it.
   * Expected behaviour: a demo-mode miss is answered by the fixture generator
   * and never turned into a network request, while live-mode behaviour is
   * unchanged.
   */

  describe('readStreams in demo mode', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
    });

    afterEach(() => {
      setDemoMode(false);
    });

    it('answers a store miss from the demo generator', () => {
      engine.getActivityStreams.mockReturnValue(null);
      setDemoMode(true);

      const streams = readStreams('demo-test-0', DETAIL_STREAM_TYPES);

      expect(streams).not.toBeNull();
      expect(streams?.time?.length).toBeGreaterThan(0);
      expect(streams?.latlng?.length).toBeGreaterThan(0);
    });

    it('answers in the shape a stored body reads in, so the track draws the same', () => {
      engine.getActivityStreams.mockReturnValue(null);
      setDemoMode(true);

      const streams = readStreams('demo-test-0', DETAIL_STREAM_TYPES)!;
      const generated = getActivityStreams('demo-test-0')!;

      expect(streams.time).toBeInstanceOf(Float64Array);
      expect(streams.heartrate).toEqual(new Float64Array(generated.heartrate!));
      expect(streams.latlng).toBeInstanceOf(Float64Array);
      expect(streams.latlng).toHaveLength(generated.latlng!.length * 2);
      expect(resolveDetailCoordinates({ streamLatLng: streams.latlng })).toEqual(
        generated.latlng!.map(([latitude, longitude]) => ({ latitude, longitude }))
      );
    });

    it('still reads a stored body before falling back', () => {
      engine.getActivityStreams.mockReturnValue(streamBuffers({ time: [0, 5, 10] }));
      setDemoMode(true);

      const streams = readStreams('demo-test-0', DETAIL_STREAM_TYPES);

      expect(streams?.time).toEqual(new Float64Array([0, 5, 10]));
    });

    it('returns null on a miss outside demo mode', () => {
      engine.getActivityStreams.mockReturnValue(null);
      setDemoMode(false);

      expect(readStreams('some-live-id', DETAIL_STREAM_TYPES)).toBeNull();
    });

    it('never asks Rust to fetch streams while in demo mode', () => {
      setDemoMode(true);
      requestStreams('demo-test-0', DETAIL_STREAM_TYPES);
      expect(engine.syncActivityStreams).not.toHaveBeenCalled();

      setDemoMode(false);
      requestStreams('live-id', DETAIL_STREAM_TYPES);
      expect(engine.syncActivityStreams).toHaveBeenCalledWith(
        'live-id',
        [...DETAIL_STREAM_TYPES].sort().join(',')
      );
    });
  });

  /**
   * Scenario: `stream_bodies.types` is documented in `016_stream_bodies.sql` as
   * the requested series "comma-joined and sorted", and it is the primary key.
   * Expected behaviour: two call sites asking for the same series in different
   * orders address one cached row rather than two.
   */

  describe('streamTypesKey', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      useAuthStore.setState({ isDemoMode: false });
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
    });

    it('is order independent', () => {
      expect(streamTypesKey(['watts', 'time', 'latlng'])).toBe(
        streamTypesKey(['latlng', 'time', 'watts'])
      );
    });

    vaultIt('joins on a comma in sorted order', () => {
      expect(streamTypesKey(['watts', 'time', 'latlng'])).toBe('latlng,time,watts');
    });

    vaultIt('leaves the empty selection empty', () => {
      expect(streamTypesKey([])).toBe('');
    });

    vaultIt('does not mutate the caller array', () => {
      const types = ['watts', 'time'];
      streamTypesKey(types);
      expect(types).toEqual(['watts', 'time']);
    });

    it('reads and requests the shipped selections under the same key', () => {
      engine.getActivityStreams.mockReturnValue(null);

      readStreams('a1', DETAIL_STREAM_TYPES);
      requestStreams('a1', DETAIL_STREAM_TYPES);

      const readKey = engine.getActivityStreams.mock.calls[0][1];
      const requestKey = engine.syncActivityStreams.mock.calls[0][1];
      expect(readKey).toBe(requestKey);
      expect(readKey).toBe(streamTypesKey(DETAIL_STREAM_TYPES));
      expect(readKey).toBe([...DETAIL_STREAM_TYPES].sort().join(','));
    });

    it('keeps the preview selection distinct from the detail selection', () => {
      expect(streamTypesKey(PREVIEW_STREAM_TYPES)).not.toBe(streamTypesKey(DETAIL_STREAM_TYPES));
    });
  });
});

describe('activityOpenObjectCount', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: a five-hour ride opens with 18,000 samples read from the engine's
   * stream store. A demo library never reaches this path, since its streams come
   * from the generator, so a session measured on demo data reads flat whatever
   * the real decode allocates.
   * Expected behaviour: an open builds a bounded number of objects per sample,
   * counted rather than timed. The count covers what the decoder hands back,
   * kept or dropped, and everything the streams and the map line retain. A copy
   * made and dropped elsewhere on the way is garbage, not growth, and not seen.
   */

  // Three per sample is what an open builds today: the decoder's point object,
  // the pair the streams keep and the object the map line keeps. The count only
  // moves down from here.

  /** Every distinct object reachable from the roots, typed arrays counted once. */

  describe('opening a long ride from stored streams', () => {
    beforeEach(() => {
      useAuthStore.setState({ isDemoMode: false });
    });

    it('runs the stored-stream decode, not the demo generator', () => {
      const { points } = openActivity(SAMPLES);

      expect(points).toBe(SAMPLES);
      expect(mockDecoded.length).toBeGreaterThan(0);
    });

    it('builds a bounded number of objects per sample', () => {
      const { objects } = openActivity(SAMPLES);

      expect(objects).toBeLessThanOrEqual(SAMPLES * OBJECTS_PER_SAMPLE + 50);
    });

    it('grows its object count with the ride, not faster', () => {
      const short = openActivity(SAMPLES / 4).objects;
      const long = openActivity(SAMPLES).objects;

      expect(long - short).toBeLessThanOrEqual((SAMPLES - SAMPLES / 4) * OBJECTS_PER_SAMPLE);
    });
  });
});
