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
import { streamBuffers } from '../__shared__/streamBuffers';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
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
