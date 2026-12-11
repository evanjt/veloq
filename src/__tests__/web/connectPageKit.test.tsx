/**
 * Scenario: the connect page's kit has resizable split panes, tabs and lists that a keyboard
 * reaches.
 *
 * Expected behaviour: a drag changes the stored pane width within its bounds and a double-click
 * clears it; a tab's choice is written to and read from the hash; arrow keys step a list.
 */

import { act } from 'react-test-renderer';

import {
  clampWidth,
  dividerKey,
  draggedWidth,
  loadWidth,
  stepIndex,
  type PaneStorage,
} from '../../../web/connect/ui/behaviour';
import { SplitPane } from '../../../web/connect/ui/SplitPane';
import { hashWithTab, tabFromHash } from '../../../web/connect/ui/Tabs';
import { createWithKit as create } from '../__shared__/connectKit';

describe('split pane width', () => {
  const memory = (initial: Record<string, string> = {}) => {
    const held = { ...initial };
    const storage: PaneStorage = {
      getItem: (k) => held[k] ?? null,
      setItem: (k, v) => void (held[k] = v),
      removeItem: (k) => void delete held[k],
    };
    return { held, storage };
  };

  it('clamps a drag to its bounds and reads a stored width back within them', () => {
    expect(draggedWidth(300, 100, 160, 200, 400)).toBe(360);
    expect(draggedWidth(300, 100, 900, 200, 400)).toBe(400);
    expect(draggedWidth(300, 100, -900, 200, 400)).toBe(200);
    expect(clampWidth(250.6, 200, 400)).toBe(251);
    const { storage } = memory({ w: '9999', bad: 'wide' });
    expect(loadWidth(storage, 'w', 300, 200, 400)).toBe(400);
    expect(loadWidth(storage, 'bad', 300, 200, 400)).toBe(300);
    expect(loadWidth(storage, 'none', 300, 200, 400)).toBe(300);
    expect(loadWidth(null, 'w', 300, 200, 400)).toBe(300);
  });

  vaultIt('steps with the arrow keys and ends at the bounds', () => {
    expect(dividerKey('ArrowRight', 300, 16, 200, 400)).toBe(316);
    expect(dividerKey('ArrowLeft', 205, 16, 200, 400)).toBe(200);
    expect(dividerKey('End', 300, 16, 200, 400)).toBe(400);
    expect(dividerKey('a', 300, 16, 200, 400)).toBeNull();
  });

  it('keeps the dragged width in storage and clears it on a double-click', () => {
    const { held, storage } = memory({ split: '320' });
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <SplitPane
          label="Resize"
          storageKey="split"
          defaultRem={18.75}
          minRem={12.5}
          maxRem={25}
          first="a"
          second="b"
          storage={storage}
        />
      );
    });
    const divider = () => tree.root.findByProps({ role: 'separator' });
    expect(divider().props['aria-valuenow']).toBe(320);
    act(() => divider().props.onPointerDown({ clientX: 100, pointerId: 1, currentTarget: {} }));
    act(() => divider().props.onPointerMove({ clientX: 140 }));
    act(() => divider().props.onPointerUp({ clientX: 140 }));
    expect(held.split).toBe('360');
    expect(divider().props['aria-valuenow']).toBe(360);
    act(() => divider().props.onDoubleClick());
    expect(held.split).toBeUndefined();
    expect(divider().props['aria-valuenow']).toBe(300);
  });
});

describe('keyboard steps', () => {
  vaultIt('wraps menu and tab movement and jumps to the ends', () => {
    expect(stepIndex('ArrowDown', 2, 3)).toBe(0);
    expect(stepIndex('ArrowUp', 0, 3)).toBe(2);
    expect(stepIndex('ArrowRight', 0, 3, false)).toBe(1);
    expect(stepIndex('ArrowDown', 0, 3, false)).toBeNull();
    expect(stepIndex('End', 0, 3)).toBe(2);
    expect(stepIndex('Home', 2, 3)).toBe(0);
    expect(stepIndex('ArrowDown', 0, 0)).toBeNull();
  });

  it('keeps the chosen tab in the hash and falls back to the first for an unknown one', () => {
    const ids = ['summary', 'laps'];
    expect(tabFromHash('#/activity/7?tab=laps', 'tab', ids)).toBe('laps');
    expect(tabFromHash('#/activity/7?tab=nope', 'tab', ids)).toBe('summary');
    expect(tabFromHash('#/activity/7', 'tab', ids)).toBe('summary');
    expect(hashWithTab('#/activity/7?x=1', 'tab', 'laps')).toBe('#/activity/7?x=1&tab=laps');
    expect(hashWithTab('#/activity/7?tab=laps', 'tab', 'summary')).toBe('#/activity/7?tab=summary');
  });
});
