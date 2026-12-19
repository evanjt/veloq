import React from 'react';
import { Dimensions, Platform, StyleSheet, View, Text } from 'react-native';
import { render, screen, within, act, fireEvent } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { PaperProvider } from 'react-native-paper';
import { ContextMenu, type ContextMenuEntry, MenuPopup } from '@/shared/ui/ContextMenu';
import {
  MapLayersButton,
  useLayersMenu,
  type MapLayerRow,
} from '@/features/maps/components/MapLayersMenu';
import { Icon } from '@/shared/ui/Icon';
import { darkColors, layout, MIN_TAP_TARGET, shadows, stroke, typography } from '@/theme';
import { renderRouter } from 'expo-router/testing-library';
import { router, useNavigation } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import Stack from 'expo-router/stack';
import { stubHardwareBack, type HardwareBack } from '@/__tests__/__shared__/hardwareBack';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { testRoute } from '../../__shared__/testRoute';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('expo-router/build/link/preview/HrefPreview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router/build/link/preview/HrefPreview',
    [
      () => {
        const ReactActual = jest.requireActual('react');
        const { View: HostView } = jest.requireActual('react-native');
        return {
          ...jest.requireActual('expo-router/build/link/preview/HrefPreview'),
          HrefPreview: () => ReactActual.createElement(HostView, { testID: 'previewed-screen' }),
        };
      },
      () => jest.requireActual('expo-router/build/link/preview/HrefPreview'),
    ]
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => {
      const ReactActual = jest.requireActual('react');
      const { View: HostView } = jest.requireActual('react-native');
      const passThrough = ({ children }: { children?: React.ReactNode }) =>
        ReactActual.createElement(ReactActual.Fragment, null, children);
      // The library's preview element, held open. Its own code cannot run here,
      // because the platform it checks is fixed when the module is transformed, so
      // this does what it does: width and height leave the style for the preferred
      // size alone, and the children, or the linked route when there are none, are
      // drawn in a content view pinned to the top left with the rest of the style.
      const Preview = ({
        style,
        children,
      }: {
        style?: { width?: number; height?: number };
        children?: React.ReactNode;
      }) => {
        const { width, height, ...rest } = style ?? {};
        const { HrefPreview } = jest.requireMock('expo-router/build/link/preview/HrefPreview');
        return ReactActual.createElement(
          HostView,
          {
            testID: 'native-preview-content',
            preferredContentSize: { width: width ?? 0, height: height ?? 0 },
            style: [rest, { position: 'absolute', top: 0, left: 0 }],
          },
          children ?? ReactActual.createElement(HrefPreview, { href: '/pier' })
        );
      };
      const Link = Object.assign(passThrough, {
        Trigger: passThrough,
        Menu: passThrough,
        MenuAction: () => null,
        Preview,
      });
      return { ...jest.requireActual('expo-router'), Link };
    },
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('expo-router/react-navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router/react-navigation', [
    () => jest.requireActual('expo-router/react-navigation'),
  ])
);

let mockIsDark = false;

const moorEntries: ContextMenuEntry[] = [
  { key: 'moor', label: 'Moor here', icon: 'anchor', systemIcon: 'flag', onPress: jest.fn() },
];

const tabletWindow = { width: 834, height: 1194, scale: 2, fontScale: 1 };

const phoneWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };

const renderMenu = (visible = false) =>
  render(
    <PaperProvider>
      <View testID="probe" />
      <ContextMenu
        title="Pier"
        href={testRoute('/pier')}
        entries={moorEntries}
        visible={visible}
        onDismiss={jest.fn()}
      >
        <View testID="source" />
      </ContextMenu>
    </PaperProvider>
  );

function hostAncestors(node: ReactTestInstance): number {
  let count = 0;
  for (let n = node.parent; n; n = n.parent) if (typeof n.type === 'string') count += 1;
  return count;
}

const isHost = (node: ReactTestInstance) => typeof node.type === 'string';

function boundingSize(): { width: number | undefined; height: number | undefined } {
  const content = screen.getByTestId('native-preview-content');
  let node: ReactTestInstance | null = screen.getByTestId('previewed-screen').parent;
  let width: number | undefined;
  let height: number | undefined;
  while (node) {
    if (isHost(node)) {
      const style = StyleSheet.flatten(node.props.style) ?? {};
      if (typeof style.width === 'number') width = Math.min(width ?? Infinity, style.width);
      if (typeof style.height === 'number') height = Math.min(height ?? Infinity, style.height);
    }
    if (node === content) return { width, height };
    node = node.parent;
  }
  throw new Error('the previewed screen is not inside the native content view');
}

const popupEntries: ContextMenuEntry[] = [
  { key: 'open', label: 'Open the log', icon: 'book', systemIcon: 'book', onPress: jest.fn() },
  {
    key: 'tide',
    label: 'Tide',
    icon: 'waves',
    systemIcon: 'water.waves',
    items: [
      {
        key: 'high',
        label: 'High water',
        icon: 'arrow-up',
        systemIcon: 'arrow.up',
        onPress: jest.fn(),
        checked: true,
      },
      {
        key: 'low',
        label: 'Low water',
        icon: 'arrow-down',
        systemIcon: 'arrow.down',
        onPress: jest.fn(),
        checked: false,
      },
    ],
  },
];

const renderPopup = () =>
  render(
    <PaperProvider>
      <ContextMenu
        title="Harbour log"
        href="/"
        entries={popupEntries}
        visible
        onDismiss={jest.fn()}
      >
        <View testID="source" />
      </ContextMenu>
    </PaperProvider>
  );

const flat = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

const namedStyle = (style: Record<string, unknown>) => {
  const { fontFamily: _family, ...rest } = style;
  return rest;
};

let back: HardwareBack;

const onDismiss = jest.fn();

function OpenMenu() {
  return (
    <MenuPopup
      title="Harbour loop"
      entries={[{ key: 'open', label: 'Open', icon: 'book', onPress: jest.fn() }]}
      visible
      onDismiss={onDismiss}
    >
      <View testID="card" />
    </MenuPopup>
  );
}

function FeedWithOpenMenu() {
  return (
    <PaperProvider>
      <OpenMenu />
    </PaperProvider>
  );
}

async function renderTabs() {
  // The feed is in front with its card's menu open.
  return renderRouter(
    {
      _layout: () => (
        <Tabs>
          <Tabs.Screen name="index" />
          <Tabs.Screen name="settings" />
        </Tabs>
      ),
      index: FeedWithOpenMenu,
      settings: () => <Text>settings</Text>,
    },
    { initialUrl: '/' }
  );
}

let screenOptions: Record<string, unknown>[] = [];

function DetailWithOpenMenu() {
  const navigation = useNavigation();
  React.useState(() =>
    jest.spyOn(navigation, 'setOptions').mockImplementation((options) => {
      screenOptions.push(options as Record<string, unknown>);
    })
  );
  return (
    <PaperProvider>
      <OpenMenu />
    </PaperProvider>
  );
}

async function renderStack() {
  // A detail screen is pushed over the feed with its overflow menu open.
  const rendered = await renderRouter(
    {
      _layout: () => <Stack />,
      index: () => <Text>feed</Text>,
      detail: DetailWithOpenMenu,
    },
    { initialUrl: '/' }
  );
  await act(() => router.push(testRoute('/detail')));
  return rendered;
}

afterAll(settleVariants);

describe('ContextMenu', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('expo-router/build/link/preview/HrefPreview', 0);
    useVariant('expo-router', 0);
    useVariant('expo-router/react-navigation', 0);
  });

  /**
   * The size the previewed screen is laid out within: the tightest width and
   * height any host view between it and the native content view sets, the
   * content view included.
   */

  beforeEach(() => {
    mockIsDark = false;
  });

  afterEach(() => jest.restoreAllMocks());

  vaultDescribe('the context menu source on iOS', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'ios');
    });

    it('draws the source with no menu wrapper while the popup is closed', async () => {
      await renderMenu(false);
      expect(hostAncestors(screen.getByTestId('source'))).toBe(
        hostAncestors(screen.getByTestId('probe'))
      );
    });

    it('draws the anchored popup around the source while it is open', async () => {
      await renderMenu(true);
      expect(screen.getByTestId('source')).toBeTruthy();
      expect(screen.getByText('Moor here')).toBeTruthy();
    });
  });

  describe('the context menu preview', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'ios');
    });

    it('lays the previewed screen out in a finite box no larger than a tablet window', async () => {
      jest.spyOn(Dimensions, 'get').mockReturnValue(tabletWindow);
      await renderMenu();

      const { width, height } = boundingSize();
      expect(Number.isFinite(width)).toBe(true);
      expect(Number.isFinite(height)).toBe(true);
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
      expect(width).toBeLessThanOrEqual(tabletWindow.width);
      expect(height).toBeLessThanOrEqual(tabletWindow.height);
    });

    vaultIt('lays the previewed screen out at the window it is drawn in on a phone', async () => {
      jest.spyOn(Dimensions, 'get').mockReturnValue(phoneWindow);
      await renderMenu();

      expect(boundingSize()).toEqual({ width: phoneWindow.width, height: phoneWindow.height });
      expect(screen.getByTestId('native-preview-content').props.preferredContentSize).toEqual({
        width: phoneWindow.width,
        height: phoneWindow.height,
      });
    });

    vaultIt('draws no preview off iOS', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await renderMenu();

      expect(screen.queryByTestId('native-preview-content')).toBeNull();
      expect(screen.queryByTestId('previewed-screen')).toBeNull();
    });
  });

  vaultDescribe('the context menu popup', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'android');
    });

    it('draws every row at least the Android tap target high', async () => {
      await renderPopup();

      const rows = screen.getAllByRole('menuitem');
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(flat(row).minHeight).toBeGreaterThanOrEqual(MIN_TAP_TARGET.android);
      }
    });

    it('draws the check glyph on the checked choice only', async () => {
      await renderPopup();

      const checks = (label: string) =>
        within(screen.getByLabelText(label))
          .UNSAFE_queryAllByType(Icon)
          .filter((icon) => icon.props.name === 'check');
      expect(checks('High water')).toHaveLength(1);
      expect(checks('Low water')).toHaveLength(0);
      expect(checks('Open the log')).toHaveLength(0);
    });

    it('sets the title, group label and row labels in the named text styles', async () => {
      await renderPopup();

      expect(flat(screen.getByText('Harbour log'))).toMatchObject(
        namedStyle(typography.captionBold)
      );
      expect(flat(screen.getByText('Tide'))).toMatchObject(namedStyle(typography.sectionHeader));
      for (const label of ['Open the log', 'High water', 'Low water']) {
        expect(flat(screen.getByText(label))).toMatchObject(namedStyle(typography.bodyMedium));
      }
    });

    it('parts a group from what comes before it with a hairline', async () => {
      await renderPopup();

      const group = screen.getByLabelText('Tide');
      expect(flat(group).borderTopWidth).toBe(StyleSheet.hairlineWidth);
    });

    it('raises the light popup with the elevated shadow at the medium radius', async () => {
      await renderPopup();

      const surface = flat(screen.getByTestId('context-menu-surface'));
      expect(surface).toMatchObject({ ...shadows.elevated, borderRadius: layout.borderRadiusMd });
      expect(surface.borderWidth).toBe(stroke.one);
      expect(surface.borderColor).toBe('rgba(0, 0, 0, 0)');
      expect(surface.maxWidth).toBeLessThanOrEqual(280);
    });

    it('raises the dark popup with its shadow and the card edge, since it floats', async () => {
      mockIsDark = true;
      await renderPopup();

      const surface = flat(screen.getByTestId('context-menu-surface'));
      expect(surface).toMatchObject({
        ...shadows.elevated,
        borderWidth: stroke.one,
        borderColor: darkColors.cardEdge,
        borderRadius: layout.borderRadiusMd,
      });
    });
  });
});

describe('ContextMenuRealRouter', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('expo-router/build/link/preview/HrefPreview', 1);
    useVariant('expo-router', 1);
    useVariant('expo-router/react-navigation', 0);
  });

  // Mock split: expo-router is the real router, not a mocked Link
  /**
   * Scenario: a card's menu is open on Android when the athlete presses back, or
   * when a link or a notification moves the app to another tab; or a menu is open
   * on a pushed screen, such as a detail sheet whose own dismiss gesture is off.
   *
   * Expected behaviour: back closes the menu and goes nowhere else, and a menu
   * whose screen loses focus closes rather than staying drawn over the next one.
   * The menu never holds its screen or changes the screen's own options, so the
   * swipe and header back stay as the screen set them.
   */

  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    back = stubHardwareBack();
    onDismiss.mockClear();
  });

  afterEach(() => {
    back.restore();
    jest.restoreAllMocks();
  });

  describe('an open card menu on Android', () => {
    it('takes back for itself, closing the menu and leaving the screen alone', async () => {
      const { getPathname } = await renderTabs();

      let handled = false;
      await act(() => {
        handled = back.press();
      });

      expect(handled).toBe(true);
      expect(onDismiss).toHaveBeenCalled();
      expect(getPathname()).toBe('/');
    });

    it('closes when a link moves the app to another tab', async () => {
      await renderTabs();
      expect(onDismiss).not.toHaveBeenCalled();

      await act(() => router.navigate('/settings'));

      expect(onDismiss).toHaveBeenCalled();
    });
  });

  describe.each(['ios', 'android'] as const)('an open menu on a pushed screen on %s', (os) => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', os);
      screenOptions = [];
    });

    it('lets the screen go back, and closes with it', async () => {
      const { getPathname } = await renderStack();

      await act(() => router.back());

      expect(getPathname()).toBe('/');
    });

    vaultIt("leaves the screen's swipe and header back as the screen set them", async () => {
      await renderStack();
      await act(() => router.back());

      expect(screenOptions).toEqual([]);
    });
  });

  describe('an open menu on a pushed screen, on Android back', () => {
    it('closes the menu and stays on the screen', async () => {
      const { getPathname } = await renderStack();

      let handled = false;
      await act(() => {
        handled = back.press();
      });

      expect(handled).toBe(true);
      expect(onDismiss).toHaveBeenCalled();
      expect(getPathname()).toBe('/detail');
    });
  });
});

describe('the layers menu in the popup layer', () => {
  /**
   * Scenario: a map 300 dp tall sits under a native sheet and its layers menu holds eight rows.
   * Expected behaviour: the list is drawn outside the map's own view, so the sheet cannot cover
   * it, it is no taller than the window, and its last row can be pressed.
   */
  beforeAll(() => {
    useVariant('@/shared/app', 0);
  });

  const onLast = jest.fn();
  const rows: MapLayerRow[] = Array.from({ length: 8 }, (_, index) => ({
    testID: `layer-row-${index}`,
    icon: 'layers-outline',
    label: `Layer ${index}`,
    checked: false,
    onPress: index === 7 ? onLast : jest.fn(),
  }));

  function Harness() {
    const menu = useLayersMenu(true);
    return (
      <PaperProvider>
        <View testID="map" style={{ height: 300 }}>
          <MapLayersButton
            testID="layers-button"
            open={menu.open}
            onPress={menu.toggle}
            menu={{ testID: 'layers-menu', rows, isDark: false, onClose: menu.close }}
          />
        </View>
      </PaperProvider>
    );
  }

  async function openMenu() {
    await render(<Harness />);
    await fireEvent.press(screen.getByTestId('layers-button'));
    return screen.findByTestId('layers-menu');
  }

  vaultIt('draws the list outside the map view and lets the last row be pressed', async () => {
    const menu = await openMenu();
    expect(within(screen.getByTestId('map')).queryByTestId('layers-menu')).toBeNull();
    expect(within(menu).getAllByTestId(/^layer-row-/)).toHaveLength(8);

    await fireEvent.press(screen.getByTestId('layer-row-7'));
    expect(onLast).toHaveBeenCalledTimes(1);
  });

  vaultIt('keeps the list within the window and scrolling', async () => {
    const menu = await openMenu();
    expect(StyleSheet.flatten(menu.props.style)).toEqual(
      expect.objectContaining({ maxHeight: expect.any(Number) })
    );
  });
});
