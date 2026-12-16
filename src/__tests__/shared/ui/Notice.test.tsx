import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import {
  hideNotice,
  NOTICE_DEFAULT_MS,
  NOTICE_LONG_MS,
  noticeDuration,
  NoticeHost,
  raiseNotices,
  showNotice,
} from '@/shared/ui/Notice';

/**
 * Scenario: a change is saved and the app offers Undo in a snackbar, which is the only way back.
 * Expected behaviour: the notice is spoken on both platforms. While a screen reader runs, a notice
 * with an action stays until it is acted on, since the reader cannot reach the button inside a
 * few seconds; otherwise it goes after its duration. A second notice replaces the first.
 */

let screenReaderOn = false;
let announce: jest.SpyInstance;

async function advance(ms: number) {
  await act(() => jest.advanceTimersByTime(ms));
}

// The snackbar fades out over a further animation once its time is up.
async function finishHiding() {
  await advance(300);
}

async function mountHost() {
  await render(<NoticeHost />);
  // Lets the screen reader query resolve before a notice is shown.
  await act(async () => {});
}

async function show(args: Parameters<typeof showNotice>[0]) {
  let id = 0;
  await act(() => {
    id = showNotice(args);
  });
  return id;
}

describe('the app notice', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    screenReaderOn = false;
    jest
      .spyOn(AccessibilityInfo, 'isScreenReaderEnabled')
      .mockImplementation(() => Promise.resolve(screenReaderOn));
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation();
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('holds a notice with an action open while a screen reader runs', async () => {
    screenReaderOn = true;
    const undo = jest.fn();
    await mountHost();

    await show({
      message: 'Angle saved',
      action: { label: 'Undo', onPress: undo },
      duration: 4000,
    });
    await advance(5000);
    await finishHiding();

    expect(screen.getByText('Angle saved')).toBeTruthy();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Angle saved');

    await fireEvent.press(screen.getByText('Undo'));
    expect(undo).toHaveBeenCalledTimes(1);
    await finishHiding();
    expect(screen.queryByText('Angle saved')).toBeNull();
  });

  it('lets a notice with an action go after its duration without a screen reader', async () => {
    await mountHost();

    await show({
      message: 'Angle saved',
      action: { label: 'Undo', onPress: jest.fn() },
      duration: 4000,
    });
    await advance(3900);
    expect(screen.getByText('Angle saved')).toBeTruthy();

    await advance(100);
    await finishHiding();
    expect(screen.queryByText('Angle saved')).toBeNull();
    expect(announce).toHaveBeenCalledWith('Angle saved');
  });

  vaultIt('keeps a notice with an action seven seconds when no duration is named', async () => {
    await mountHost();

    await show({ message: 'Kite stowed', action: { label: 'Undo', onPress: jest.fn() } });
    await advance(6000);
    await finishHiding();
    expect(screen.getByText('Kite stowed')).toBeTruthy();

    await advance(700);
    await finishHiding();
    expect(screen.queryByText('Kite stowed')).toBeNull();
  });

  vaultIt('keeps a notice without an action four seconds when no duration is named', async () => {
    await mountHost();

    await show({ message: 'Kite stowed' });
    await advance(3600);
    await finishHiding();
    expect(screen.getByText('Kite stowed')).toBeTruthy();

    await advance(100);
    await finishHiding();
    expect(screen.queryByText('Kite stowed')).toBeNull();
  });

  vaultIt('lets a notice with no action go after its duration under a screen reader', async () => {
    screenReaderOn = true;
    await mountHost();

    await show({ message: 'Cache cleared', duration: 3000 });
    await advance(3000);
    await finishHiding();

    expect(screen.queryByText('Cache cleared')).toBeNull();
  });

  it('replaces the notice on screen and restarts the time', async () => {
    await mountHost();

    await show({ message: 'First', duration: 3000 });
    await advance(2000);
    await show({ message: 'Second', duration: 3000 });
    await advance(2000);

    expect(screen.queryByText('First')).toBeNull();
    expect(screen.getAllByTestId('notice-snackbar')).toHaveLength(1);
    expect(screen.getByText('Second')).toBeTruthy();

    await advance(1000);
    await finishHiding();
    expect(screen.queryByText('Second')).toBeNull();
  });

  it('keeps a later notice when an earlier one is hidden by id', async () => {
    await mountHost();

    const first = await show({ message: 'First', duration: 3000 });
    await show({ message: 'Second', duration: 3000 });
    await act(() => hideNotice(first));

    expect(screen.getByText('Second')).toBeTruthy();
  });

  /** The view the snackbar is placed by: the nearest one above it that sets a bottom edge. */
  function placedBottom(): number | undefined {
    let node: ReactTestInstance | null = screen.getByTestId('notice-snackbar');
    while (node) {
      const bottom = StyleSheet.flatten(node.props.style)?.bottom;
      if (typeof bottom === 'number') return bottom;
      node = node.parent;
    }
    return undefined;
  }

  /**
   * Scenario: the live strength screen draws its now bar over the foot of the screen, and a notice
   * placed on the tab bar line would cover that bar for its whole time.
   * Expected behaviour: a raised inset lifts the notice by that much, and clearing it returns the
   * notice to the line.
   */
  vaultIt(
    'sits a raised inset above the tab bar line, and returns when it is cleared',
    async () => {
      await mountHost();
      await show({ message: 'Set removed' });
      expect(placedBottom()).toBe(0);

      await act(() => raiseNotices(80));
      expect(placedBottom()).toBe(80);

      await act(() => raiseNotices(0));
      expect(placedBottom()).toBe(0);
    }
  );
});

/**
 * Scenario: a notice offers Undo, which takes longer to reach than a plain confirmation to read.
 * Expected behaviour: with no duration named, a notice with an action stays 7 seconds and one
 * without stays 4; a duration the caller names is kept either way.
 */

const undo = { label: 'Undo', onPress: () => {} };

vaultDescribe('how long a notice stays', () => {
  it('gives a notice with an action the long duration', () => {
    expect(noticeDuration({ message: 'Kite stowed', action: undo })).toBe(NOTICE_LONG_MS);
    expect(NOTICE_LONG_MS).toBe(7000);
  });

  it('gives a notice without an action the default duration', () => {
    expect(noticeDuration({ message: 'Kite stowed' })).toBe(NOTICE_DEFAULT_MS);
    expect(NOTICE_DEFAULT_MS).toBe(4000);
  });

  it('keeps a duration the caller names, with or without an action', () => {
    expect(noticeDuration({ message: 'Kite stowed', action: undo, duration: 3000 })).toBe(3000);
    expect(noticeDuration({ message: 'Kite stowed', duration: NOTICE_LONG_MS })).toBe(
      NOTICE_LONG_MS
    );
  });
});
