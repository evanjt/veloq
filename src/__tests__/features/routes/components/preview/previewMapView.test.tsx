import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { PreviewMapView } from '@/features/routes/components/preview/PreviewMapView';
import {
  buildPreviewLayers,
  PREVIEW_INTERACTIVE_LAYERS,
} from '@/features/routes/components/preview/previewMapLayerSpecs';
import { previewAreaBounds } from '@/features/routes/lib/previewMapCamera';
import { mapPalette } from '@/theme';
import type {
  PreviewResult,
  PreviewSection,
} from '../../../../../../modules/veloqrs/src/delegates/preview';
import {
  decodeByFirstByte,
  mockFitBounds,
  mockGetGlobalMapStyle,
  mockSetGlobalMapStyle,
  previewMap,
  resetPreviewMap,
  surfaceRenders,
  type SurfaceSources,
} from '@/__tests__/__shared__/previewMapHarness';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/previewMapHarness').veloqrsOverrides()
  )
);
jest.mock('@/features/maps', () => require('@/__tests__/__shared__/previewMapHarness').mapsMock());
jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/previewMapHarness').mapPreferencesMock()
);
jest.mock('@/shared/app', () => require('@/__tests__/__shared__/previewMapHarness').appMock());
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

// The app mounts every map under the map preferences provider at its root.
const renderInProvider = (ui: React.ReactElement) =>
  render(ui, { wrapper: MapPreferencesProvider });

const AREA = { binKey: '9:27', lat: 47.5, lng: 8.7 };

function section(id: string, over: Partial<PreviewSection> = {}): PreviewSection {
  return {
    id,
    liveId: id,
    status: 'unchanged',
    name: `Section ${id}`,
    polyline: new ArrayBuffer(0),
    visits: 7,
    distanceM: 4200,
    elevationGainM: 88,
    avgGradePercent: 2.1,
    pinned: false,
    ...over,
  };
}

function latestSources() {
  return surfaceRenders[surfaceRenders.length - 1]!.sources;
}

function featureIds(collection: GeoJSON.FeatureCollection) {
  return collection.features.map((f) => f.properties?.id);
}

const count = (sources: SurfaceSources, id: string) => sources[id]!.data.features.length;

beforeEach(() => {
  resetPreviewMap();
});

/**
 * Scenario: the preview map before and after a run.
 * Expected behaviour: with no result the live catalogue draws as current
 * alone, so nothing reads as proposed until something has been proposed. A
 * finished run supersedes it, and tapping a line resolves against whichever
 * catalogue is on screen.
 */
describe('PreviewMapView', () => {
  const CENTRE = { lat: 47.5, lng: 8.7 };

  beforeEach(() => {
    previewMap.preferences = 'actual';
  });

  it('draws the live catalogue as current alone before a run', async () => {
    await renderInProvider(
      <PreviewMapView
        result={null}
        currentSections={[section('live-a'), section('live-b')]}
        centre={CENTRE}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );

    const sources = latestSources();
    expect(featureIds(sources['current-sections'].data)).toEqual(['live-a', 'live-b']);
    expect(sources['proposed-sections'].data.features).toEqual([]);
    expect(sources['gone-sections'].data.features).toEqual([]);
  });

  vaultIt('draws nothing when the area has no sections yet', async () => {
    await renderInProvider(
      <PreviewMapView
        result={null}
        currentSections={[]}
        centre={CENTRE}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );

    const sources = latestSources();
    expect(sources['current-sections'].data.features).toEqual([]);
    expect(sources['proposed-sections'].data.features).toEqual([]);
  });

  vaultIt('hides the live catalogue when the current chip is off', async () => {
    await renderInProvider(
      <PreviewMapView
        result={null}
        currentSections={[section('live-a')]}
        centre={CENTRE}
        selectedId={null}
        showCurrent={false}
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );

    expect(latestSources()['current-sections'].data.features).toEqual([]);
  });

  it('lets a finished run supersede the live catalogue', async () => {
    const result: PreviewResult = {
      pool: { activities: 4, empty: 0, unreadable: 0 },
      elapsedMs: 9,
      config: {
        proximityThreshold: 50,
        minSectionLength: 500,
        maxSectionLength: 10000,
        minActivities: 3,
        divergenceThreshold: 0.2,
      },
      counts: {
        current: 1,
        proposed: 1,
        unchanged: 0,
        changed: 0,
        new: 1,
        gone: 1,
      },
      sections: [
        section('proposed-a', { liveId: null, status: 'new' }),
        section('live-b', { liveId: null, status: 'gone' }),
      ],
    };

    await renderInProvider(
      <PreviewMapView
        result={result}
        currentSections={[section('live-a'), section('live-b')]}
        centre={CENTRE}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );

    const sources = latestSources();
    expect(featureIds(sources['proposed-sections'].data)).toEqual(['proposed-a']);
    expect(featureIds(sources['gone-sections'].data)).toEqual(['live-b']);
    expect(sources['current-sections'].data.features).toEqual([]);
  });

  it('selects out of the live catalogue before a run', async () => {
    await renderInProvider(
      <PreviewMapView
        result={null}
        currentSections={[section('live-a')]}
        centre={CENTRE}
        selectedId="live-a"
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );

    expect(featureIds(latestSources()['selected-section'].data)).toEqual(['live-a']);
  });

  vaultIt('credits the tile source, which the licence requires on every map surface', async () => {
    const { getByTestId } = await renderInProvider(
      <PreviewMapView
        result={null}
        currentSections={[section('live-a')]}
        centre={CENTRE}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );

    expect(getByTestId('map-attribution-text').props.children).toBe(
      '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap'
    );
  });
});

/**
 * Scenario: the athlete pans and zooms the preview map, then runs a preview
 * against the area already on screen.
 *
 * Expected behaviour: the camera stays where they put it. Comparing two
 * catalogues in one frame is the point of the diff, and the refit was keyed on
 * the geometry, so a run threw the viewport away twice: once when the sections
 * emptied and again when the result landed. Choosing a different area is the
 * one event that still moves the camera.
 */
describe('the preview camera', () => {
  const ZURICH = { lat: 47.5, lng: 8.7 };
  const SYDNEY = { lat: -33.86, lng: 151.2 };

  function resultOf(sections: PreviewSection[]): PreviewResult {
    return {
      pool: { activities: 10, empty: 0, unreadable: 0 },
      elapsedMs: 100,
      config: {
        proximityThreshold: 50,
        minSectionLength: 500,
        maxSectionLength: 20000,
        minActivities: 3,
        divergenceThreshold: 0.2,
      },
      counts: { current: 1, proposed: 1, unchanged: 1, changed: 0, new: 0, gone: 0 },
      sections,
    };
  }

  function view(props: {
    centre: typeof ZURICH;
    currentSections: PreviewSection[];
    result: PreviewResult | null;
  }) {
    return (
      <PreviewMapView
        centre={props.centre}
        currentSections={props.currentSections}
        result={props.result}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        selectedId={null}
        onSelect={jest.fn()}
      />
    );
  }

  it('frames the area once when the screen opens', async () => {
    await render(view({ centre: ZURICH, currentSections: [section('a')], result: null }));
    expect(mockFitBounds).toHaveBeenCalledTimes(1);
  });

  it('holds the viewport when a run finishes on the area already framed', async () => {
    const tree = await render(
      view({ centre: ZURICH, currentSections: [section('a')], result: null })
    );
    mockFitBounds.mockClear();

    // A run empties the geometry, then lands a new catalogue.
    await tree.rerender(view({ centre: ZURICH, currentSections: [], result: null }));
    await tree.rerender(
      view({ centre: ZURICH, currentSections: [], result: resultOf([section('b')]) })
    );

    expect(mockFitBounds).not.toHaveBeenCalled();
  });

  vaultIt('holds the viewport when a run comes back with nothing', async () => {
    const tree = await render(
      view({ centre: ZURICH, currentSections: [section('a')], result: null })
    );
    mockFitBounds.mockClear();

    await tree.rerender(view({ centre: ZURICH, currentSections: [], result: resultOf([]) }));

    expect(mockFitBounds).not.toHaveBeenCalled();
  });

  it('refits when the athlete picks a different area', async () => {
    const tree = await render(
      view({ centre: ZURICH, currentSections: [section('a')], result: null })
    );
    mockFitBounds.mockClear();

    await tree.rerender(view({ centre: SYDNEY, currentSections: [section('c')], result: null }));

    expect(mockFitBounds).toHaveBeenCalledTimes(1);
  });
});

/**
 * Scenario: a finished run holds a changed section whose proposed line differs
 * from the live one.
 * Expected behaviour: the current layer draws the live line and the proposed
 * layer draws the proposed one, so the two never sit on top of each other.
 */
vaultDescribe('PreviewMapView current geometry after a run', () => {
  function lineSection(id: string, line: number, over: Partial<PreviewSection> = {}) {
    return section(id, {
      status: 'changed',
      polyline: new Uint8Array([line]).buffer,
      ...over,
    });
  }

  const RESULT: PreviewResult = {
    pool: { activities: 4, empty: 0, unreadable: 0 },
    elapsedMs: 9,
    config: {
      proximityThreshold: 50,
      minSectionLength: 500,
      maxSectionLength: 10000,
      minActivities: 3,
      divergenceThreshold: 0.2,
    },
    counts: { current: 2, proposed: 2, unchanged: 0, changed: 1, new: 1, gone: 0 },
    sections: [
      lineSection('p-1', 9, { liveId: 'l-1' }),
      lineSection('p-2', 7, { liveId: 'missing', status: 'unchanged' }),
    ],
  };

  async function renderMap() {
    await renderInProvider(
      <PreviewMapView
        result={RESULT}
        currentSections={[lineSection('l-1', 8)]}
        centre={{ lat: 47.5, lng: 8.7 }}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );
    return latestSources();
  }

  beforeEach(() => {
    previewMap.preferences = 'actual';
    previewMap.decodeCoords = decodeByFirstByte;
  });

  it('draws a matched row’s live line in current and its proposed line in proposed', async () => {
    const sources = await renderMap();
    const current = sources['current-sections'].data.features;
    const proposed = sources['proposed-sections'].data.features;
    expect(current).toHaveLength(1);
    expect((current[0].geometry as GeoJSON.LineString).coordinates[0][0]).toBe(8);
    expect(current[0].properties?.id).toBe('p-1');
    expect(proposed.map((f) => (f.geometry as GeoJSON.LineString).coordinates[0][0])).toEqual([
      9, 7,
    ]);
  });

  it('draws no current line for a live id the catalogue does not hold', async () => {
    const sources = await renderMap();
    expect(sources['current-sections'].data.features.map((f) => f.properties?.id)).not.toContain(
      'p-2'
    );
  });
});

/**
 * Scenario: a preview run where removals dominate, 89 removed against 29 kept.
 * Expected behaviour: the removed catalogue is most of what the map draws, so
 * it toggles on its own rather than riding on the Current chip. Hiding the
 * current catalogue leaves the removals drawn, and hiding the removals leaves
 * the current catalogue drawn.
 */
describe('the removed catalogue toggle', () => {
  const RESULT: PreviewResult = {
    pool: { activities: 10, empty: 0, unreadable: 0 },
    elapsedMs: 12,
    config: {
      proximityThreshold: 50,
      minSectionLength: 500,
      maxSectionLength: 10000,
      minActivities: 3,
      divergenceThreshold: 0.2,
    },
    counts: { current: 2, proposed: 1, unchanged: 1, changed: 0, new: 0, gone: 1 },
    sections: [section('kept'), section('dropped', { status: 'gone' })],
  };

  async function renderMap(over: { showCurrent?: boolean; showRemoved?: boolean } = {}) {
    surfaceRenders.length = 0;
    await render(
      <PreviewMapView
        result={RESULT}
        currentSections={[section('kept')]}
        centre={AREA}
        selectedId={null}
        showCurrent={over.showCurrent ?? true}
        showRemoved={over.showRemoved ?? true}
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );
    return latestSources();
  }

  vaultIt('draws a removed line once, through its own layer', async () => {
    const sources = await renderMap();

    expect(count(sources, 'gone-sections')).toBe(1);
    expect(count(sources, 'current-sections')).toBe(1);
    expect(count(sources, 'proposed-sections')).toBe(1);
  });

  it('keeps removals drawn when the current catalogue is hidden', async () => {
    const sources = await renderMap({ showCurrent: false });

    expect(count(sources, 'gone-sections')).toBe(1);
    expect(count(sources, 'current-sections')).toBe(0);
  });

  it('hides removals on their own, leaving the current catalogue drawn', async () => {
    const sources = await renderMap({ showRemoved: false });

    expect(count(sources, 'gone-sections')).toBe(0);
    expect(count(sources, 'current-sections')).toBe(1);
  });
});

/**
 * Scenario: the detection preview map carries the retired layer beside the live catalogue.
 *
 * Expected behaviour: the retired sources and layers stay declared whether or not the layer is
 * drawn, so toggling it swaps data and never mounts a source; a tap on a retired or hidden line
 * selects it through the layer, and a tap on the preview's own line still selects a section.
 */
describe('the retired layer on the preview map', () => {
  const LIVE: PreviewSection = {
    id: 'live',
    liveId: 'live',
    status: 'unchanged',
    name: 'Live',
    polyline: new ArrayBuffer(0),
    visits: 7,
    distanceM: 4200,
    elevationGainM: 88,
    avgGradePercent: 2.1,
    pinned: false,
  };

  const feature = (id: string): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { id, role: 'idle', layer: 'retired', pairIds: '' },
    geometry: {
      type: 'LineString',
      coordinates: [
        [8.7, 47.5],
        [8.71, 47.51],
      ],
    },
  });

  const collection = (...ids: string[]): GeoJSON.FeatureCollection => ({
    type: 'FeatureCollection',
    features: ids.map(feature),
  });

  const LINES = {
    retired: collection('old'),
    current: collection('hidden'),
    selection: collection('old'),
    rows: [{ id: 'old', hasLine: true }],
  };

  async function renderMap(retiredLayer: Parameters<typeof PreviewMapView>[0]['retiredLayer']) {
    surfaceRenders.length = 0;
    const onSelect = jest.fn();
    await render(
      <PreviewMapView
        result={null}
        currentSections={[LIVE]}
        centre={AREA}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={onSelect}
        retiredLayer={retiredLayer}
      />
    );
    return { last: surfaceRenders[surfaceRenders.length - 1]!, onSelect };
  }

  beforeEach(() => {
    previewMap.decodeCoords = null;
  });

  it('keeps every retired source declared and empty with no layer', async () => {
    const { last } = await renderMap(null);

    expect(count(last.sources, 'retired-sections')).toBe(0);
    expect(count(last.sources, 'retired-current-sections')).toBe(0);
    expect(count(last.sources, 'retired-selection')).toBe(0);
  });

  it('keeps them declared and empty while the layer is toggled off', async () => {
    const { last } = await renderMap({
      lines: LINES,
      show: false,
      onToggle: jest.fn(),
      onSelect: jest.fn(),
    });

    expect(count(last.sources, 'retired-sections')).toBe(0);
    expect(count(last.sources, 'retired-selection')).toBe(0);
  });

  vaultIt(
    'draws the retired lines, the hidden current ones and the selection when shown',
    async () => {
      const { last } = await renderMap({
        lines: LINES,
        show: true,
        onToggle: jest.fn(),
        onSelect: jest.fn(),
      });

      expect(count(last.sources, 'retired-sections')).toBe(1);
      expect(count(last.sources, 'retired-current-sections')).toBe(1);
      expect(count(last.sources, 'retired-selection')).toBe(1);
    }
  );

  it('selects a tapped retired line through the layer and not as a preview section', async () => {
    const onSelectRetired = jest.fn();
    const { last, onSelect } = await renderMap({
      lines: LINES,
      show: true,
      onToggle: jest.fn(),
      onSelect: onSelectRetired,
    });

    last.onPress({ feature: { properties: { id: 'old', layer: 'retired' } } });

    expect(onSelectRetired).toHaveBeenCalledWith('old');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('still selects the preview’s own line as a section', async () => {
    const { last, onSelect } = await renderMap({
      lines: LINES,
      show: true,
      onToggle: jest.fn(),
      onSelect: jest.fn(),
    });

    last.onPress({ feature: { properties: { id: 'live', status: 'unchanged' } } });

    expect(onSelect).toHaveBeenCalledWith(LIVE);
  });

  it('toggles from its legend chip', async () => {
    const onToggle = jest.fn();
    surfaceRenders.length = 0;
    const tree = await render(
      <PreviewMapView
        result={null}
        currentSections={[LIVE]}
        centre={AREA}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
        retiredLayer={{ lines: LINES, show: true, onToggle, onSelect: jest.fn() }}
        retiredOnly
      />
    );

    await fireEvent.press(tree.getByTestId('preview-layer-retired'));

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(tree.getByTestId('preview-layer-retired').props.accessibilityState).toMatchObject({
      checked: true,
    });
  });

  it('declares a layer for every retired source and takes taps on the lines a person sees', () => {
    const layers = buildPreviewLayers(mapPalette('light'));
    const sourcesDrawn = new Set(layers.map((l) => l.source));

    for (const source of ['retired-sections', 'retired-current-sections', 'retired-selection']) {
      expect(sourcesDrawn.has(source)).toBe(true);
    }
    expect(PREVIEW_INTERACTIVE_LAYERS).toEqual(
      expect.arrayContaining(['retired-line', 'retired-hidden-line'])
    );
    // The highlight must not take a tap meant for the line under it.
    expect(PREVIEW_INTERACTIVE_LAYERS).not.toContain('retired-selection-line');
    expect(PREVIEW_INTERACTIVE_LAYERS).not.toContain('retired-selection-casing');
  });
});

function renderBasemap() {
  return render(
    <PreviewMapView
      result={null}
      currentSections={[]}
      centre={AREA}
      selectedId={null}
      showCurrent
      showRemoved
      onToggleCurrent={jest.fn()}
      onToggleRemoved={jest.fn()}
      onSelect={jest.fn()}
    />
  );
}

function capturedStyle(index: number) {
  return surfaceRenders[index]!.mapStyle;
}

/**
 * Scenario: the detection preview map under an athlete whose global basemap is
 * satellite.
 * Expected behaviour: this screen is a diff tool, so the basemap's only job is
 * to give the lines somewhere to sit. It takes the street style whatever the
 * global preference is, following the theme rather than the preference.
 */
vaultDescribe('the detection preview basemap', () => {
  beforeEach(() => {
    previewMap.globalMapStyle = 'satellite';
  });

  it('takes the street style even when the athlete rides on satellite', async () => {
    await renderBasemap();

    expect(capturedStyle(0)).toBe('light');
  });

  it('follows the theme rather than the global preference', async () => {
    previewMap.isDark = true;
    await renderBasemap();

    expect(capturedStyle(0)).toBe('dark');
  });

  it('does not read the global preference at all', async () => {
    await renderBasemap();

    expect(mockGetGlobalMapStyle).not.toHaveBeenCalled();
  });

  it('credits the street basemap, not the satellite imagery underneath nothing', async () => {
    const tree = await renderBasemap();

    expect(tree.getByTestId('map-attribution-text').props.children).toBe(
      '© OpenFreeMap · © OpenMapTiles · © OpenStreetMap'
    );
  });
});

/**
 * The ground a proposed section runs over is a question the street style
 * cannot answer, so the athlete can switch. The choice is this screen's, not
 * the app's: nothing here writes the global preference.
 */
vaultDescribe('the preview basemap cycler', () => {
  beforeEach(() => {
    previewMap.globalMapStyle = 'satellite';
  });

  function latestStyle() {
    return capturedStyle(surfaceRenders.length - 1);
  }

  it('moves off the street style on a tap', async () => {
    const tree = await renderBasemap();

    await fireEvent.press(tree.getByTestId('preview-map-style'));

    expect(latestStyle()).toBe('dark');
  });

  it('reaches satellite on the first tap under a dark theme', async () => {
    previewMap.isDark = true;
    const tree = await renderBasemap();

    await fireEvent.press(tree.getByTestId('preview-map-style'));

    expect(latestStyle()).toBe('satellite');
  });

  it('leaves the global preference alone', async () => {
    const tree = await renderBasemap();

    await fireEvent.press(tree.getByTestId('preview-map-style'));
    await fireEvent.press(tree.getByTestId('preview-map-style'));

    expect(mockSetGlobalMapStyle).not.toHaveBeenCalled();
    expect(mockGetGlobalMapStyle).not.toHaveBeenCalled();
  });

  it('opens on street again on the next visit', async () => {
    previewMap.isDark = true;
    const first = await renderBasemap();
    await fireEvent.press(first.getByTestId('preview-map-style'));
    await first.unmount();

    surfaceRenders.length = 0;
    await renderBasemap();

    expect(capturedStyle(0)).toBe('dark');
  });

  // The imagery source is whichever one covers the viewport, so the assertion
  // is that the credit followed the switch, not which provider it names.
  it('credits the imagery the athlete switched to', async () => {
    previewMap.isDark = true;
    const tree = await renderBasemap();

    await fireEvent.press(tree.getByTestId('preview-map-style'));

    const credit = tree.getByTestId('map-attribution-text').props.children;
    expect(credit).not.toContain('OpenFreeMap');
    expect(credit.length).toBeGreaterThan(0);
  });
});

function lineColour(layerId: string): string {
  const paint = buildPreviewLayers(mapPalette('light'), false, true).find(
    (l) => l.id === layerId
  )?.paint;
  const colour = paint?.['line-color'];
  return Array.isArray(colour) ? (colour[colour.length - 1] as string) : (colour as string);
}

function renderLegend(
  over: {
    showCurrent?: boolean;
    showRemoved?: boolean;
    result?: PreviewResult | null;
    retiredOnly?: boolean;
  } = {}
) {
  return render(
    <PreviewMapView
      result={over.result ?? null}
      currentSections={[]}
      centre={AREA}
      selectedId={null}
      showCurrent={over.showCurrent ?? true}
      showRemoved={over.showRemoved ?? true}
      onToggleCurrent={jest.fn()}
      onToggleRemoved={jest.fn()}
      onSelect={jest.fn()}
      retiredOnly={over.retiredOnly ?? false}
    />
  );
}

function flatStyle(node: { props: Record<string, unknown> }): Record<string, unknown> {
  const style = node.props.style;
  const parts = Array.isArray(style) ? style.flat(Infinity) : [style];
  return Object.assign({}, ...parts.filter(Boolean));
}

const LEGEND_RESULT = {
  config: {},
  counts: { current: 8, proposed: 9, unchanged: 5, changed: 2, new: 1, gone: 0 },
  sections: [],
  pool: {},
  elapsedMs: 1,
} as unknown as PreviewResult;

/**
 * Scenario: the key along the top of the detection preview map.
 * Expected behaviour: it is the map's only key. Before a run it names the current
 * catalogue and the area box. After one it names the diff strip's categories that
 * have sections, each carrying the colour of its lines taken from the layer spec.
 */
vaultDescribe('preview map legend chips', () => {
  beforeEach(() => {
    previewMap.surface = 'actual';
  });

  it('is the current catalogue and the area box alone before a run', async () => {
    const tree = await renderLegend();

    expect(tree.getByTestId('preview-layer-current')).toBeTruthy();
    expect(tree.getByTestId('preview-layer-area')).toBeTruthy();
    for (const id of ['unchanged', 'changed', 'new', 'gone']) {
      expect(tree.queryByTestId(`preview-layer-${id}`)).toBeNull();
    }
  });

  it('lists a diff category only while the run holds sections of it', async () => {
    const tree = await renderLegend({ result: LEGEND_RESULT });

    for (const id of ['unchanged', 'changed', 'new']) {
      expect(tree.getByTestId(`preview-layer-${id}`)).toBeTruthy();
    }
    expect(tree.queryByTestId('preview-layer-gone')).toBeNull();
  });

  it('gives each category the colour of the line it keys', async () => {
    const tree = await renderLegend({ result: LEGEND_RESULT });

    expect(flatStyle(tree.getByTestId('preview-layer-changed-key')).backgroundColor).toBe(
      lineColour('proposed-line')
    );
    expect(flatStyle(tree.getByTestId('preview-layer-new-key')).borderColor).toBe(
      mapPalette('light').layer.added
    );
    expect(flatStyle(tree.getByTestId('preview-layer-unchanged-key')).borderColor).not.toBe(
      flatStyle(tree.getByTestId('preview-layer-changed-key')).borderColor
    );
  });

  it('shows an off current chip as off rather than as a slightly different grey', async () => {
    const on = flatStyle((await renderLegend()).getByTestId('preview-layer-current-key'));
    const off = flatStyle(
      (await renderLegend({ showCurrent: false })).getByTestId('preview-layer-current-key')
    );

    expect(off.backgroundColor).not.toBe(on.backgroundColor);
    expect(off.backgroundColor).toBe('transparent');
  });

  it('reports the current chip as a switch and a category as a plain key entry', async () => {
    const tree = await renderLegend({ result: LEGEND_RESULT });

    expect(tree.getByTestId('preview-layer-current').props.accessibilityRole).toBe('switch');
    expect(tree.getByTestId('preview-layer-changed').props.accessibilityRole).not.toBe('switch');
  });

  it('keeps the key in one row that scrolls, so it never wraps over the lines', async () => {
    const tree = await renderLegend({ result: LEGEND_RESULT });

    const key = tree.getByTestId('preview-key');
    expect(key.props.horizontal).toBe(true);
  });
});

vaultDescribe('preview map legend chips on the retired layer alone', () => {
  beforeEach(() => {
    previewMap.surface = 'actual';
  });

  it('leaves out the settings preview statuses, Removed and Proposed', async () => {
    const tree = await renderLegend({ retiredOnly: true });

    expect(tree.queryByTestId('preview-layer-removed')).toBeNull();
    expect(tree.queryByTestId('preview-layer-proposed')).toBeNull();
    expect(tree.getByTestId('preview-layer-current')).toBeTruthy();
  });

  it('keys its chips on the map key card', async () => {
    const tree = await renderLegend();

    const key = tree.getByTestId('preview-map-key');
    expect(within(key).getByTestId('preview-key')).toBeTruthy();
    expect(within(key).getByTestId('preview-layer-current')).toBeTruthy();
  });
});

/**
 * Scenario: an area is selected on the detection preview map.
 * Expected behaviour: a dashed white box shows which ground the area covers,
 * drawn from the same bounds the camera clamps to and the label is derived
 * from, so the three never disagree about what "this area" means. The source
 * stays mounted with an empty collection when there is no area, per the
 * standing rule about conditional sources on the native path.
 */
describe('the preview area envelope', () => {
  const CENTRE = { binKey: '1055:193', lat: 47.5, lng: 8.7 };

  async function renderMap(centre: typeof CENTRE | null) {
    surfaceRenders.length = 0;
    await render(
      <PreviewMapView
        result={null}
        currentSections={[]}
        centre={centre}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    );
    return latestSources();
  }

  it('draws the selected area as a closed ring', async () => {
    const source = await renderMap(CENTRE);
    const features = source['preview-area'].data.features;

    expect(features).toHaveLength(1);
    const ring = (features[0].geometry as GeoJSON.Polygon).coordinates[0];
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
  });

  it('draws the box the camera clamps to, not one around the reported point', async () => {
    const source = await renderMap(CENTRE);
    const area = previewAreaBounds(CENTRE);
    if (!area) throw new Error('the selected area has no bounds');
    const ring = (source['preview-area'].data.features[0].geometry as GeoJSON.Polygon)
      .coordinates[0];

    const lngs = ring.map((p) => p[0]);
    const lats = ring.map((p) => p[1]);
    expect(Math.min(...lngs)).toBeCloseTo(area.sw[0], 10);
    expect(Math.min(...lats)).toBeCloseTo(area.sw[1], 10);
    expect(Math.max(...lngs)).toBeCloseTo(area.ne[0], 10);
    expect(Math.max(...lats)).toBeCloseTo(area.ne[1], 10);
    // The reported point is the mean of the bin's members and sits off centre.
    expect(area.sw[1]).not.toBeCloseTo(CENTRE.lat, 3);
  });

  it('keeps the source mounted and empty when no area is selected', async () => {
    const source = await renderMap(null);

    expect(source['preview-area']).toBeDefined();
    expect(source['preview-area'].data.features).toEqual([]);
  });

  vaultIt('draws it as a dashed white line under the section layers', () => {
    const layers = buildPreviewLayers(mapPalette('light'));
    const envelope = layers.find((l) => l.id === 'preview-area-line');

    expect(envelope?.source).toBe('preview-area');
    expect(envelope?.paint?.['line-color']).toBe(mapPalette('light').casing);
    expect(envelope?.paint?.['line-dasharray']).toBeDefined();
    expect(layers.findIndex((l) => l.id === 'preview-area-line')).toBeLessThan(
      layers.findIndex((l) => l.id === 'current-casing')
    );
  });

  it('is not tappable, so it never swallows a tap meant for a section', () => {
    const {
      PREVIEW_INTERACTIVE_LAYERS: interactiveLayers,
    } = require('@/features/routes/components/preview/previewMapLayerSpecs');

    expect(interactiveLayers).not.toContain('preview-area-line');
  });
});
