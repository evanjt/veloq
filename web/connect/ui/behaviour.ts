// The keyboard, timing and storage rules the kit's overlays and panes share, kept as
// plain functions so each is tested without a browser.

export const TOOLTIP_DELAY_MS = 400;
export const TOAST_LIFETIME_MS = 6000;
/** A toast that offers an undo stays longer, so the button can be reached. */
export const UNDO_TOAST_LIFETIME_MS = 10_000;

/** The item a key moves a list to; null when the key is not a movement. */
export function stepIndex(
  key: string,
  current: number,
  count: number,
  vertical = true
): number | null {
  if (count === 0) return null;
  const next = vertical ? 'ArrowDown' : 'ArrowRight';
  const previous = vertical ? 'ArrowUp' : 'ArrowLeft';
  if (key === next) return (current + 1) % count;
  if (key === previous) return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export type ToastEntry = { id: number; message: string; undo?: { label: string; run: () => void } };

/** How long a toast stays when nothing holds it. */
export const toastLifetime = (toast: ToastEntry): number =>
  toast.undo ? UNDO_TOAST_LIFETIME_MS : TOAST_LIFETIME_MS;

export type PaneStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function clampWidth(width: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(width)));
}

export function loadWidth(
  storage: PaneStorage | null,
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  try {
    const raw = storage?.getItem(key);
    if (raw == null) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? clampWidth(value, min, max) : fallback;
  } catch {
    return fallback;
  }
}

export function saveWidth(storage: PaneStorage | null, key: string, width: number | null): void {
  try {
    if (width === null) storage?.removeItem(key);
    else storage?.setItem(key, String(width));
  } catch {
    // Storage can be full or blocked; the width then lasts for the page only.
  }
}

export function browserStorage(): PaneStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The width a drag reaches: where it began plus how far the pointer has moved. */
export function draggedWidth(
  start: number,
  startX: number,
  x: number,
  min: number,
  max: number
): number {
  return clampWidth(start + (x - startX), min, max);
}

/** The width a key on the divider reaches, or null for another key. */
export function dividerKey(
  key: string,
  width: number,
  step: number,
  min: number,
  max: number
): number | null {
  if (key === 'ArrowLeft') return clampWidth(width - step, min, max);
  if (key === 'ArrowRight') return clampWidth(width + step, min, max);
  if (key === 'Home') return min;
  if (key === 'End') return max;
  return null;
}
