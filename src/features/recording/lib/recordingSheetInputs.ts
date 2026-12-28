import type { PlanAnswer } from '@/features/recording/lib/planAnswer';
import type { ActivityType, DataFieldType } from '@/types';
import type { NearbyRouteView } from './nearbyRouteView';

/** What the activity type picker sheet is opened with. `mode` only chooses the title. */
export interface ActivityTypeSheetInput {
  selectedType: ActivityType;
  mode?: 'review' | 'recording';
}

/** What the saved-route picker sheet is opened with. */
export interface RouteOverlaySheetInput {
  activityType: ActivityType;
  selectedRouteId: string | null;
  /** The routes near the current fix, nearest first, listed above the rest */
  nearby?: NearbyRouteView[];
  /** The routes that fit the plan entry the ride was opened for, listed first. */
  fitting?: NearbyRouteView[];
}

/** What the data field picker sheet is opened with. */
export interface FieldPickerSheetInput {
  selectedField: DataFieldType | null;
  /** Fields the list leaves out, so adding a tile offers only a field not yet shown. */
  excludedFields?: readonly DataFieldType[];
}

/** What the strength set sheet is opened with: one set of the live session and the field to edit. */
export interface StrengthSetSheetInput {
  exercise: number;
  set: number;
  field: 'weight' | 'reps' | 'time';
  /**
   * Ends the set instead of editing it: the sheet holds the count done locally, sends nothing and
   * settles with it when confirmed.
   */
  ending?: boolean;
}

/** One entry the plan sheet offers: what it answers, its name and one line of detail. */
export interface PlanEntryOption {
  answer: PlanAnswer;
  name: string;
  detail: string;
}

export interface PlanEntrySheetInput {
  /** This week's open entries, and the one the recording started from if it is answered now. */
  entries: PlanEntryOption[];
  /** What the review stands on, null when it stands on nothing. */
  selected: PlanAnswer | null;
}
