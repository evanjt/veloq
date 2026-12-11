/**
 * Scenario: an activity or section popup is open and the athlete taps bare
 * ground, flat or tilted over terrain.
 *
 * Expected behaviour: the popup closes and any spider clears.
 */

import { renderHook, act } from '@testing-library/react-native';

import { useMapHandlers } from '@/features/maps/components/regional/useMapHandlers';
import { useMapSelection } from '@/features/maps/hooks/useMapSelection';
import type { MapSelection } from '@/features/maps/lib/mapSelection';
import { SECTIONS_LINE_LAYER_ID } from '@/features/maps/components/regional/regionalMapLayerSpecs';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  Accuracy: { Balanced: 3 },
}));

async function mount(initial: MapSelection | null) {
  const chooseSection = jest.fn();
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    const held = useMapSelection(initial);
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
  return { rendered, chooseSection, setSpider };
}

const ACTIVITY: MapSelection = {
  kind: 'activity',
  selected: {
    activity: { id: 'a1' } as never,
    mapData: null,
    isLoading: false,
  },
};

describe('a tap on bare terrain', () => {
  it('closes the section popup too, from the shared empty-space callback', async () => {
    const { rendered, setSpider } = await mount({ kind: 'section', sectionId: 'ridge' });
    await act(() => rendered.result.current.handleEmptyPress());
    expect(rendered.result.current.selection).toBeNull();
    expect(setSpider).toHaveBeenCalledWith(null);
  });

  vaultIt('is what a surface press with no feature runs', async () => {
    const { rendered } = await mount(ACTIVITY);
    await act(async () => {
      rendered.result.current.handleSurfacePress({
        coordinate: [0, 0],
        point: [0, 0],
        feature: undefined,
        features: [],
      } as never);
    });
    expect(rendered.result.current.selection).toBeNull();
  });
});

describe('section taps', () => {
  const hit = (id: string) => ({
    layerId: SECTIONS_LINE_LAYER_ID,
    id: null,
    properties: { id },
    geometry: null,
  });

  it('opens the chooser for two distinct sections', async () => {
    const { rendered, chooseSection } = await mount(ACTIVITY);
    await act(async () => {
      await rendered.result.current.handleSurfacePress({
        feature: hit('ridge'),
        features: [hit('ridge'), hit('canal'), hit('ridge')],
      } as never);
    });
    expect(chooseSection).toHaveBeenCalledWith(['ridge', 'canal']);
    expect(rendered.result.current.selection).toBeNull();
  });

  it('opens the section directly when duplicate hits have one id', async () => {
    const { rendered, chooseSection } = await mount(ACTIVITY);
    await act(async () => {
      await rendered.result.current.handleSurfacePress({
        feature: hit('ridge'),
        features: [hit('ridge'), hit('ridge')],
      } as never);
    });
    expect(chooseSection).not.toHaveBeenCalled();
    expect(rendered.result.current.selection).toEqual({ kind: 'section', sectionId: 'ridge' });
  });
});
