import type { FfiLayoutBlock, FfiSourceKind, FitSource } from 'veloqrs';

import type { Explanation } from '@/shared/ui/explanation';

// The inputs of the sheets a shared module opens, held apart from the openers so the sheet
// contract map and an opener never import each other.

/**
 * An explanation of how something works: a title and either a body whose paragraphs are split by
 * a blank line, or a structured explanation with dot keys and reading links.
 */
export type ExplainerInput =
  | { title: string; body: string; explanation?: undefined }
  | { title: string; explanation: Explanation; body?: undefined };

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
      /** The track has no stored times, so FIT says they are not downloaded yet. */
      trackWithoutTimes?: boolean;
      /** The engine holds strength sets for the activity, which JSON and CSV are written from. */
      hasSets: boolean;
      /** Where the FIT file comes from, so its row says whether it is the kept original. */
      fitSource?: FitSource | null;
      /** The source the kept original came from, so the row names where the file was recorded. */
      fitKeptFrom?: FfiSourceKind | null;
    };
