import { act } from 'react-test-renderer';
import {
  clampWidth,
  dividerKey,
  draggedWidth,
  loadWidth,
  stepIndex,
  type PaneStorage,
  toastLifetime,
  TOAST_LIFETIME_MS,
  UNDO_TOAST_LIFETIME_MS,
} from '../../../web/connect/ui/behaviour';
import { SplitPane } from '../../../web/connect/ui/SplitPane';
import { hashWithTab, tabFromHash } from '../../../web/connect/ui/Tabs';
import { createWithKit as create } from '../__shared__/connectKit';
import {
  escapeAction,
  liftWrites,
  mergeUndoWrites,
  shownBounds,
} from '../../../web/connect/sectionBounds';

describe('connectPageKit', () => {
  /**
   * Scenario: the connect page's kit has resizable split panes, tabs and lists that a keyboard
   * reaches.
   *
   * Expected behaviour: a drag changes the stored pane width within its bounds and a double-click
   * clears it; a tab's choice is written to and read from the hash; arrow keys step a list.
   */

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
      expect(hashWithTab('#/activity/7?tab=laps', 'tab', 'summary')).toBe(
        '#/activity/7?tab=summary'
      );
    });
  });
});

describe('connectSectionEditUndo', () => {
  /**
   * Scenario: a section edit on the connect site raises a toast with an undo.
   *
   * Expected behaviour: a toast with an undo lives 10 s and one without 6 s, lifting a section on or off sends the
   * opposite flag as its undo, a merge's undo puts back both sections, and a dirty bounds draft
   * asks before Escape discards it.
   */

  describe('toast lifetime', () => {
    it('keeps a toast with an undo for 10 s and one without for 6 s', () => {
      expect(UNDO_TOAST_LIFETIME_MS).toBe(10_000);
      expect(toastLifetime({ id: 1, message: 'a' })).toBe(TOAST_LIFETIME_MS);
      expect(toastLifetime({ id: 1, message: 'a', undo: { label: 'Undo', run: jest.fn() } })).toBe(
        UNDO_TOAST_LIFETIME_MS
      );
    });
  });

  describe('liftWrites', () => {
    it('sends the flag asked for and the opposite flag as its undo', () => {
      expect(liftWrites('s1', true)).toEqual({
        writes: [{ method: 'section.setLift', params: { id: 's1', isLift: true } }],
        undo: [{ method: 'section.setLift', params: { id: 's1', isLift: false } }],
      });
      expect(liftWrites('s1', false).undo).toEqual([
        { method: 'section.setLift', params: { id: 's1', isLift: true } },
      ]);
    });
  });

  describe('mergeUndoWrites', () => {
    it('restores the merged section and puts the kept one back on the line it had', () => {
      const revert = [
        { method: 'section.editBounds', params: { id: 'a', edit: 'revert', version: 2 } },
      ];
      expect(mergeUndoWrites('b', revert as never)).toEqual([
        { method: 'section.restore', params: { id: 'b' } },
        ...revert,
      ]);
    });

    vaultIt('still restores the merged section when the kept one has no readable ledger', () => {
      expect(mergeUndoWrites('b', [])).toEqual([
        { method: 'section.restore', params: { id: 'b' } },
      ]);
    });
  });

  describe('escapeAction', () => {
    it('closes a draft that changed nothing and asks about one that did', () => {
      expect(escapeAction(false)).toBe('close');
      expect(escapeAction(true)).toBe('confirm');
    });
  });

  describe('shownBounds', () => {
    const stored = { distanceMeters: 2900, avgGradePercent: 4.0 };

    it("reads the engine's stored distance and grade while the ends are where the section has them", () => {
      expect(shownBounds(true, stored, null)).toEqual({ metres: 2900, slope: 4.0 });
    });

    it("reads the engine's preview once the ends have moved", () => {
      expect(
        shownBounds(false, stored, {
          distanceMeters: 2400,
          avgGradePercent: 3.1,
          lapsRemeasured: 3,
        })
      ).toEqual({ metres: 2400, slope: 3.1 });
    });

    vaultIt(
      'shows no figure for moved ends the engine has not measured, and no grade for a line with none',
      () => {
        expect(shownBounds(false, stored, null)).toEqual({ metres: null, slope: null });
        expect(
          shownBounds(false, stored, {
            distanceMeters: 2400,
            avgGradePercent: null,
            lapsRemeasured: 0,
          })
        ).toEqual({ metres: 2400, slope: null });
      }
    );
  });
});
