import type { ExportSheetInput } from './sheetInputs';
import { openSheet } from './sheetRequest';

export type { ExportSheetInput };

/** Opens the export sheet over the card that asked for it. */
export function openExportSheet(input: ExportSheetInput): void {
  void openSheet('sheets/export', input);
}
