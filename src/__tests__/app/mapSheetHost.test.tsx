import 'expo-linking';
import React, { useEffect } from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { renderRouter, act as actMapSheetWindowBeneathBanner } from 'expo-router/testing-library';
import { router, Stack, useLocalSearchParams, Slot } from 'expo-router';
import {
  createMapSheetHostLayout,
  MapSheetHostMap,
  MapSheetHostSheet,
  useMapHeldFocus,
  useMapSheetHost,
  MapSheetHostContext,
  type MapSheetHostValue,
} from '@/shared/app/MapSheetHost';
import {
  pushHostCard,
  useMapSheetHosts,
  closeHost,
  openHost,
  popHostCard,
} from '@/shared/app/mapSheetHost';
import { useMapSheetCreditStore } from '@/shared/app/mapSheetCredit';
import {
  MAP_SHEET_FULL_STOP,
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  useMapSheetStop,
  useMapSheetStops,
} from '@/shared/app/mapSheetStop';
import { stubHardwareBack, type HardwareBack } from '../__shared__/hardwareBack';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { mapSheetScreenOptions } from '@/shared/app/screenHeaders';
import {
  BeneathTopSlot,
  TopSafeAreaProvider,
  useSheetWindow,
} from '@/shared/app/TopSafeAreaContext';
import { PaperProvider } from 'react-native-paper';
import { SelectButton } from '@/shared/ui/SelectButton';
import { sheetScreenLayout } from '@/shared/ui/SheetFrame';
import type { ReactTestInstance } from 'react-test-renderer';
import { MapSheetCards, type MapSheetCardRegistry } from '@/shared/app/MapSheetCards';
import { SheetCardScroll } from '@/features/routes/screens/SheetCardScroll';
import { sheetScrollHandsOff } from '../__shared__/sheetScrollPlacement';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { testRoute } from '../__shared__/testRoute';

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('expo-router/react-navigation', () =>
  require('../__shared__/moduleVariants').variants('expo-router/react-navigation', [
    () => jest.requireActual('expo-router/react-navigation'),
  ])
);

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('../__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => {
          const size = require('react').useSyncExternalStore(
            (listener: () => void) => {
              mockWindow.listeners.add(listener);
              return () => mockWindow.listeners.delete(listener);
            },
            () => mockWindow.size
          );
          return { ...size, scale: 3, fontScale: 1 };
        },
      }),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 375, height: 667, scale: 2, fontScale: 1 }),
      }),
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
    ]
  )
);

jest.mock('expo-linking', () =>
  require('../__shared__/moduleVariants').variants('expo-linking', [
    () => {
      const actual = jest.requireActual('expo-linking');
      return {
        ...actual,
        addEventListener: (type: string, listener: UrlListener) => {
          if (type === 'url') mockUrlListeners.push(listener);
          return {
            remove: () => {
              const at = mockUrlListeners.indexOf(listener);
              if (at >= 0) mockUrlListeners.splice(at, 1);
            },
          };
        },
      };
    },
    () => jest.requireActual('expo-linking'),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncHealth', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/useSyncHealth',
    [
      () => jest.requireActual('@/shared/native/useSyncHealth'),
      () => ({
        useSyncHealth: () => ({
          failed: [],
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        }),
      }),
    ],
    1
  )
);

const PHONE = { width: 390, height: 844 };

const TABLET = { width: 1024, height: 1366 };

const PHONE_ON_ITS_SIDE = { width: 956, height: 440 };

const FOLDED = { width: 466, height: 678 };

const UNFOLDED_UPRIGHT = { width: 669, height: 951 };

const UNFOLDED_ON_ITS_SIDE = { width: 951, height: 669 };

const mockWindow = {
  size: PHONE,
  listeners: new Set<() => void>(),
  resize(size: { width: number; height: number }) {
    this.size = size;
    this.listeners.forEach((listener) => listener());
  },
};

type UrlListener = (event: { url: string }) => void;

const mockUrlListeners: UrlListener[] = [];

const mounted = new Set<string>();

const mountCount: Record<string, number> = {};

function useMountedAs(name: string) {
  useEffect(() => {
    mounted.add(name);
    mountCount[name] = (mountCount[name] ?? 0) + 1;
    return () => {
      mounted.delete(name);
    };
  }, [name]);
}

function OrchardMap() {
  useMountedAs('map');
  const held = useMapHeldFocus();
  const { leaveTool } = useMapSheetStop(useMapSheetHost()?.key ?? '');
  return (
    <MapSheetHostMap panel={<OrchardCard />}>
      <Text testID="orchard-map">{held ? 'held' : 'released'}</Text>
      <Pressable testID="orchard-tool-save" onPress={leaveTool} />
    </MapSheetHostMap>
  );
}

function OrchardCard() {
  const host = useMapSheetHost();
  const { picker } = useLocalSearchParams<{ picker?: string }>();
  const { enterTool, onDetentChanged } = useMapSheetStop(host?.key ?? '');
  return (
    <>
      <Text testID="orchard-card">{`${host?.id}:${picker ?? ''}`}</Text>
      <Pressable testID="orchard-tool" onPress={enterTool} />
      <Pressable
        testID="orchard-drag-to-peek"
        onPress={() => onDetentChanged({ index: MAP_SHEET_PEEK_STOP, isStable: true })}
      />
      <Pressable
        testID="orchard-settle-at-full"
        onPress={() => onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true })}
      />
    </>
  );
}

function OrchardSheet() {
  useMountedAs('sheet');
  return (
    <MapSheetHostSheet>
      <OrchardCard />
    </MapSheetHostSheet>
  );
}

let app: Awaited<ReturnType<typeof renderRouter>>;

const originalOS = Platform.OS;

async function openOrchard() {
  app = await renderRouter(
    {
      _layout: () => <Stack />,
      index: () => <Text>feed</Text>,
      'orchard/[id]/_layout': createMapSheetHostLayout('route'),
      'orchard/[id]/index': OrchardMap,
      'orchard/[id]/sheet': OrchardSheet,
      barn: () => <Text>barn</Text>,
    },
    { initialUrl: '/' }
  );
  await act(() => router.push(testRoute('/orchard/pear?picker=quince')));
}

type RouteNode = { name: string; params?: object; state?: { routes: RouteNode[] } };

function nestedStack(): RouteNode[] {
  const find = (routes: RouteNode[]): RouteNode | undefined =>
    routes.reduce<RouteNode | undefined>(
      (found, route) =>
        found ?? (route.name === 'orchard/[id]' ? route : find(route.state?.routes ?? [])),
      undefined
    );
  const host = find((app.getRouterState()?.routes ?? []) as RouteNode[]);
  return host?.state?.routes ?? [];
}

function nestedRoutes(): string[] {
  return nestedStack().map((route) => route.name);
}

function presentedStop(): unknown {
  return (nestedStack().at(-1)?.params as { stop?: unknown } | undefined)?.stop;
}

const SMALL_PHONE = { width: 375, height: 667 };

const DEVICE = { top: 20, bottom: 0, left: 0, right: 0 };

const OS_VERSION = '26.2';

const DEVICE_WINDOW = { ...SMALL_PHONE, topInset: DEVICE.top, bottomInset: DEVICE.bottom };

const originalVersion = Platform.Version;

function setVersion(version: string | number) {
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => version });
}

let bannerShown = false;

function Root() {
  return (
    <SafeAreaInsetsContext.Provider value={DEVICE}>
      <TopSafeAreaProvider startupErrorShown={bannerShown}>
        <BeneathTopSlot>
          <Stack screenOptions={{ headerShown: false }} />
        </BeneathTopSlot>
      </TopSafeAreaProvider>
    </SafeAreaInsetsContext.Provider>
  );
}

function SheetWindowReport() {
  return <Text testID="sheet-window">{JSON.stringify(useSheetWindow())}</Text>;
}

function OrchardMapMapSheetWindowBeneathBanner() {
  return (
    <MapSheetHostMap panel={null}>
      <SheetWindowReport />
    </MapSheetHostMap>
  );
}

function OrchardSheetMapSheetWindowBeneathBanner() {
  return (
    <MapSheetHostSheet>
      <Text>orchard</Text>
    </MapSheetHostSheet>
  );
}

async function openOrchardMapSheetWindowBeneathBanner() {
  app = await renderRouter(
    {
      _layout: Root,
      index: () => <Text>feed</Text>,
      'orchard/[id]/_layout': createMapSheetHostLayout('section'),
      'orchard/[id]/index': OrchardMapMapSheetWindowBeneathBanner,
      'orchard/[id]/sheet': OrchardSheetMapSheetWindowBeneathBanner,
    },
    { initialUrl: '/' }
  );
  await actMapSheetWindowBeneathBanner(() => router.push(testRoute('/orchard/pear')));
}

/** The native screen the host presents its sheet in. */
function presentedSheet(): ReactTestInstance {
  const sheets = app.UNSAFE_root.findAll(
    (node) => typeof node.type === 'string' && node.props.stackPresentation === 'formSheet'
  );
  expect(sheets).toHaveLength(1);
  return sheets[0]!;
}

function presentedDetents(): unknown {
  return presentedSheet().props.sheetAllowedDetents;
}

function Orchard() {
  return (
    <SelectButton
      value="pear"
      options={[
        { value: 'pear', label: 'Pear' },
        { value: 'plum', label: 'Plum' },
      ]}
      onChange={() => undefined}
      accessibilityLabel="Fruit"
      testID="fruit"
    />
  );
}

async function renderMapSheet() {
  return renderRouter(
    {
      _layout: () => (
        <PaperProvider>
          <Slot />
        </PaperProvider>
      ),
      index: () => (
        <MapSheetHostSheet>
          <Orchard />
        </MapSheetHostSheet>
      ),
    },
    { initialUrl: '/' }
  );
}

function KilnCard({ id }: { id: string }) {
  return (
    <SheetCardScroll>
      <Text>{`kiln:${id}`}</Text>
    </SheetCardScroll>
  );
}

const REGISTRY: MapSheetCardRegistry = { route: KilnCard, section: KilnCard };

const HOST: MapSheetHostValue = {
  kind: 'route',
  id: 'glaze',
  key: 'route:glaze',
  focused: true,
  setHeaderOptions: () => undefined,
};

afterAll(settleVariants);

describe('mapSheetHost', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('expo-router/react-navigation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('expo-linking', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/native/useSyncHealth', 0);
  });

  /**
   * Scenario: a map detail screen owns its map and its sheet through a nested stack, under a real
   * router. The sheet screen covers the map screen inside that stack, which is not the map being
   * covered, while a screen of the root stack pushed over the host is.
   *
   * Expected behaviour: opening the host mounts the map screen, which presents the sheet with the
   * params it was opened with, both in one nested stack; the map stays held while only its own sheet is on top
   * and is released under another screen; popping the host takes both screens; Android's back on
   * the sheet leaves the host in one press; iOS keeps a strip over the map's leading edge for the
   * stack's edge swipe. On a tablet-width window there is no sheet: the map screen draws the card in
   * a side panel, the nested stack holds the map alone, and back still leaves in one step; a window
   * resized across that width presents the sheet or takes it down.
   */

  /** The screens in the host's nested stack, in order. */

  /** The names of the screens in the host's nested stack, in order. */

  /** The stop the sheet screen was presented at, as its params carry it. */

  beforeEach(() => {
    mockWindow.size = PHONE;
    mounted.clear();
    for (const name of Object.keys(mountCount)) delete mountCount[name];
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {}, slides: {} });
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  describe('a map sheet host', () => {
    it('mounts the map and presents the sheet with the screen’s params in one nested stack', async () => {
      await openOrchard();

      expect(nestedRoutes()).toEqual(['index', 'sheet']);
      expect([...mounted].sort()).toEqual(['map', 'sheet']);
      expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
      expect(useMapSheetHosts.getState().hosts['route:pear']?.cards).toHaveLength(1);
    });

    it('records where the native sheet is as it slides, and clears it as the sheet settles', async () => {
      await openOrchard();
      const sheet = presentedSheet();

      await act(async () => sheet.props.onSheetSlide({ nativeEvent: { offset: 0.8 } }));
      expect(useMapSheetStops.getState().slides['route:pear']).toBe(0.8);

      await act(async () => sheet.props.onSheetSlide({ nativeEvent: { offset: 1 } }));
      expect(useMapSheetStops.getState().slides['route:pear']).toBe(1);

      await act(async () =>
        sheet.props.onSheetDetentChanged({
          nativeEvent: { index: MAP_SHEET_FULL_STOP, isStable: true },
        })
      );
      expect(useMapSheetStops.getState().slides['route:pear']).toBeUndefined();
    });

    it('holds the map while only its own sheet is on top, and releases it under another screen', async () => {
      await openOrchard();
      expect(app.getByTestId('orchard-map', { includeHiddenElements: true })).toHaveTextContent(
        'held'
      );

      await act(() => router.push(testRoute('/barn')));

      expect(app.getByTestId('orchard-map', { includeHiddenElements: true })).toHaveTextContent(
        'released'
      );

      await act(() => router.back());

      expect(app.getByTestId('orchard-map', { includeHiddenElements: true })).toHaveTextContent(
        'held'
      );
    });

    it('takes the map and the sheet with it when the host is popped, and drops its entry', async () => {
      await openOrchard();

      await act(() => router.dismissTo('/'));

      expect(app.getPathname()).toBe('/');
      expect(mounted.size).toBe(0);
      expect(useMapSheetHosts.getState().hosts).toEqual({});
    });

    it('puts the sheet away while a tool runs and presents it again at Half when it ends', async () => {
      await openOrchard();

      await act(async () => fireEvent.press(app.getByTestId('orchard-tool')));

      expect(nestedRoutes()).toEqual(['index']);
      expect([...mounted]).toEqual(['map']);

      await act(async () =>
        fireEvent.press(app.getByTestId('orchard-tool-save', { includeHiddenElements: true }))
      );

      expect(nestedRoutes()).toEqual(['index', 'sheet']);
      expect(presentedStop()).toBe(1);
      expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
    });

    it('presents the sheet at Peek after a tool when the athlete had dragged it there', async () => {
      await openOrchard();
      await act(async () => fireEvent.press(app.getByTestId('orchard-drag-to-peek')));

      await act(async () => fireEvent.press(app.getByTestId('orchard-tool')));
      await act(async () =>
        fireEvent.press(app.getByTestId('orchard-tool-save', { includeHiddenElements: true }))
      );

      expect(nestedRoutes()).toEqual(['index', 'sheet']);
      expect(presentedStop()).toBe(MAP_SHEET_PEEK_STOP);
    });

    it('presents the sheet at its stop again when a screen over the host left it at Full', async () => {
      await openOrchard();
      await act(() => router.push(testRoute('/barn')));
      await act(async () =>
        fireEvent.press(app.getByTestId('orchard-settle-at-full', { includeHiddenElements: true }))
      );

      await act(() => router.back());

      expect(nestedRoutes()).toEqual(['index', 'sheet']);
      expect(mountCount.sheet).toBe(2);
      expect(presentedStop()).toBe(MAP_SHEET_HALF_STOP);
      expect(useMapSheetStops.getState().sheets['route:pear']?.stop).toBe(MAP_SHEET_HALF_STOP);
      expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
    });

    vaultIt('draws a strip over the map’s leading edge for the iOS edge swipe', async () => {
      await openOrchard();

      expect(app.getByTestId('map-sheet-back-edge', { includeHiddenElements: true })).toBeTruthy();
    });

    describe('on a phone turned on its side', () => {
      it('keeps the sheet and mounts nothing again, since the window is wide but short', async () => {
        await openOrchard();
        expect(nestedRoutes()).toEqual(['index', 'sheet']);

        await act(async () => mockWindow.resize(PHONE_ON_ITS_SIDE));

        expect(nestedRoutes()).toEqual(['index', 'sheet']);
        expect(app.queryByTestId('map-sheet-panel')).toBeNull();
        expect(mountCount).toEqual({ map: 1, sheet: 1 });
        expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
      });
    });

    describe('on a foldable that unfolds and turns', () => {
      it('docks the card beside the map in both unfolded poses and mounts nothing again', async () => {
        mockWindow.size = FOLDED;
        await openOrchard();
        expect(nestedRoutes()).toEqual(['index', 'sheet']);

        await act(async () => mockWindow.resize(UNFOLDED_UPRIGHT));
        expect(nestedRoutes()).toEqual(['index']);
        expect(app.getByTestId('map-sheet-panel')).toHaveStyle({ width: 360 });

        await act(async () => mockWindow.resize(UNFOLDED_ON_ITS_SIDE));
        expect(nestedRoutes()).toEqual(['index']);
        expect(app.getByTestId('map-sheet-panel')).toHaveStyle({ width: 380 });
        expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
        expect(mountCount.map).toBe(1);
      });

      it('presents the sheet at the stop it was left at when the display folds again', async () => {
        mockWindow.size = FOLDED;
        await openOrchard();
        await act(async () => fireEvent.press(app.getByTestId('orchard-drag-to-peek')));

        await act(async () => mockWindow.resize(UNFOLDED_ON_ITS_SIDE));
        await act(async () => mockWindow.resize(FOLDED));

        expect(nestedRoutes()).toEqual(['index', 'sheet']);
        expect(presentedStop()).toBe(MAP_SHEET_PEEK_STOP);
        expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
      });
    });

    describe('on a tablet-width window', () => {
      beforeEach(() => {
        mockWindow.size = TABLET;
      });

      it('draws the card in a side panel beside the map and presents no sheet', async () => {
        await openOrchard();

        expect(nestedRoutes()).toEqual(['index']);
        expect([...mounted]).toEqual(['map']);
        expect(app.getByTestId('map-sheet-panel')).toHaveStyle({ width: 400 });
        expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
        expect(app.getByTestId('orchard-map')).toHaveTextContent('held');
        expect(
          app.queryByTestId('map-sheet-back-edge', { includeHiddenElements: true })
        ).toBeNull();
      });

      it('takes the sheet down as the window widens, and presents it again as it narrows', async () => {
        mockWindow.size = PHONE;
        await openOrchard();
        expect(nestedRoutes()).toEqual(['index', 'sheet']);

        await act(async () => mockWindow.resize(TABLET));
        expect(nestedRoutes()).toEqual(['index']);
        expect(app.getByTestId('map-sheet-panel')).toBeTruthy();

        await act(async () => mockWindow.resize(PHONE));
        expect(nestedRoutes()).toEqual(['index', 'sheet']);
        expect(app.queryByTestId('map-sheet-panel')).toBeNull();
      });

      it('keeps the params the screen was opened with as the window widens', async () => {
        mockWindow.size = PHONE;
        await openOrchard();
        expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');

        await act(async () => mockWindow.resize(TABLET));

        expect(nestedRoutes()).toEqual(['index']);
        expect(app.getByTestId('orchard-card')).toHaveTextContent('pear:quince');
      });

      vaultIt('leaves the host in one press of Android back', async () => {
        Platform.OS = 'android';
        const back = stubHardwareBack();
        try {
          await openOrchard();

          await act(async () => {
            expect(back.press()).toBe(true);
          });

          expect(app.getPathname()).toBe('/');
          expect(mounted.size).toBe(0);
        } finally {
          back.restore();
        }
      });
    });

    describe('on Android', () => {
      let back: HardwareBack;

      beforeEach(() => {
        Platform.OS = 'android';
        back = stubHardwareBack();
      });

      afterEach(() => back.restore());

      it('leaves the host with its sheet in one press of back', async () => {
        await openOrchard();

        await act(async () => {
          expect(back.press()).toBe(true);
        });

        expect(app.getPathname()).toBe('/');
        expect(mounted.size).toBe(0);
      });

      it('lowers a sheet at Full to the map before a second press leaves the host', async () => {
        await openOrchard();
        await act(async () => fireEvent.press(app.getByTestId('orchard-settle-at-full')));

        await act(async () => {
          expect(back.press()).toBe(true);
        });

        expect(app.getPathname()).toMatch(/^\/orchard\/pear/);
        expect(presentedStop()).toBe(MAP_SHEET_HALF_STOP);

        await act(async () => {
          back.press();
        });

        expect(app.getPathname()).toBe('/');
      });

      it('pops only the screen covering the host, leaving the host and its sheet', async () => {
        await openOrchard();
        await act(() => router.push(testRoute('/barn')));

        await act(async () => {
          back.press();
        });

        expect(app.getPathname()).toMatch(/^\/orchard\/pear/);
        expect([...mounted].sort()).toEqual(['map', 'sheet']);
      });
    });
  });

  describe('the iOS sheet’s scroll view search', () => {
    const sheetCredit = 'Map data © orchard contributors';

    function OrchardCards() {
      const { MapSheetCards } = require('@/shared/app/MapSheetCards');
      const { ScrollView } = require('react-native');
      const Card = ({ id }: { id: string }) => (
        <ScrollView testID={`orchard-scroll-${id}`}>
          <Text>{id}</Text>
        </ScrollView>
      );
      return <MapSheetCards registry={{ route: Card, section: Card }} rootParams={{}} />;
    }

    /** The first scroll view, or the credit text, the first-child walk from the sheet frame meets. */
    function firstChildWalkEnd(): string {
      type Json = { props?: { testID?: string }; children?: (Json | string)[] | null };
      const find = (n: Json | Json[] | null): Json | undefined => {
        if (!n) return undefined;
        if (Array.isArray(n)) return n.map(find).find(Boolean);
        if (n.props?.testID === 'map-sheet') return n;
        return (n.children ?? [])
          .map((c) => (typeof c === 'string' ? undefined : find(c)))
          .find(Boolean);
      };
      let current = find(app.toJSON() as Json | Json[] | null);
      while (current) {
        const id = current.props?.testID ?? '';
        if (id.startsWith('orchard-scroll-') || id === 'map-attribution-text') return id;
        const first = current.children?.[0];
        current = typeof first === 'string' ? undefined : first;
      }
      return '';
    }

    async function openIosSheet(credit: string) {
      Platform.OS = 'ios';
      app = await renderRouter(
        {
          _layout: () => <Stack />,
          index: () => <Text>feed</Text>,
          'orchard/[id]/_layout': createMapSheetHostLayout('route'),
          'orchard/[id]/index': OrchardMap,
          'orchard/[id]/sheet': () => (
            <MapSheetHostSheet>
              <OrchardCards />
            </MapSheetHostSheet>
          ),
        },
        { initialUrl: '/' }
      );
      await act(() => router.push(testRoute('/orchard/pear')));
      await act(async () => useMapSheetCreditStore.getState().set('route:pear', credit));
    }

    it('reaches the shown card’s scroll view while the credit is published and a card is pushed', async () => {
      await openIosSheet(sheetCredit);
      await act(async () => pushHostCard('route:pear', { kind: 'section', id: 'quince' }));

      expect(app.getByTestId('map-attribution-text')).toHaveTextContent(sheetCredit);
      expect(firstChildWalkEnd()).toBe('orchard-scroll-quince');
    });

    it('reaches the shown card’s scroll view with no credit, too', async () => {
      await openIosSheet('');
      await act(async () => pushHostCard('route:pear', { kind: 'section', id: 'quince' }));

      expect(firstChildWalkEnd()).toBe('orchard-scroll-quince');
    });
  });

  /**
   * Scenario: a map detail screen is open with its sheet, under a real router, and a link, a push
   * or a replace names a subject of the same kind, another one or the one already open. The host's
   * route on the root stack is one name for every subject (`trail/[id]`), which the router compared
   * by name alone, so the second subject landed inside the open host's nested stack: its map
   * screen came back without the sheet, and the host went on reading the first subject.
   *
   * Expected behaviour: another subject opens a host of its own over the first, with its map
   * screen and its sheet reading that subject, and back returns to the first with its sheet. A
   * link to the subject already open leaves its host as it was, sheet presented. A replace takes
   * the open host's place with the new subject's.
   */

  describe('a second subject from an open map host', () => {
    function TrailMap() {
      const host = useMapSheetHost();
      useMountedAs(`map:${host?.id}`);
      return (
        <MapSheetHostMap panel={<TrailCard />}>
          <Text>map</Text>
        </MapSheetHostMap>
      );
    }

    function TrailCard() {
      return <Text testID="trail-card">{useMapSheetHost()?.id}</Text>;
    }

    function TrailSheet() {
      useMountedAs(`sheet:${useMapSheetHost()?.id}`);
      return (
        <MapSheetHostSheet>
          <TrailCard />
        </MapSheetHostSheet>
      );
    }

    const TRAIL = 'trail/[id]';

    async function openTrail(id: string) {
      app = await renderRouter(
        {
          _layout: () => <Stack />,
          index: () => <Text>feed</Text>,
          'trail/[id]/_layout': createMapSheetHostLayout('activity'),
          'trail/[id]/index': TrailMap,
          'trail/[id]/sheet': TrailSheet,
        },
        { initialUrl: '/' }
      );
      await act(async () => {
        await jest.runAllTimersAsync();
      });
      await act(() => router.push(testRoute(`/trail/${id}`)));
    }

    /** Opens `path` the way the system hands the app a link while it is open. */
    async function openLink(path: string) {
      await act(async () => {
        for (const listener of [...mockUrlListeners]) listener({ url: `veloq://${path.slice(1)}` });
      });
    }

    type RouteNode = {
      name: string;
      params?: { id?: string };
      state?: { index?: number; routes: RouteNode[] };
    };

    /** The root stack's screens, each a name, the host's subject, and its nested stack. */
    function rootStack(): { name: string; id: string | undefined; nested: string[] }[] {
      const root = (app.getRouterState()?.routes ?? []) as RouteNode[];
      const stack = root[0]?.state?.routes ?? [];
      return stack.map((route) => ({
        name: route.name,
        id: route.params?.id,
        nested: (route.state?.routes ?? []).map((nested) => nested.name),
      }));
    }

    /** What the host in front shows: its subject, and the subject its nested map screen reads. */
    function frontHost(): { id: string | undefined; screens: (string | undefined)[] } {
      const root = (app.getRouterState()?.routes ?? []) as RouteNode[];
      const stack = root[0]?.state;
      const front = stack?.routes[stack.index ?? stack.routes.length - 1];
      return {
        id: front?.params?.id,
        screens: (front?.state?.routes ?? []).map((route) => route.params?.id),
      };
    }

    beforeEach(() => {
      mockUrlListeners.length = 0;
    });

    it('opens a link to another subject in a host of its own, with its sheet', async () => {
      await openTrail('larch');
      expect(mockUrlListeners.length).toBeGreaterThan(0);

      await openLink('/trail/spruce');

      expect(rootStack()).toEqual([
        { name: 'index', id: undefined, nested: [] },
        { name: TRAIL, id: 'larch', nested: ['index', 'sheet'] },
        { name: TRAIL, id: 'spruce', nested: ['index', 'sheet'] },
      ]);
      expect(frontHost()).toEqual({ id: 'spruce', screens: ['spruce', 'spruce'] });
      expect([...mounted].sort()).toEqual([
        'map:larch',
        'map:spruce',
        'sheet:larch',
        'sheet:spruce',
      ]);
      expect(Object.keys(useMapSheetHosts.getState().hosts).sort()).toEqual([
        'activity:larch',
        'activity:spruce',
      ]);
    });

    it('returns to the first subject with its sheet on Android back', async () => {
      const originalOS = Platform.OS;
      Platform.OS = 'android';
      const back = stubHardwareBack();
      try {
        await openTrail('larch');
        await openLink('/trail/spruce');

        await act(async () => {
          expect(back.press()).toBe(true);
        });
      } finally {
        back.restore();
        Platform.OS = originalOS;
      }

      expect(app.getPathname()).toMatch(/^\/trail\/larch/);
      expect(rootStack().at(-1)).toEqual({ name: TRAIL, id: 'larch', nested: ['index', 'sheet'] });
      expect([...mounted].sort()).toEqual(['map:larch', 'sheet:larch']);
    });

    it('opens each subject of a run of links with its sheet', async () => {
      await openTrail('larch');

      for (const id of ['spruce', 'cedar']) await openLink(`/trail/${id}`);

      expect(frontHost()).toEqual({ id: 'cedar', screens: ['cedar', 'cedar'] });
      expect(rootStack().at(-1)?.nested).toEqual(['index', 'sheet']);
    });

    it('leaves the host as it was, sheet presented, on a link to the subject already open', async () => {
      await openTrail('larch');

      await openLink('/trail/larch');

      expect(rootStack()).toEqual([
        { name: 'index', id: undefined, nested: [] },
        { name: TRAIL, id: 'larch', nested: ['index', 'sheet'] },
      ]);
      expect([...mounted].sort()).toEqual(['map:larch', 'sheet:larch']);
    });

    it('opens another subject pushed from inside the host in a host of its own', async () => {
      await openTrail('larch');

      await act(() => router.push(testRoute('/trail/spruce')));

      expect(rootStack().map(({ id, nested }) => ({ id, nested }))).toEqual([
        { id: undefined, nested: [] },
        { id: 'larch', nested: ['index', 'sheet'] },
        { id: 'spruce', nested: ['index', 'sheet'] },
      ]);
      expect(frontHost()).toEqual({ id: 'spruce', screens: ['spruce', 'spruce'] });
    });

    it('takes the open host’s place on a replace with another subject', async () => {
      await openTrail('larch');

      await act(() => router.replace(testRoute('/trail/spruce')));

      expect(rootStack().map(({ id, nested }) => ({ id, nested }))).toEqual([
        { id: undefined, nested: [] },
        { id: 'spruce', nested: ['index', 'sheet'] },
      ]);
      expect([...mounted].sort()).toEqual(['map:spruce', 'sheet:spruce']);
    });
  });
});

vaultDescribe('mapSheetWindowBeneathBanner', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('expo-router/react-navigation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('expo-linking', 1);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/shared/native/useSyncHealth', 1);
  });

  /**
   * Scenario: a banner fills the top slot, so the stack beneath it reads no top inset, and a map
   * detail screen presents its sheet on a small iPhone.
   *
   * Expected behaviour: the sheet's detents are worked out from the device's insets, since iOS sizes
   * the sheet against the window and the status bar whatever the slot holds. Detents worked out
   * from the stack's zero top inset assume a largest sheet 20 pt taller than iOS gives, so every
   * stop rests lower than the map is fitted for, by 17 pt at Full.
   */

  /** The detents the presented form sheet hands the native stack. */

  beforeEach(() => {
    Platform.OS = 'ios';
    setVersion(OS_VERSION);
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {} });
  });

  afterEach(() => {
    Platform.OS = originalOS;
    setVersion(originalVersion);
  });

  describe.each([true, false])('a map sheet on a small iPhone, banner shown: %s', (banner) => {
    beforeEach(() => {
      bannerShown = banner;
    });

    it('presents the sheet at the detents the device insets give', async () => {
      await openOrchardMapSheetWindowBeneathBanner();

      const expected = mapSheetScreenOptions('ios', OS_VERSION, DEVICE_WINDOW).sheetAllowedDetents;
      expect(expected).toHaveLength(3);
      expect(presentedDetents()).toEqual(expected);
    });

    it('lays the map out against the window with the device insets', async () => {
      await openOrchardMapSheetWindowBeneathBanner();

      const report = app.getByTestId('sheet-window', { includeHiddenElements: true });
      expect(JSON.parse(report.props.children)).toEqual(DEVICE_WINDOW);
    });
  });
});

vaultDescribe('mapSheetMenuHost', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('expo-router/react-navigation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 2);
    useVariant('expo-linking', 1);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/native/useSyncHealth', 0);
  });

  /**
   * Scenario: a select button inside a map sheet or a sheet route is pressed.
   *
   * Expected behaviour: on iOS the list is drawn inside the sheet, because an iOS form sheet is a
   * modal over the root portal host and a popup measured against the sheet and drawn in the root
   * lands under the modal or far from its button. Android draws its sheet in the stack's own view
   * tree and keeps the root host.
   */

  afterEach(() => {
    Platform.OS = originalOS;
  });

  describe('a select button opened inside a sheet', () => {
    it('draws its list inside the map sheet on iOS', async () => {
      Platform.OS = 'ios';
      const screen = await renderMapSheet();
      fireEvent.press(screen.getByTestId('fruit'));

      await screen.findByTestId('context-menu-surface', {}, { timeout: 3000 });
      expect(
        within(screen.getByTestId('map-sheet')).queryByTestId('context-menu-surface')
      ).not.toBeNull();
    });

    it('keeps the root host for the map sheet on Android', async () => {
      Platform.OS = 'android';
      const screen = await renderMapSheet();
      fireEvent.press(screen.getByTestId('fruit'));

      await screen.findByTestId('context-menu-surface', {}, { timeout: 3000 });
      expect(
        within(screen.getByTestId('map-sheet')).queryByTestId('context-menu-surface')
      ).toBeNull();
    });

    it('draws its list inside the frame of a sheet route on iOS', async () => {
      Platform.OS = 'ios';
      const screen = render(
        <PaperProvider>
          {sheetScreenLayout({
            route: { name: 'sheets/activity-type' },
            children: <Orchard />,
          })}
        </PaperProvider>
      );
      fireEvent.press(screen.getByTestId('fruit'));

      await screen.findByTestId('context-menu-surface', {}, { timeout: 3000 });
      expect(
        within(screen.getByTestId('sheet-frame')).queryByTestId('context-menu-surface')
      ).not.toBeNull();
    });
  });
});

vaultDescribe('sheetCardsScrollHandoff', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('expo-router/react-navigation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 2);
    useVariant('expo-linking', 1);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/native/useSyncHealth', 0);
  });

  /**
   * Scenario: a map sheet holds a root card and a card pushed over it. Every card stays mounted, so
   * the root card's scroll view is still in the tree, ahead of the pushed card's. Android's form
   * sheet hands a drag to the first view, depth first, that scrolls nested.
   *
   * Expected behaviour: only the card on show scrolls nested, so a drag in the pushed card scrolls
   * it rather than going to the covered card; popping hands the drag back to the root card.
   */

  describe('the scroll hand-off of a map sheet holding several cards', () => {
    const realOS = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'android';
      openHost('route', 'glaze');
    });
    afterEach(() => {
      Platform.OS = realOS;
      closeHost(HOST.key);
    });

    function nestedScrollers(root: ReactTestInstance) {
      return root.findAll(
        (node) => String(node.type) === 'RCTScrollView' && node.props.nestedScrollEnabled === true
      );
    }

    function inside(card: ReactTestInstance, node: ReactTestInstance) {
      return card.findAll((candidate) => candidate === node).length > 0;
    }

    async function renderCards() {
      return render(
        <MapSheetHostContext.Provider value={HOST}>
          <MapSheetCards registry={REGISTRY} rootParams={{}} />
        </MapSheetHostContext.Provider>
      );
    }

    it('hands a drag to the card on show, not to the one it covers', async () => {
      const screen = await renderCards();
      expect(sheetScrollHandsOff(screen.toJSON())).toBe(true);

      await act(async () => pushHostCard(HOST.key, { kind: 'section', id: 'slip' }));
      const nested = nestedScrollers(screen.UNSAFE_root);
      expect(nested).toHaveLength(1);
      expect(inside(screen.getByTestId('map-sheet-card-1'), nested[0])).toBe(true);
    });

    it('hands the drag back to the root card once the pushed card is popped', async () => {
      const screen = await renderCards();
      await act(async () => pushHostCard(HOST.key, { kind: 'section', id: 'slip' }));
      await act(async () => popHostCard(HOST.key));
      expect(sheetScrollHandsOff(screen.toJSON())).toBe(true);
    });
  });
});
