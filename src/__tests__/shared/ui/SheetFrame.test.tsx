import React from 'react';
import { Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import type { ReactTestRendererJSON } from 'react-test-renderer';
import { SheetFrame, sheetScreenLayout } from '@/shared/ui/SheetFrame';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { colors, darkColors } from '@/theme';
import { contrastRatio } from '@/__tests__/__shared__/contrast';
import { sheetScrollPlacement } from '@/__tests__/__shared__/sheetScrollPlacement';
import type { KeyboardEvent, StyleProp, ViewStyle } from 'react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => mockInsets,
    }),
    () => jest.requireActual('react-native-safe-area-context'),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/TopSafeAreaContext', [
    () => ({
      ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
      useWindowInsets: () =>
        mockWindowInsets ?? jest.requireActual('@/shared/app/TopSafeAreaContext').useWindowInsets(),
    }),
    () => jest.requireActual('@/shared/app/TopSafeAreaContext'),
  ])
);

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

const INSETS = { top: 0, bottom: 48, left: 0, right: 0 };

let mockInsets = INSETS;

let mockWindowInsets: typeof INSETS | undefined;

const originalOS = Platform.OS;

const originalVersion = Platform.Version;

function setVersion(version: string | number) {
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => version });
}

function frameStyle() {
  return StyleSheet.flatten(screen.getByTestId('sheet-frame').props.style);
}

type KeyboardListener = (event: KeyboardEvent | null) => void;

const cleanups: (() => void)[] = [];

function loadFor(os: 'ios' | 'android') {
  jest.resetModules();
  const rn: typeof import('react-native') = require('react-native');
  rn.Platform.OS = os;
  const listeners = new Map<string, KeyboardListener[]>();
  jest.spyOn(rn.Keyboard, 'addListener').mockImplementation(((
    name: string,
    listener: KeyboardListener
  ) => {
    listeners.set(name, [...(listeners.get(name) ?? []), listener]);
    return {
      remove: () =>
        listeners.set(
          name,
          (listeners.get(name) ?? []).filter((each) => each !== listener)
        ),
    };
  }) as never);
  const rtl: typeof import('@testing-library/react-native') = require('@testing-library/react-native/pure');
  cleanups.push(rtl.cleanup);
  return {
    ...(require('@/shared/ui/SheetFrame') as typeof import('@/shared/ui/SheetFrame')),
    ...(require('@/shared/ui/SheetHeader') as typeof import('@/shared/ui/SheetHeader')),
    ...(require('@/shared/ui/flattenStyle') as typeof import('@/shared/ui/flattenStyle')),
    rn,
    rtl,
    SafeAreaProvider: (
      require('react-native-safe-area-context') as typeof import('react-native-safe-area-context')
    ).SafeAreaProvider,
    emit: (name: 'keyboardDidShow' | 'keyboardDidHide', event?: KeyboardEvent) =>
      rtl.act(() => (listeners.get(name) ?? []).forEach((listener) => listener(event ?? null))),
    /** Answers `measureInWindow` on every view as a view at `y` that is `height` tall. */
    measuredAt: (y: number, height: number) =>
      jest
        .spyOn(rn.View.prototype as never, 'measureInWindow')
        .mockImplementation(((callback: (x: number, y: number, w: number, h: number) => void) =>
          callback(0, y, 360, height)) as never),
  };
}

type Loaded = ReturnType<typeof loadFor>;

function keyboardAt(screenY: number): KeyboardEvent {
  return {
    duration: 0,
    easing: 'keyboard',
    endCoordinates: { screenX: 0, screenY, width: 360, height: 640 - screenY },
  } as KeyboardEvent;
}

const screenMetrics = {
  frame: { x: 0, y: 0, width: 360, height: 640 },
  insets: { top: 24, right: 0, bottom: 0, left: 0 },
};

type Node = {
  props: { testID?: string; style?: StyleProp<ViewStyle> };
  children?: (Node | string)[] | null;
};

function pathTo(node: Node, testID: string): Node[] | null {
  if (node.props.testID === testID) return [node];
  for (const child of node.children ?? []) {
    if (typeof child === 'string') continue;
    const below = pathTo(child, testID);
    if (below) return [node, ...below];
  }
  return null;
}

async function renderRenameSheet(ui: Loaded) {
  const { SafeAreaProvider, SheetFrame, SheetHeader, SheetActions, flattenStyle, rn, rtl } = ui;
  const actions = {
    onCancel: jest.fn(),
    cancelTestID: 'name-cancel',
    confirm: { label: 'Done', onPress: jest.fn(), testID: 'name-save' },
  };
  const tree = await rtl.render(
    <SafeAreaProvider initialMetrics={screenMetrics}>
      <SheetFrame name="sheets/rename">
        <rn.View style={{ flex: 1 }}>
          <SheetHeader title="Name" {...actions} />
          <rn.TextInput testID="name-input" />
          <SheetActions {...actions} testID="name-actions" />
        </rn.View>
      </SheetFrame>
    </SafeAreaProvider>
  );
  return {
    tree,
    /** The keyboard padding on the way from the frame down to the actions row. */
    padding: () => {
      const root = tree.toJSON() as Node;
      const path = pathTo(root, 'sheet-frame');
      const frame = path?.at(-1);
      if (!frame) throw new Error('sheet frame is not rendered');
      const toActions = pathTo(frame, 'name-actions') ?? pathTo(frame, 'name-save');
      if (!toActions) throw new Error('actions are not rendered');
      return toActions
        .slice(1, -1)
        .reduce((sum, node) => sum + Number(flattenStyle(node.props.style).paddingBottom ?? 0), 0);
    },
  };
}

afterAll(settleVariants);

describe('SheetFrame', () => {
  beforeAll(() => {
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the native stack draws an Android sheet with no drag handle and
   * runs its content under the navigation bar, so the last row of a sheet sits
   * behind the system buttons.
   *
   * Expected behaviour: every sheet route renders inside one frame, which draws
   * the handle on a resizable Android sheet and pads the content clear of the
   * bottom inset.
   */

  beforeEach(() => {
    mockInsets = INSETS;
    mockWindowInsets = undefined;
  });

  afterEach(() => {
    Platform.OS = originalOS;
    setVersion(originalVersion);
  });

  vaultDescribe('SheetFrame on Android', () => {
    beforeEach(() => {
      Platform.OS = 'android';
      setVersion(35);
    });

    vaultIt('paints the sheet surface', async () => {
      await render(
        <SheetFrame name="sheets/smoothing">
          <Text>body</Text>
        </SheetFrame>
      );
      expect(frameStyle().backgroundColor).toBe(colors.surface);
    });

    vaultIt('draws the handle on a resizable sheet and pads past the navigation bar', async () => {
      await render(
        <SheetFrame name="sheets/insight">
          <Text>body</Text>
        </SheetFrame>
      );
      expect(screen.getByTestId('sheet-handle', { includeHiddenElements: true })).toBeTruthy();
      expect(frameStyle().paddingBottom).toBe(48);
      expect(screen.getByText('body')).toBeTruthy();
    });

    vaultIt('draws no handle on a sheet sized to its content, and still pads it', async () => {
      await render(
        <SheetFrame name="sheets/smoothing">
          <Text>body</Text>
        </SheetFrame>
      );
      expect(screen.queryByTestId('sheet-handle', { includeHiddenElements: true })).toBeNull();
      expect(frameStyle().paddingBottom).toBe(48);
    });

    vaultIt('draws the handle in the track colour, as a slider track is drawn', async () => {
      await render(
        <SheetFrame name="sheets/insight">
          <Text>body</Text>
        </SheetFrame>
      );
      const handle = screen.getByTestId('sheet-handle', { includeHiddenElements: true });
      expect(StyleSheet.flatten(handle.props.children.props.style).backgroundColor).toBe(
        colors.track
      );
    });

    vaultIt.each([
      ['light', colors],
      ['dark', darkColors],
    ])('draws a handle that holds 3:1 on the %s sheet surface', (_theme, palette) => {
      expect(contrastRatio(palette.track, palette.surface)).toBeGreaterThanOrEqual(3);
    });

    vaultIt('hides the handle from assistive technology, since it carries no action', async () => {
      await render(
        <SheetFrame name="sheets/field-picker">
          <Text>body</Text>
        </SheetFrame>
      );
      const handle = screen.getByTestId('sheet-handle', { includeHiddenElements: true });
      expect(handle.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(handle.props.accessibilityElementsHidden).toBe(true);
    });
  });

  vaultDescribe('SheetFrame on iOS', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
      setVersion('18.5');
    });

    vaultIt('paints the sheet surface before iOS 26', async () => {
      await render(
        <SheetFrame name="sheets/smoothing">
          <Text>body</Text>
        </SheetFrame>
      );
      expect(frameStyle().backgroundColor).toBe(colors.surface);
    });

    vaultIt(
      'paints nothing on iOS 26 and later, so the system material is the one background',
      async () => {
        setVersion('26.2');
        await render(
          <SheetFrame name="sheets/field-picker">
            <Text>body</Text>
          </SheetFrame>
        );
        expect(frameStyle().backgroundColor).toBeUndefined();
        expect(frameStyle().paddingBottom).toBe(48);
      }
    );

    vaultIt('leaves the grabber to the system and pads a resizable sheet', async () => {
      await render(
        <SheetFrame name="sheets/field-picker">
          <Text>body</Text>
        </SheetFrame>
      );
      expect(screen.queryByTestId('sheet-handle', { includeHiddenElements: true })).toBeNull();
      expect(frameStyle().paddingBottom).toBe(48);
    });

    vaultIt(
      'adds no padding to a fitted sheet, which the system already ends above the indicator',
      async () => {
        await render(
          <SheetFrame name="sheets/smoothing">
            <Text>body</Text>
          </SheetFrame>
        );
        expect(frameStyle().paddingBottom).toBe(0);
      }
    );
  });

  vaultDescribe('SheetFrame around a sheet whose root is its scroll view', () => {
    function scrollStyle() {
      return StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.style);
    }

    vaultIt.each(['18.5', '26.2'])(
      'draws no view around the scroll view on iOS %s, so the form sheet sizes it',
      async (version) => {
        Platform.OS = 'ios';
        setVersion(version);
        await render(
          <SheetFrame name="sheets/insight">
            <SheetScrollView>
              <Text>body</Text>
            </SheetScrollView>
          </SheetFrame>
        );
        expect(screen.queryByTestId('sheet-frame')).toBeNull();
        expect(sheetScrollPlacement(screen.toJSON())).toBe('root');
        expect(screen.getByText('body')).toBeTruthy();
      }
    );

    vaultIt('hands the scroll view the surface fill before iOS 26 and none after', async () => {
      Platform.OS = 'ios';
      setVersion('18.5');
      const sheet = (
        <SheetFrame name="sheets/chart-data">
          <SheetScrollView>
            <Text>body</Text>
          </SheetScrollView>
        </SheetFrame>
      );
      await render(sheet);
      expect(scrollStyle().backgroundColor).toBe(colors.surface);
      setVersion('26.2');
      await render(sheet);
      expect(scrollStyle().backgroundColor).toBeUndefined();
    });

    vaultIt('ends the scrolled content clear of the home indicator', async () => {
      Platform.OS = 'ios';
      setVersion('26.2');
      await render(
        <SheetFrame name="sheets/insight">
          <SheetScrollView>
            <Text>body</Text>
          </SheetScrollView>
        </SheetFrame>
      );
      const content = screen.toJSON() as ReactTestRendererJSON;
      const rows = (content.children?.[0] as ReactTestRendererJSON).children ?? [];
      const last = rows.at(-1) as ReactTestRendererJSON;
      expect(StyleSheet.flatten(last.props.style).paddingBottom).toBe(48);
    });

    vaultIt('pads the footer rather than the list when the sheet has one', async () => {
      Platform.OS = 'ios';
      setVersion('18.5');
      await render(
        <SheetFrame name="sheets/merge-confirm">
          <SheetScrollView footer={<Text testID="footer">actions</Text>}>
            <Text>body</Text>
          </SheetScrollView>
        </SheetFrame>
      );
      expect(sheetScrollPlacement(screen.toJSON())).toBe('root');
      const footer = screen.getByTestId('footer').parent?.parent;
      expect(StyleSheet.flatten(footer?.props.style)).toEqual({
        backgroundColor: colors.surface,
        paddingBottom: 48,
      });
      const list = (screen.toJSON() as ReactTestRendererJSON[])[0];
      expect((list.children?.[0] as ReactTestRendererJSON).children).toHaveLength(1);
    });

    vaultIt('keeps the frame view and its handle on Android', async () => {
      Platform.OS = 'android';
      setVersion(35);
      await render(
        <SheetFrame name="sheets/insight">
          <SheetScrollView>
            <Text>body</Text>
          </SheetScrollView>
        </SheetFrame>
      );
      expect(frameStyle().paddingBottom).toBe(48);
      expect(screen.getByTestId('sheet-handle', { includeHiddenElements: true })).toBeTruthy();
      expect(scrollStyle().backgroundColor).toBeUndefined();
    });
  });

  vaultDescribe('sheetScreenLayout', () => {
    beforeEach(() => {
      Platform.OS = 'android';
    });

    vaultIt('frames a sheet route', async () => {
      await render(
        sheetScreenLayout({ route: { name: 'sheets/insight' }, children: <Text>body</Text> })
      );
      expect(screen.getByTestId('sheet-frame')).toBeTruthy();
      expect(screen.getByText('body')).toBeTruthy();
    });

    vaultIt('passes any other route through untouched', async () => {
      await render(sheetScreenLayout({ route: { name: 'settings' }, children: <Text>body</Text> }));
      expect(screen.queryByTestId('sheet-frame')).toBeNull();
      expect(screen.getByText('body')).toBeTruthy();
    });
  });

  vaultDescribe('SheetFrame with a sheet that reads no bottom inset', () => {
    vaultIt(
      'pads an Android sheet by the window bottom inset when the sheet reads none',
      async () => {
        Platform.OS = 'android';
        mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
        mockWindowInsets = { top: 0, bottom: 24, left: 0, right: 0 };
        await render(
          <SheetFrame name="sheets/smoothing">
            <Text>body</Text>
          </SheetFrame>
        );
        const style = StyleSheet.flatten(screen.getByTestId('sheet-frame').props.style);
        expect(style.paddingBottom).toBe(24);
      }
    );
  });
});

describe('SheetFrameKeyboard', () => {
  beforeAll(() => {
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: an Android sheet that edits a name draws Cancel and the confirm in a row at its
   * bottom. The sheet stays at its detent when the keyboard opens, so that row sits behind the
   * keyboard while the field above it is typed into.
   *
   * Expected behaviour: on Android the sheet frame pads its content by exactly the part the
   * keyboard covers, so the bottom row of actions ends at the keyboard's top, and by nothing once
   * the keyboard hides. iOS carries the actions in the title row, and the frame adds nothing.
   */

  /** A fresh registry with React Native on `os`, so modules that read the platform once see it. */

  /** A rename sheet in its frame, and the bottom padding between the frame and the actions row. */

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    jest.restoreAllMocks();
  });

  describe('SheetFrame and the keyboard', () => {
    it('lifts the Android bottom actions row to the top of the keyboard, and drops it after', async () => {
      const ui = loadFor('android');
      // Measured from under the status bar: the content spans 284 to 640 on screen.
      ui.measuredAt(260, 356);
      const { padding } = await renderRenameSheet(ui);

      expect(padding()).toBe(0);

      await ui.emit('keyboardDidShow', keyboardAt(340));

      expect(padding()).toBe(300);

      await ui.emit('keyboardDidHide');

      expect(padding()).toBe(0);

      await ui.emit('keyboardDidShow', keyboardAt(400));

      expect(padding()).toBe(240);
    });

    it('measures again once the sheet has risen to its highest detent with the keyboard', async () => {
      jest.useFakeTimers();
      try {
        const ui = loadFor('android');
        // The sheet still rests low when the keyboard opens, its content running off the screen.
        const measured = ui.measuredAt(260, 616);
        const { padding } = await renderRenameSheet(ui);

        await ui.emit('keyboardDidShow', keyboardAt(340));
        expect(padding()).toBe(560);

        measured.mockImplementation(((
          callback: (x: number, y: number, w: number, h: number) => void
        ) => callback(0, 0, 360, 616)) as never);
        await ui.rtl.act(() => jest.runOnlyPendingTimers());

        expect(padding()).toBe(300);
      } finally {
        jest.useRealTimers();
      }
    });

    vaultIt('adds nothing on iOS, where the actions sit in the title row', async () => {
      const ui = loadFor('ios');
      ui.measuredAt(260, 356);
      const { tree } = await renderRenameSheet(ui);

      await ui.emit('keyboardDidShow', keyboardAt(340));

      expect(tree.queryByTestId('name-actions')).toBeNull();
      expect(tree.getByTestId('name-save')).toBeTruthy();
      expect(ui.rn.View.prototype.measureInWindow).not.toHaveBeenCalled();
    });
  });
});
