import type { ParseKeys } from 'i18next';
import type { Href } from 'expo-router';

/**
 * The names the layout editor gives a screen's blocks, by the engine's screen name and then the
 * block id. Every editor that opens a screen's layout reads its names here, so a block carries one
 * name wherever it is edited. A lane's name is not in this table: a lane is named by its chart.
 */
export const LAYOUT_BLOCK_LABEL_KEYS = {
  section: {
    performance: 'sections.performanceOverTime',
    efforts: 'sections.bestEfforts',
    efficiency: 'sections.aerobicEfficiency',
  },
  route: {
    stats: 'routeDetail.heroStats',
    directions: 'routeDetail.directionAverages',
    performance: 'sections.performanceOverTime',
    calendar: 'sections.calendarLink',
    history: 'sectionHistory.title',
    export: 'export.title',
  },
  fitness: {
    chart: 'fitnessScreen.fitnessAndFatigue',
    wellness: 'wellnessScreen.trends',
    plan: 'weekPlan.title',
    week: 'stats.thisWeek',
    calendar: 'stats.activityCalendar',
    performance: 'fitnessScreen.places.performance',
    thresholds: 'statsScreen.threshold',
    decoupling: 'stats.aerobicDecoupling',
    volume: 'fitnessScreen.volume',
    trends: 'statsScreen.trainingZones',
    season: 'stats.seasonComparison',
  },
  activity: {
    chart: 'activityDetail.tabs.charts',
    zones: 'activityDetail.zones.title',
    stats: 'activityDetail.statCards',
  },
  feed_card: {
    distance: 'activity.distance',
    duration: 'activity.stats.movingTime',
    elevation: 'sections.elevationGain',
  },
  insights: {
    section_pr: 'systemSurfaces.insightKind.sectionPr',
    section_trend: 'systemSurfaces.insightKind.sectionTrend',
    route: 'systemSurfaces.insightKind.route',
    stale_pr: 'systemSurfaces.insightKind.stalePr',
    fitness_milestone: 'systemSurfaces.insightKind.fitnessMilestone',
    period_comparison: 'systemSurfaces.insightKind.periodComparison',
    strength_progression: 'systemSurfaces.insightKind.strengthProgression',
    strength_balance: 'systemSurfaces.insightKind.strengthBalance',
    hrv_trend: 'systemSurfaces.insightKind.hrvTrend',
    efficiency_trend: 'systemSurfaces.insightKind.efficiencyTrend',
    section_changed: 'systemSurfaces.insightKind.sectionChanged',
  },
} as const satisfies Record<string, Record<string, ParseKeys>>;

/**
 * The screens whose blocks the athlete hides but does not order. The engine ranks the Insights
 * cards and draws them in its own order, so an order set here would change nothing on screen.
 */
const HIDE_ONLY_SCREENS: ReadonlySet<string> = new Set(['insights']);

/** Whether the athlete can set the order of `screen`'s blocks, or only which of them show. */
export function layoutReorders(screen: string): boolean {
  return !HIDE_ONLY_SCREENS.has(screen);
}

/** The title each screen is listed under when the athlete picks the screen to edit. */
const LAYOUT_SCREEN_TITLE_KEYS = {
  section: 'layout.screenTitle.section',
  route: 'layout.screenTitle.route',
  fitness: 'layout.screenTitle.fitness',
  activity: 'layout.screenTitle.activity',
  feed_card: 'layout.screenTitle.feed_card',
  insights: 'insights.title',
} as const satisfies Record<string, ParseKeys>;

type LabelTable = Readonly<Record<string, Readonly<Record<string, ParseKeys>>>>;

/**
 * The name of each block of `screen`, in the athlete's language, keyed by block id. `lanes` names
 * the activity's chart lanes, which the caller takes from the charts it draws. A screen the table
 * does not know names nothing, and the editor falls back to each block's id.
 */
export function layoutBlockLabels(
  screen: string,
  t: (key: ParseKeys) => string,
  lanes: Readonly<Record<string, string>> = {}
): Record<string, string> {
  const keys = (LAYOUT_BLOCK_LABEL_KEYS as LabelTable)[screen];
  if (!keys) return {};
  const labels: Record<string, string> = {};
  for (const [block, key] of Object.entries(keys)) labels[block] = t(key);
  return { ...labels, ...lanes };
}

/**
 * The title of `screen` in the athlete's language. A screen the app has no title
 * for is named by its engine name.
 */
export function layoutScreenTitle(screen: string, t: (key: ParseKeys) => string): string {
  const key = (LAYOUT_SCREEN_TITLE_KEYS as Readonly<Record<string, ParseKeys>>)[screen];
  return key ? t(key) : screen;
}

/** Whether the rows of `screen` open a page of their own from the layout editor. */
export function layoutOpensPages(screen: string): boolean {
  return layoutBlockPage(screen, '') !== null;
}

/** The pushed page a block's row opens from the layout editor, or null for a block with none. */
export function layoutBlockPage(screen: string, id: string): Href | null {
  if (screen === 'insights') return { pathname: '/insights-category', params: { category: id } };
  return null;
}
