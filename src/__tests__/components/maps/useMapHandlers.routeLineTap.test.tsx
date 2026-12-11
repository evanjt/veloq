/**
 * Scenario: the routes layer is on and the athlete taps a route line, with an
 * activity popup open.
 *
 * Expected behaviour: the route is selected and its popup opens in place of
 * the activity's, rather than the tap reading as bare terrain. A section drawn
 * over the route keeps the tap, and a tap on bare terrain closes the route.
 */

import { renderHook, act } from '@testing-library/react-native';

import { useMapHandlers } from '@/features/maps/components/regional/useMapHandlers';
import { useMapSelection } from '@/features/maps/hooks/useMapSelection';
import type { MapSelection } from '@/features/maps/lib/mapSelection';
import {
  ROUTES_LINE_LAYER_ID,
  SECTIONS_LINE_LAYER_ID,
} from '@/features/maps/components/regional/regionalMapLayerSpecs';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  Accuracy: { Balanced: 3 },
}));

const ACTIVITY: MapSelection = {
  kind: 'activity',
  selected: { activity: { id: 'a1' } as never, mapData: null, isLoading: false },
};

async function mount() {
  const chooseSection = jest.fn();
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    const held = useMapSelection(ACTIVITY);
    const handlers = useMapHandlers({
      activities: [],
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection,
      setSpider,
      currentZoomRef: { current: 14 },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: null },
      currentZoomLevel: { current: 14 },
      bearingAnim: { setValue: jest.fn() },
    } as never);
    return { ...handlers, selection: held.selection };
  });
  return { rendered, chooseSection };
}

const hit = (layerId: string, id: string) => ({
  layerId,
  id: null,
  properties: { id },
  geometry: null,
});

async function press(
  rendered: Awaited<ReturnType<typeof mount>>['rendered'],
  feature: ReturnType<typeof hit> | undefined
) {
  await act(async () => {
    await rendered.result.current.handleSurfacePress({
      coordinate: [6.6, 46.5],
      point: [0, 0],
      feature,
      features: feature ? [feature] : [],
    } as never);
  });
}

describe('a tap on a route line', () => {
  it('selects that route and closes the activity popup', async () => {
    const { rendered } = await mount();
    await press(rendered, hit(ROUTES_LINE_LAYER_ID, 'loop-7'));
    expect(rendered.result.current.selection).toEqual({ kind: 'route', routeId: 'loop-7' });
  });

  it('does nothing to the selection when the line carries no id', async () => {
    const { rendered } = await mount();
    await press(rendered, { ...hit(ROUTES_LINE_LAYER_ID, ''), properties: {} as never });
    expect(rendered.result.current.selection).toBe(ACTIVITY);
  });
});

describe('a tap that wins over the route', () => {
  it('opens the section drawn over the route and closes the route', async () => {
    const { rendered } = await mount();
    await press(rendered, hit(ROUTES_LINE_LAYER_ID, 'loop-7'));
    await press(rendered, hit(SECTIONS_LINE_LAYER_ID, 'ridge'));
    expect(rendered.result.current.selection).toEqual({ kind: 'section', sectionId: 'ridge' });
  });

  it('closes the route on bare terrain', async () => {
    const { rendered } = await mount();
    await press(rendered, hit(ROUTES_LINE_LAYER_ID, 'loop-7'));
    await press(rendered, undefined);
    expect(rendered.result.current.selection).toBeNull();
  });
});
