// One tab stop for a row of controls. The group holds the stop on one control and the arrow keys
// move it, so Tab crosses the whole row in one press. The index arithmetic is pure; the hook
// applies it to the controls the container holds at the time.

import { useEffect, type RefObject } from 'react';

/** The controls a roving group moves among. */
const ITEMS =
  'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), [role="button"]:not([aria-disabled="true"])';

/** The index a key moves to among `count` controls, or null for a key the group leaves alone. */
export function rovingNext(index: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return Math.min(index + 1, count - 1);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return Math.max(index - 1, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** True when an arrow key in a text field belongs to the caret, not to the group. */
function caretKeeps(target: HTMLElement, key: string): boolean {
  if (!(target instanceof HTMLInputElement)) return false;
  if (key === 'Home' || key === 'End') return true;
  const { selectionStart, selectionEnd, value } = target;
  if (selectionStart === null || selectionEnd === null) return false;
  if (selectionStart !== selectionEnd) return true;
  if (key === 'ArrowLeft') return selectionStart > 0;
  if (key === 'ArrowRight') return selectionStart < value.length;
  return false;
}

function itemsOf(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(ITEMS)).filter(
    (item) => item.closest('[data-roving]') === container && !item.hasAttribute('data-roving-skip')
  );
}

/** Mark one control the stop: the remembered one if it is still there, else the first. */
function settle(container: HTMLElement, remembered: { current: HTMLElement | null }) {
  const items = itemsOf(container);
  const stop =
    remembered.current && items.includes(remembered.current) ? remembered.current : items[0];
  // Written only on a change: the observer watches `tabindex`, and an equal write would wake it again.
  for (const item of items) {
    const want = item === stop ? 0 : -1;
    if (item.tabIndex !== want || !item.hasAttribute('tabindex')) item.tabIndex = want;
  }
  remembered.current = stop ?? null;
}

/**
 * Make the container's controls one tab stop with arrow-key movement. The container carries
 * `data-roving` so a nested group keeps its own controls.
 */
export function useRoving(ref: RefObject<HTMLElement | null>, enabled = true): void {
  useEffect(() => {
    const container = ref.current;
    if (!enabled) return undefined;
    // A renderer without a document hands back a stand-in node with no controls to move among.
    if (!container || typeof container.querySelectorAll !== 'function') return undefined;
    const remembered: { current: HTMLElement | null } = { current: null };
    const apply = () => settle(container, remembered);
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'tabindex'],
    });
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (itemsOf(container).includes(target)) {
        remembered.current = target;
        apply();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const items = itemsOf(container);
      const at = items.indexOf(target);
      if (at < 0 || caretKeeps(target, event.key)) return;
      const to = rovingNext(at, items.length, event.key);
      if (to === null) return;
      event.preventDefault();
      items[to]?.focus();
    };
    container.addEventListener('focusin', onFocusIn);
    container.addEventListener('keydown', onKeyDown);
    return () => {
      observer.disconnect();
      container.removeEventListener('focusin', onFocusIn);
      container.removeEventListener('keydown', onKeyDown);
    };
  }, [ref, enabled]);
}
