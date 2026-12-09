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
  ActivityChartsSection,
  ActivityRoutesSection,
  ActivityZonesCard,
  ActivityDetailLoading,
  ActivityDetailReadFailed,
  ActivitySectionsSection,
  SkylineBar,
  StatDetailSheet,
} from './components';
export type { StatDetail } from './components';

export { fixtures } from '@/shared/demo/activity/activities';
export type { ApiWellness } from '@/shared/demo/activity/types';

export {
  useActivity,
  useActivityBoundsCache,
  useActivityIntervals,
  useActivitySectionHighlights,
  useActivityStreams,
  useActivityDetailStreams,
  useDetailCoordinates,
  useFeedSearch,
  useInfiniteActivities,
  useSectionOverlays,
} from './hooks';
export { useActivityDetailData } from './hooks/useActivityDetailData';

export type { ChartConfig, ChartTypeId } from './lib/chartConfig';
export { FEED_GROUPS } from './lib/feedActivityGroups';
export {
  activityEditForm,
  activityEditOf,
  isActivityEdited,
  openActivityEditSheet,
} from './lib/activityEdit';
export type { ActivityEditForm, ActivityEditSheetInput } from './lib/activityEdit';
export { feedRangeForPreset, sameFeedRange } from './lib/feedRange';
export type { FeedRange, FeedRangePreset } from './lib/feedRange';
export { useRangeActivities } from './hooks/useActivities';
export { FeedFilterChips } from './components/FeedFilterChips';
export { FeedRemoteSearch } from './components/FeedRemoteSearch';
export { shouldOfferRemoteSearch } from './lib/remoteSearch';
export { FeedFilterPanel, useFeedFilterChips } from './components/FeedFilterPanel';
export { useFeedFilterBounds } from './hooks/useFeedFilterBounds';
export { storableTimeStreams } from '@/shared/demo/activity/streams';
export { isFeedFiltered, isFeedSearch } from './lib/feedFilter';
export type { NumericRange } from './lib/feedFilter';
export { CARD_MARGIN, SECONDARY_ROW_SLOP } from './lib/cardLayout';
export {
  activityEnergyAndWeatherLabels,
  activitySecondaryStatLabels,
} from './lib/activityCardA11yLabel';
export type { FeedGroup } from './lib/feedActivityGroups';
export { groupSectionEncounters, sectionRowLabels } from './lib/groupSectionEncounters';
export type { DecouplingSource } from './lib/decoupling';
export type { SectionEncounterGroup } from './lib/groupSectionEncounters';
export { setVisibleRange } from './lib/previewRange';
export { createScrollHold } from './lib/feedScrollHold';
export { activityExportAvailability } from './lib/activityExportAvailability';

export type { ActivityType } from './types';

export { loadActivityDetailScreenContent } from './loadActivityDetailScreenContent';
export type { ActivityDetailScreenContentProps } from './components/ActivityDetailScreenContent';
export { activityLaneLabels } from './lib/activityLayout';
export { CHART_CONFIGS } from './lib/chartConfig';
