import type { FfiLayoutBlock } from 'veloqrs';
import { openSheet } from './sheetRequest';

/** What the layout editor sheet is opened for. */
export interface LayoutSheetInput {
  /** The screen's name in the engine's layout registry. */
  screen: string;
  /** The sheet's title. */
  title: string;
  /** The screen's blocks in the order it draws them, hidden ones included. */
  blocks: readonly FfiLayoutBlock[];
  /** What each block is called, by id, in the athlete's language. */
  labels: Readonly<Record<string, string>>;
  /** Whether the athlete sets the order too. Off, the editor offers the switches alone. */
  reorder?: boolean | undefined;
}

/** Opens the layout editor over the screen that asked for it; resolves true when the layout changed. */
export async function openLayoutSheet(input: LayoutSheetInput): Promise<boolean> {
  const result = await openSheet<LayoutSheetInput, true>('sheets/edit-layout', input);
  return result.kind === 'selected';
}
