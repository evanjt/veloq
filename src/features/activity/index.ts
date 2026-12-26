import type { ActivityEditSheetInput } from '@/features/activity/lib/activityEdit';
import type { ActivityLabelsSheetInput } from '@/features/activity/lib/activityLabels';
import type { StatDetail } from '@/features/activity/components/stats/types';
import type { DayActivitiesInput } from '@/features/activity/lib/dayActivitiesSheet';

/**
 * What the rest of the tree takes from this feature, by name. A star export
 * would hide a collision between two modules exporting the same identifier and
 * would leave the layering lint nothing to count.
 *
 * Each line names the sub-barrel rather than the file under it, so a test that
 * mocks `@/features/activity/components` still intercepts what the outside tree
 * takes through here.
 *
 * `activityUtils` and `activityMetrics` are not here. It is pure helpers over an activity's type, no
 * feature state and no component, and every feature reads it: leaving it inside
 * this barrel made maps import the whole activity feature to colour an icon,
 * and `ActivityCard` read back into the maps barrel while it was still being
 * built. It lives at `@/shared/activity/activityUtils` for that reason.
 *
 * `./demo` is not among them. It re-exports `getWellness` from the fitness
 * feature, whose demo module reads the activity fixtures back, and the demo
 * seeder needs those fixtures before any native module exists. `fixtures` and
 * `ApiWellness` come off their own leaves instead.
 */

export {
  ActivityCard,
  ActivityCardContextMenu,
  ActivityZonesCard,
  ActivityDetailLoading,
  SkylineBar,
  StatDetailSheet,
} from './components';
export type { StatDetail } from './components';

export {
  useActivityBoundsCache,
  useActivitySectionHighlights,
  useFeedSearch,
  useInfiniteActivities,
} from './hooks';

export type { ChartConfig, ChartTypeId } from './lib/chartConfig';
export {
  activityEditChangeLine,
  activityEditForm,
  activityEditOf,
  activityEditSourceForm,
  changedActivityEditFields,
  isActivityEdited,
  saveActivityEdit,
} from './lib/activityEdit';
export type { ActivityEditSheetInput } from './lib/activityEdit';
export type { FeedRange } from './lib/feedRange';
export { useRangeActivities } from './hooks/useActivities';
export { FeedRemoteSearch } from './components/FeedRemoteSearch';
export { shouldOfferRemoteSearch } from './lib/remoteSearch';
export { FeedFilterPanel, useFeedFilterChips } from './components/FeedFilterPanel';
export { FilterSliders } from './components/FilterSliders';
export type { FilterSliderKind, FilterSliderSpan } from './components/FilterSliders';
export { useFeedFilterBounds } from './hooks/useFeedFilterBounds';
export { useLibraryLabels, refreshLibraryLabels } from './hooks/useLibraryLabels';
export { storableTimeStreams } from '@/shared/demo/activity/streams';
export {
  clampNumericRange,
  climbBoundsOf,
  importRunFromParam,
  isFeedFiltered,
  isFeedSearch,
  measureBounds,
  toggleFeedLabel,
} from './lib/feedFilter';
export type { NumericRange } from './lib/feedFilter';
export { CARD_HEIGHT, CARD_MARGIN, SECONDARY_ROW_SLOP } from './lib/cardLayout';
export {
  activityEnergyAndWeatherLabels,
  activitySecondaryStatLabels,
} from './lib/activityCardA11yLabel';
export { useCardSourceName } from './components/ActivityProvenance';
export type { FeedGroup } from './lib/feedActivityGroups';
export type { DecouplingSource } from './lib/decoupling';
export { setVisibleRange } from './lib/previewRange';
export { createScrollHold } from './lib/feedScrollHold';
export { activityExportAvailability } from './lib/activityExportAvailability';

export type { ActivityType } from './types';

export { loadActivityDetailScreenContent } from './loadActivityDetailScreenContent';
export type { ActivityDetailScreenContentProps } from './components/ActivityDetailScreenContent';
export {
  ACTIVITY_LAYOUT_SCREEN,
  activityLaneLabels,
  editableActivityBlocks,
} from './lib/activityLayout';
export { CHART_CONFIGS } from './lib/chartConfig';
export { applyActivityLabels, labelSheetModel } from './lib/activityLabels';
export type { ActivityLabelsSheetInput } from './lib/activityLabels';
export type { DayActivitiesInput } from './lib/dayActivitiesSheet';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/activity-changes': { input: { activityId: string }; result: string };
    'sheets/activity-edit': { input: ActivityEditSheetInput; result: true };
    'sheets/activity-labels': { input: ActivityLabelsSheetInput; result: true };
    'sheets/day-activities': { input: DayActivitiesInput; result: string };
    'sheets/stat-detail': { input: StatDetail; result: never };
  }
}
export { IntervalsAddsSheet } from './components/stats/IntervalsAddsSheet';
export { ActivityPlacesList } from './components/ActivityPlaces';
