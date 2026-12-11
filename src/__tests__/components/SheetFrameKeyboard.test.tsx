/**
 * Scenario: an Android sheet that edits a name draws Cancel and the confirm in a row at its
 * bottom. The sheet stays at its detent when the keyboard opens, so that row sits behind the
 * keyboard while the field above it is typed into.
 *
 * Expected behaviour: on Android the sheet frame pads its content by exactly the part the
 * keyboard covers, so the bottom row of actions ends at the keyboard's top, and by nothing once
 * the keyboard hides. iOS carries the actions in the title row, and the frame adds nothing.
 */

import React from 'react';
import type { KeyboardEvent, StyleProp, ViewStyle } from 'react-native';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

type KeyboardListener = (event: KeyboardEvent | null) => void;

const cleanups: (() => void)[] = [];

/** A fresh registry with React Native on `os`, so modules that read the platform once see it. */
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

/** A rename sheet in its frame, and the bottom padding between the frame and the actions row. */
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
