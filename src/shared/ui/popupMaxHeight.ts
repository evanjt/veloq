/**
 * The tallest a floating popup or card draws before it scrolls: the window less its safe-area
 * insets and a margin at each end. A menu and a dialog share it, so neither can grow past the
 * window at a large text size.
 */

import { spacing } from '@/theme';

export function popupMaxHeight(windowHeight: number, top: number, bottom: number): number {
  return Math.max(0, windowHeight - top - bottom - 2 * spacing.md);
}
