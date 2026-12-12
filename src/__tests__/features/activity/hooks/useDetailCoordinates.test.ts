/**
 * Scenario: `get_gps_track` was the last coordinate export still boxing a
 * record per point in Rust, and seven callers took it. The detail screen's is
 * the worst of them: it re-runs on every `activities` announcement, and a full
 * ride is tens of thousands of points.
 *
 * Expected behaviour: the stored track crosses as the varint blob, the same
 * encoding the section line and the representative route already use, and the reader
 * puts it through `decodeCoords` untouched.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeCoords, decodeCoordsFlat } from 'veloqrs';
import type { ActivityStreamBuffers } from 'veloqrs';
import { useDetailCoordinates } from '@/features/activity/hooks/useDetailCoordinates';
import { useActivityDetailStreams } from '@/features/activity/hooks/useActivities';
import { getEngine } from '@/shared/native/engine';
import { streamBuffers } from '@/__tests__/__shared__/streamBuffers';

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).activities,
    decodeCoords: jest.fn(() => []),
  })
);

const BLOB = new Uint8Array([2, 1, 2, 3, 4]).buffer;
const EMPTY = new Uint8Array([]).buffer;

// The real `useEngineRead` runs here rather than a stub of it, so the stub
// engine has to carry the channel it subscribes on.
const engine = {
  getGpsTrack: jest.fn(() => BLOB),
  getActivityStreams: jest.fn<ActivityStreamBuffers | null, []>(() => null),
  syncActivityStreams: jest.fn(),
  subscribe: () => () => {},
};

const POINTS = [
  { latitude: 46.2044, longitude: 7.3601 },
  { latitude: 46.2051, longitude: 7.3612 },
];

beforeEach(() => {
  jest.clearAllMocks();
  (getEngine as jest.Mock).mockReturnValue(engine);
  engine.getGpsTrack.mockReturnValue(BLOB);
  engine.getActivityStreams.mockReturnValue(null);
  (decodeCoords as jest.Mock).mockReturnValue(POINTS);
  (decodeCoordsFlat as jest.Mock).mockReturnValue(new Float64Array(0));
});

async function renderDetailStreams() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { ...(await renderHook(() => useActivityDetailStreams('a1'), { wrapper })), client };
}

describe('the detail stream read and stored-track fallback', () => {
  vaultIt(
    'waits for a stream body containing latlng without reading the stored track',
    async () => {
      engine.getActivityStreams.mockReturnValue(streamBuffers({ latlng: BLOB }));
      (decodeCoordsFlat as jest.Mock).mockReturnValue(new Float64Array([46.2, 7.35]));
      const { result, rerender, unmount, client } = await renderDetailStreams();

      expect(engine.getGpsTrack).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(result.current.coordinates).toEqual([{ latitude: 46.2, longitude: 7.35 }])
      );
      expect(engine.getGpsTrack).not.toHaveBeenCalled();
      await rerender(undefined);
      expect(engine.getGpsTrack).not.toHaveBeenCalled();
      await unmount();
      client.clear();
    }
  );

  it('reads the stored track once after the stream body settles empty', async () => {
    const { result, rerender, unmount, client } = await renderDetailStreams();

    expect(engine.getGpsTrack).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.coordinates).toEqual(POINTS));
    expect(engine.getGpsTrack).toHaveBeenCalledTimes(1);
    await rerender(undefined);
    expect(engine.getGpsTrack).toHaveBeenCalledTimes(1);
    await unmount();
    client.clear();
  });
});

describe('the stored track crosses the FFI encoded', () => {
  vaultIt('waits for the stream read before opening the stored track', async () => {
    const { rerender } = await renderHook(
      ({ pending }: { pending: boolean }) => useDetailCoordinates('a1', undefined, pending),
      {
        initialProps: { pending: true },
      }
    );

    expect(engine.getGpsTrack).not.toHaveBeenCalled();
    await rerender({ pending: false });
    expect(engine.getGpsTrack).toHaveBeenCalledTimes(1);
  });
  vaultIt('decodes the blob the engine returned, untouched', async () => {
    const { result } = await renderHook(() => useDetailCoordinates('a1', undefined));

    expect(decodeCoords).toHaveBeenCalledWith(BLOB);
    expect(result.current).toEqual(POINTS);
  });

  it('reads an empty blob as no line', async () => {
    engine.getGpsTrack.mockReturnValue(EMPTY);
    (decodeCoords as jest.Mock).mockReturnValue([]);

    const { result } = await renderHook(() => useDetailCoordinates('a1', undefined));

    expect(result.current).toEqual([]);
  });

  it('does not read the engine at all when the stream body is already there', async () => {
    const streamLatLng = new Float64Array([46.2, 7.35, 46.21, 7.36]);
    const { result } = await renderHook(() => useDetailCoordinates('a1', streamLatLng));

    expect(engine.getGpsTrack).not.toHaveBeenCalled();
    expect(decodeCoords).not.toHaveBeenCalled();
    expect(result.current).toEqual([
      { latitude: 46.2, longitude: 7.35 },
      { latitude: 46.21, longitude: 7.36 },
    ]);
  });
});
