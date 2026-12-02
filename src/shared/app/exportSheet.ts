import { openSheet } from './sheetRequest';

/** What a route's or section's export sheet is opened for. */
export interface ExportSheetInput {
  subject: 'section' | 'route';
  /** The section's id, or the route's group id. */
  id: string;
  /** The sport the card was on, the engine's choice when absent. */
  sport?: string | undefined;
}

/** Opens the export sheet over the card that asked for it. */
export function openExportSheet(input: ExportSheetInput): void {
  void openSheet<ExportSheetInput, never>('sheets/export', input);
}
