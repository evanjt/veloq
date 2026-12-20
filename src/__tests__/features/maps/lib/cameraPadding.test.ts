import { fitInsetOptions, visibleMapInset } from '@/features/maps/lib/activityCamera';
import {
  focusFitInset,
  selectionCameraSpec,
  selectionFrame,
} from '@/features/maps/lib/selectionFrame';
import {
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  mapSheetCoveredHeight,
} from '@/shared/app/mapSheetStop';
import {
  AUTOMATIC_FIT_MAX_ZOOM,
  chooseFitInset,
  fitZoom,
  openingCamera,
  paddedFit,
  settleCameraAction,
  terrainOpeningCamera,
} from '@/features/maps/lib/cameraPadding';
import { sectionCameraSpec } from '@/features/routes/lib/sectionMapCamera';
import { ROUTE_MAP_FIT_PADDING, routeCameraSpec } from '@/features/routes/lib/routeMapCamera';

const bounds = { sw: [6.9, 46.2] as [number, number], ne: [7.0, 46.25] as [number, number] };
const page = { width: 400, height: 600 };

describe('camera padding', () => {
  const covered = visibleMapInset({ ...page, coveredBottom: 300 });

  it('pads the camera by the part the sheet covers', () => {
    expect(covered.bottom).toBeGreaterThanOrEqual(300);
  });

  describe('opening camera', () => {
    const saved = { center: [6.95, 46.225] as [number, number], zoom: 13, bearing: 20, pitch: 60 };

    it('carries the inset and keeps bearing and pitch', () => {
      const { camera } = openingCamera(saved, covered, { bounds, ...page });
      expect(camera.padding).toEqual(covered);
      expect(camera.bearing).toBe(20);
      expect(camera.pitch).toBe(60);
      expect(camera.center).toEqual(saved.center);
    });

    it('refits when the zoom no longer holds the track in the visible frame', () => {
      const full = fitZoom(bounds, page, visibleMapInset(page), 20);
      const tight = fitZoom(bounds, page, covered, 20);
      expect(tight).toBeLessThan(full);
      const atFull = { ...saved, zoom: (full + tight) / 2 + 0.001 };
      expect(openingCamera(atFull, covered, { bounds, ...page }).refit).toBe(true);
    });

    it('keeps the zoom when the track already fits the visible frame', () => {
      const fits = { ...saved, zoom: fitZoom(bounds, page, covered, 20) - 0.5 };
      expect(openingCamera(fits, covered, { bounds, ...page }).refit).toBe(false);
    });

    it('does not refit with no bounds', () => {
      expect(openingCamera(saved, covered, { bounds: null, ...page }).refit).toBe(false);
    });
  });

  describe('terrain opening camera', () => {
    const saved = { center: [6.95, 46.225] as [number, number], zoom: 13, bearing: 20, pitch: 60 };

    it('keeps a pinned camera as it was, padded to the visible frame, and carries its subject', () => {
      const fits = { ...saved, zoom: fitZoom(bounds, page, covered, 20) - 0.5 };
      expect(terrainOpeningCamera(fits, covered, { bounds, ...page }, true)).toEqual({
        ...fits,
        padding: covered,
        padCamera: true,
        subjectBounds: bounds,
      });
    });

    it('fits a computed camera that is two zooms too loose', () => {
      const loose = { ...saved, zoom: fitZoom(bounds, page, covered, 20) - 2 };
      expect(terrainOpeningCamera(loose, covered, { bounds, ...page }, false)).toEqual({
        bounds,
        bearing: 20,
        pitch: 60,
        padding: covered,
        padCamera: true,
      });
    });

    it('fits a computed camera that holds the track, so the opening carries bounds', () => {
      const fits = { ...saved, zoom: fitZoom(bounds, page, covered, 20) - 0.5 };
      const spec = terrainOpeningCamera(fits, covered, { bounds, ...page }, false);
      expect(spec.bounds).toEqual(bounds);
    });

    it('fits a computed camera that is too close', () => {
      const tooClose = { ...saved, zoom: fitZoom(bounds, page, covered, 20) + 1 };
      expect(terrainOpeningCamera(tooClose, covered, { bounds, ...page }, false)).toEqual({
        bounds,
        bearing: 20,
        pitch: 60,
        padding: covered,
        padCamera: true,
      });
    });

    it('fits a pinned camera that no longer holds the track', () => {
      const tooClose = { ...saved, zoom: fitZoom(bounds, page, covered, 20) + 1 };
      expect(terrainOpeningCamera(tooClose, covered, { bounds, ...page }, true)).toEqual({
        bounds,
        bearing: 20,
        pitch: 60,
        padding: covered,
        padCamera: true,
      });
    });
  });

  describe('sheet settle', () => {
    const peek = visibleMapInset({ ...page, coveredBottom: 60 });

    it('refits an unmoved map to the new inset', () => {
      expect(settleCameraAction({ previous: covered, next: peek, athleteMoved: false })).toEqual({
        kind: 'refit',
        padding: peek,
      });
    });

    it('keeps what a moved map showed by naming the frame it showed, both ways', () => {
      expect(settleCameraAction({ previous: covered, next: peek, athleteMoved: true })).toEqual({
        kind: 'ease',
        padding: peek,
        from: covered,
      });
      expect(settleCameraAction({ previous: peek, next: covered, athleteMoved: true })).toEqual({
        kind: 'ease',
        padding: covered,
        from: peek,
      });
    });

    it('does nothing when the inset is unchanged, as above Half', () => {
      expect(
        settleCameraAction({ previous: covered, next: { ...covered }, athleteMoved: false })
      ).toEqual({ kind: 'none' });
      expect(
        settleCameraAction({ previous: covered, next: { ...covered }, athleteMoved: true })
      ).toEqual({ kind: 'none' });
    });
  });
});

describe('automatic fit between the controls', () => {
  const size = { width: 400, height: 800 };
  const options = fitInsetOptions({
    ...size,
    statusBarTop: 40,
    controlsBottom: 300,
    sideLeft: 56,
    sideRight: 56,
    coveredBottom: 300,
  });
  const [belowControls, betweenControls] = options;
  const tall = { sw: [6.9, 46.2] as [number, number], ne: [6.91, 46.25] as [number, number] };
  const wide = { sw: [6.9, 46.2] as [number, number], ne: [7.0, 46.205] as [number, number] };

  it('offers a rectangle below the controls at full width and one between them up to the status bar', () => {
    expect(belowControls.top).toBeGreaterThanOrEqual(300);
    expect(belowControls.left).toBeLessThan(betweenControls.left);
    expect(betweenControls.top).toBeLessThan(belowControls.top);
    expect(betweenControls.left).toBeGreaterThanOrEqual(56);
    expect(betweenControls.right).toBeGreaterThanOrEqual(56);
  });

  it('takes the rectangle between the controls for a tall route', () => {
    expect(chooseFitInset(options, tall, size)).toBe(betweenControls);
  });

  it('takes the rectangle below the controls for a wide route', () => {
    expect(chooseFitInset(options, wide, size)).toBe(belowControls);
  });

  it('takes the first rectangle on a tie, and the same one every call', () => {
    expect(chooseFitInset([belowControls, { ...belowControls }], tall, size)).toBe(belowControls);
    expect(chooseFitInset(options, tall, size)).toBe(chooseFitInset(options, tall, size));
  });

  it('keeps a fitted route clear of every control', () => {
    for (const b of [tall, wide]) {
      const inset = chooseFitInset(options, b, size);
      expect(inset.top).toBeGreaterThanOrEqual(40);
      if (inset === betweenControls) {
        expect(inset.left).toBeGreaterThanOrEqual(56);
        expect(inset.right).toBeGreaterThanOrEqual(56);
      } else {
        expect(inset.top).toBeGreaterThanOrEqual(300);
      }
    }
  });

  it('stops an automatic fit at zoom 16 so a 100 m route keeps its streets', () => {
    const short = {
      sw: [6.9, 46.2] as [number, number],
      ne: [6.9013, 46.2009] as [number, number],
    };
    expect(AUTOMATIC_FIT_MAX_ZOOM).toBe(16);
    expect(fitZoom(short, size, belowControls)).toBeGreaterThan(16);
    expect(paddedFit(short, belowControls, AUTOMATIC_FIT_MAX_ZOOM).maxZoom).toBe(16);
  });
});

describe('detail map cameras', () => {
  const inset = visibleMapInset({ ...page, coveredTop: 60, coveredBottom: 300 });

  it('pads the section map camera to the visible part, as the activity map does', () => {
    expect(sectionCameraSpec(bounds, inset)).toEqual(paddedFit(bounds, inset));
    expect(paddedFit(bounds, inset)).toEqual({ bounds, padding: inset, padCamera: true });
  });

  it('pads the route map camera to the visible part, as the activity map does', () => {
    expect(routeCameraSpec(bounds, inset)).toEqual(paddedFit(bounds, inset));
  });

  it('keeps a plain margin and no padded camera when no inset is given', () => {
    expect(sectionCameraSpec(bounds).padCamera).toBeUndefined();
    expect(routeCameraSpec(bounds, undefined)).toEqual({ bounds, padding: ROUTE_MAP_FIT_PADDING });
  });
});

describe('selection frame', () => {
  const track: [number, number][] = [
    [6.9, 46.2],
    [6.92, 46.21],
    [6.94, 46.22],
    [6.96, 46.23],
    [6.98, 46.24],
    [7.0, 46.25],
  ];

  it('is the bounds of the points in a section range, ends included', () => {
    expect(
      selectionFrame({ kind: 'section', id: 'g_harbour', range: { start: 1, end: 3 } }, track)
    ).toEqual({ sw: [6.92, 46.21], ne: [6.96, 46.23] });
  });

  it('is the bounds of the points in an effort lap range', () => {
    expect(
      selectionFrame({ kind: 'effort', id: 'a1', range: { start: 2, end: 4 } }, track)
    ).toEqual({ sw: [6.94, 46.22], ne: [6.98, 46.24] });
  });

  it('is the whole geometry for a selection with no range', () => {
    expect(selectionFrame({ kind: 'route', id: 'g_ridge' }, track)).toEqual(bounds);
  });

  it('clamps a range that runs past either end and swaps one given backwards', () => {
    expect(
      selectionFrame({ kind: 'effort', id: 'a', range: { start: -4, end: 99 } }, track)
    ).toEqual(bounds);
    expect(selectionFrame({ kind: 'effort', id: 'a', range: { start: 3, end: 1 } }, track)).toEqual(
      { sw: [6.92, 46.21], ne: [6.96, 46.23] }
    );
  });

  vaultIt(
    'is a single point for a one-point range, and null when there is nothing to frame',
    () => {
      expect(
        selectionFrame({ kind: 'interval', id: 'a', range: { start: 2, end: 2 } }, track)
      ).toEqual({ sw: [6.94, 46.22], ne: [6.94, 46.22] });
      expect(selectionFrame({ kind: 'route', id: 'a' }, [])).toBeNull();
      expect(
        selectionFrame({ kind: 'effort', id: 'a', range: { start: 8, end: 9 } }, track)
      ).toBeNull();
    }
  );

  describe('fit', () => {
    const window = { width: 400, height: 800, topInset: 40, bottomInset: 20 };

    const uncovered = { top: 0, left: 0, right: 0 };

    it('uses the Peek inset whichever stop the sheet is at as the pick is made', () => {
      const atPeek = focusFitInset('android', 35, window, uncovered);
      const half = visibleMapInset({
        ...window,
        coveredBottom: mapSheetCoveredHeight('android', 35, window, MAP_SHEET_HALF_STOP),
      });
      const peek = visibleMapInset({
        ...window,
        coveredBottom: mapSheetCoveredHeight('android', 35, window, MAP_SHEET_PEEK_STOP),
      });
      expect(atPeek).toEqual(peek);
      expect(peek.bottom).toBeLessThan(half.bottom);
    });

    it('keeps the key above and the control column beside the subject', () => {
      const cover = { top: 120, left: 30, right: 56 };
      expect(focusFitInset('android', 35, window, cover)).toEqual(
        visibleMapInset({
          ...window,
          coveredTop: 120,
          coveredLeft: 30,
          coveredRight: 56,
          coveredBottom: mapSheetCoveredHeight('android', 35, window, MAP_SHEET_PEEK_STOP),
        })
      );
    });

    it('is a padded fit of the frame to that inset', () => {
      const inset = focusFitInset('android', 35, window, uncovered);
      expect(
        selectionCameraSpec({ kind: 'section', id: 'a', range: { start: 1, end: 3 } }, track, inset)
      ).toEqual({
        ...paddedFit({ sw: [6.92, 46.21], ne: [6.96, 46.23] }, inset),
        fitPoints: track.slice(1, 4),
      });
      expect(selectionCameraSpec({ kind: 'route', id: 'a' }, [], inset)).toBeNull();
    });

    vaultIt('sends at most 200 finite points, ends kept, and none for a two-point range', () => {
      const inset = focusFitInset('android', 35, window, uncovered);
      const long: [number, number][] = Array.from({ length: 1001 }, (_, i) => [i, i]);
      long[500] = [NaN, NaN];
      const spec = selectionCameraSpec({ kind: 'route', id: 'a' }, long, inset);
      expect(spec?.fitPoints).toHaveLength(200);
      expect(spec?.fitPoints?.[0]).toEqual([0, 0]);
      expect(spec?.fitPoints?.[199]).toEqual([1000, 1000]);
      expect(spec?.fitPoints?.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(
        true
      );
      const pair = selectionCameraSpec(
        { kind: 'interval', id: 'a', range: { start: 1, end: 2 } },
        track,
        inset
      );
      expect(pair?.fitPoints).toBeUndefined();
    });
  });
});
