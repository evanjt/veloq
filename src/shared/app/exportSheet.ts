import { openSheet } from './sheetRequest';

/** What an export sheet is opened for: a route or section line, or one activity. */
export type ExportSheetInput =
  | {
      subject: 'section' | 'route';
      /** The section's id, or the route's group id. */
      id: string;
      /** The sport the card was on, the engine's choice when absent. */
      sport?: string | undefined;
    }
  | {
      subject: 'activity';
      id: string;
      /** The activity holds a GPS track, which GPX needs. */
      hasTrack: boolean;
      /** The activity holds timed samples, which FIT is written from. */
      hasSamples: boolean;
    };

/** Opens the export sheet over the card that asked for it. */
export function openExportSheet(input: ExportSheetInput): void {
  void openSheet<ExportSheetInput, never>('sheets/export', input);
}
