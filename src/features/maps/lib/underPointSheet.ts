import type { FfiActivitiesUnderPoint, FfiUnderPointGroup } from 'veloqrs';

/**
 * The list a tap on the heatmap opens, a sheet opened with `openSheet` and answered with the
 * id of the activity chosen. Choosing a group does not answer it: the group is handed to
 * `onGroup` so the map draws its traces behind the sheet, and `null` asks for none.
 */
export interface UnderPointInput {
  total: FfiActivitiesUnderPoint['total'];
  /** The most traces the map draws for one group. */
  traceCap: FfiActivitiesUnderPoint['traceCap'];
  groups: FfiUnderPointGroup[];
  /** Every listed activity once, newest first, as the engine orders them. */
  activities: FfiActivitiesUnderPoint['activities'];
  onGroup: (group: FfiUnderPointGroup | null) => void;
}
