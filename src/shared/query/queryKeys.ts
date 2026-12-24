/**
 * Centralized query key factory for TanStack Query.
 *
 * Usage:
 *   queryKey: queryKeys.activities.detail(id)
 *   invalidateQueries({ queryKey: queryKeys.activities.infinite.all })
 *
 * Partial key matching: queryKeys.activities.infinite.all (['activities-infinite'])
 * matches every feed window when used with invalidateQueries/resetQueries.
 */

export const queryKeys = {
  activities: {
    libraryLabels: ['activities-library-labels'] as const,
    infinite: {
      all: ['activities-infinite'] as const,
      byAthlete: (athleteId: string) => ['activities-infinite', athleteId] as const,
    },
    range: {
      all: ['activities-range'] as const,
      byRange: (athleteId: string, oldest: string, newest: string) =>
        ['activities-range', athleteId, oldest, newest] as const,
    },
    search: {
      all: ['activities-search'] as const,
      byFilter: (
        athleteId: string,
        needle: string,
        groups: readonly string[],
        range: { oldest: string; newest: string } | null,
        bounds: object = {}
      ) =>
        [
          'activities-search',
          athleteId,
          needle,
          groups,
          range?.oldest,
          range?.newest,
          bounds,
        ] as const,
    },
    filterBounds: ['activities-filter-bounds'] as const,
    dateSpan: ['activities-date-span'] as const,
    detail: (id: string) => ['activity', id] as const,
    streams: (id: string) => ['activity-streams-v3', id] as const,
    intervals: (id: string) => ['activity-intervals', id] as const,
    mapPreview: (activityId: string) => ['map-preview-streams', activityId] as const,
    previewTrack: (activityId: string) => ['activity-preview-track', activityId] as const,
  },

  strength: {
    all: ['strength'] as const,
    exerciseSets: (activityId: string) => ['strength', 'exercise-sets', activityId] as const,
    exerciseDetail: (category: number, name: number | undefined) =>
      ['strength', 'exercise-detail', category, name ?? null] as const,
    muscleGroups: (activityId: string) => ['strength', 'muscle-groups', activityId] as const,
    // The whole strength tab, keyed on the period and the window's end: nothing
    // it draws depends on which muscle is selected, so one entry serves a drag
    // across the diagram, and the window slides with the day.
    screenData: (period: string, weekCount: number, endTs: number) =>
      ['strength', 'screen-data', period, weekCount, endTs] as const,
  },

  wellness: {
    all: ['wellness'] as const,
    // The window slides with today's date, so the dates are part of identity.
    byRange: (range: string, oldest: string, newest: string) =>
      ['wellness', range, oldest, newest] as const,
    byDate: (date: string | undefined) => ['wellness', 'date', date] as const,
    latestDate: ['wellness', 'latestDate'] as const,
  },

  charts: {
    powerCurve: {
      all: ['powerCurve'] as const,
      bySport: (sport: string, days: number) => ['powerCurve', sport, days] as const,
    },
    paceCurve: {
      all: ['paceCurve'] as const,
      bySport: (sport: string, days: number, gap: boolean) =>
        ['paceCurve', sport, days, gap] as const,
    },
    bestEfforts: {
      all: ['bestEfforts'] as const,
      byDays: (days: number) => ['bestEfforts', days] as const,
    },
  },

  sections: {
    all: ['sections'] as const,
    custom: ['sections', 'custom'] as const,
  },

  profile: {
    athlete: ['athlete'] as const,
    fields: ['profileFields'] as const,
  },

  experimentalExamples: ['experimentalExamples'] as const,
  thresholdsScreen: ['thresholdsScreen'] as const,
  thresholdHistory: ['thresholdHistory'] as const,

  calendar: {
    oldestDate: ['oldestActivityDate'] as const,
    eventsAll: ['calendar-events'] as const,
    events: (today: string) => ['calendar-events', today] as const,
    todayPlanLinesAll: ['week-plan-today'] as const,
    todayPlanLines: (today: string) => ['week-plan-today', today] as const,
  },
} as const;

/**
 * The athlete-data keys that every refresh invalidates: the feed's pull, the
 * fitness pull and the post-sync refresh. Each caller adds the keys only it holds.
 */
export const athleteDataKeys = [
  queryKeys.charts.powerCurve.all,
  queryKeys.charts.paceCurve.all,
  queryKeys.charts.bestEfforts.all,
] as const;
