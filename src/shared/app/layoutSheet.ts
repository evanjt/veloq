import { settings, type FfiLayoutChoice } from 'veloqrs';
import type { LayoutSheetInput } from './sheetInputs';
import { openSheet } from './sheetRequest';

export type { LayoutSheetInput };

/** Stores a screen's arrangement. The engine refuses a write it cannot keep by throwing. */
export function saveScreenLayout(screen: string, blocks: FfiLayoutChoice[]): void {
  settings.setScreenLayout(screen, blocks);
}

/** Drops a screen's stored arrangement, so the screen returns to the engine's default. */
export function resetScreenLayout(screen: string): void {
  settings.resetScreenLayout(screen);
}

/** Opens the layout editor over the screen that asked for it; resolves true when the layout changed. */
export async function openLayoutSheet(input: LayoutSheetInput): Promise<boolean> {
  const result = await openSheet('sheets/edit-layout', input);
  return result.kind === 'selected';
}
