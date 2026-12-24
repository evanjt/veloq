/**
 * Scenario: the map read answers an opening frame on every read, and a
 * background sync fires reads while the map is open.
 *
 * Expected behaviour: the camera opens on the first frame the read answers and
 * the later ones move nothing.
 */

import { act, renderHook } from '@testing-library/react-native';
import { useRef } from 'react';

import { useRegionalMapCamera } from '@/features/maps/hooks/useRegionalMapCamera';
import type { OpeningFrame } from '@/features/maps/lib/openingFrame';

function frame(lat: number, lng: number, worldSpanning = false): OpeningFrame {
  return {
    targetBounds: { sw: [lng, lat], ne: [lng + 0.02, lat + 0.02] },
    center: [lng + 0.01, lat + 0.01],
    worldSpanning,
    clusterZoom: worldSpanning ? 5 : 9,
  };
}

const BERN = frame(46.94, 7.44);
const PLUS_ONE = frame(46.94, 7.45);
const WORLD = frame(-40, -120, true);

const surface = {
  fitBounds: jest.fn(),
  setCamera: jest.fn(),
  cameraCommanded: () => false,
};
const commands = () => surface.fitBounds.mock.calls.length + surface.setCamera.mock.calls.length;

const OVERVIEW = { top: 120, right: 40, bottom: 200, left: 40 };

/** The camera the map opened on, as the surface was given it. */
const STORED: { center: [number, number]; zoom: number } = { center: [7.44, 46.94], zoom: 15 };

function render(
  initial: OpeningFrame | null,
  cameraRestored = false,
  initialCamera: { center: [number, number]; zoom: number } = STORED
) {
  return renderHook(
    ({ openingFrame }: { openingFrame: OpeningFrame | null }) => {
      const surfaceRef = useRef(surface);
      return useRegionalMapCamera({
        openingFrame,
        surfaceRef,
        cameraRestored,
        initialCamera,
        overviewPadding: OVERVIEW,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any);
    },
    { initialProps: { openingFrame: initial } }
  );
}

describe('the regional map opening camera', () => {
  it('opens on the centre of the frame the read answered', async () => {
    const { result } = await render(BERN);
    expect(result.current.mapCenter).toEqual(BERN.center);
  });

  /// The zoom and centre the taps and the fan read are kept by region events, and
  /// a restored map gets none before the athlete moves it, so they must start
  /// from the camera the map opened on, not from the fit.
  describe('the zoom and centre before any region event', () => {
    it('starts from a restored camera, so a tap reads the zoom the map opened at', async () => {
      const { result } = await render(BERN, true);
      expect(result.current.currentZoomRef.current).toBe(15);
      expect(result.current.currentCenterRef.current).toEqual([7.44, 46.94]);
    });

    it('keeps the default zoom and takes the fit centre when nothing was restored', async () => {
      const { result } = await render(BERN);
      expect(result.current.currentZoomRef.current).toBe(10);
      expect(result.current.currentCenterRef.current).toEqual(result.current.mapCenter);
    });
  });

  /// A read that keeps nothing has no frame, so the first frame that arrives is
  /// what the camera opens on.
  it('takes the first frame it is given, not the empty mount', async () => {
    const { result, rerender } = await render(null);
    expect(result.current.mapCenter).toBeNull();

    await rerender({ openingFrame: BERN });
    expect(result.current.mapCenter).toEqual(BERN.center);

    await rerender({ openingFrame: PLUS_ONE });
    expect(result.current.mapCenter).toEqual(BERN.center);
  });

  describe('the opening fit', () => {
    beforeEach(() => {
      surface.fitBounds.mockClear();
      surface.setCamera.mockClear();
      jest.useFakeTimers();
    });
    afterEach(() => jest.useRealTimers());

    it('fits once and leaves the camera alone for later reads', async () => {
      const { result, rerender } = await render(BERN);
      await act(() => result.current.markUserInteracted());
      expect(commands()).toBe(1);
      expect(surface.fitBounds.mock.calls[0]?.[0]).toEqual(BERN.targetBounds);

      await rerender({ openingFrame: PLUS_ONE });
      await rerender({ openingFrame: { ...PLUS_ONE } });
      expect(commands()).toBe(1);
    });

    it('fits once when the frame arrives after the first settle, then stays put', async () => {
      const { result, rerender } = await render(null);
      await act(() => result.current.markUserInteracted());
      expect(commands()).toBe(0);

      await rerender({ openingFrame: BERN });
      expect(commands()).toBe(1);

      await rerender({ openingFrame: PLUS_ONE });
      expect(commands()).toBe(1);
    });

    it('leaves the camera to a command made before the first settle', async () => {
      const { result, rerender } = await render(BERN);
      const commanded = jest.spyOn(surface, 'cameraCommanded').mockReturnValue(true);

      await act(() => result.current.markUserInteracted());
      await rerender({ openingFrame: PLUS_ONE });

      expect(commands()).toBe(0);
      commanded.mockRestore();
    });

    it('ignores a user pan once the programmatic window has passed', async () => {
      const { result } = await render(BERN);
      await act(() => result.current.markUserInteracted());
      await act(() => {
        jest.advanceTimersByTime(700);
      });
      await act(() => result.current.markUserInteracted());
      expect(commands()).toBe(1);
    });

    it('jumps with one setCamera and no fit for a world-spanning frame', async () => {
      const { result } = await render(WORLD);
      await act(() => result.current.markUserInteracted());
      expect(surface.setCamera).toHaveBeenCalledTimes(1);
      expect(surface.setCamera.mock.calls[0]?.[0]).toEqual({
        center: WORLD.center,
        zoom: WORLD.clusterZoom,
      });
      expect(surface.fitBounds).not.toHaveBeenCalled();
    });

    it('issues no camera command over a restored camera', async () => {
      const { result, rerender } = await render(null, true);
      await act(() => result.current.markUserInteracted());
      await rerender({ openingFrame: BERN });
      await rerender({ openingFrame: PLUS_ONE });
      expect(commands()).toBe(0);
    });

    it('issues no camera command when a restored camera settles with a frame loaded', async () => {
      const { result } = await render(BERN, true);
      await act(() => result.current.markUserInteracted());
      expect(commands()).toBe(0);
    });
  });
});
