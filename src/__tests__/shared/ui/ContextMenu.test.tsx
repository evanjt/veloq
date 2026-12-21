import React from 'react';
import { Dimensions, Platform, StyleSheet, View, Text } from 'react-native';
import { render, screen, act } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { PaperProvider } from 'react-native-paper';
import { ContextMenu, type ContextMenuEntry, MenuPopup } from '@/shared/ui/ContextMenu';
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
