/**
 * The sports an athlete can give a week plan line, in the order the phone offers them. The phone's
 * line sheet and Connect's calendar both choose from this list, so a line a page writes is one the
 * other offers. A line already holding another sport keeps it, shown ahead of this list.
 */
export const PLAN_LINE_SPORTS = [
  'Ride',
  'Run',
  'Swim',
  'WeightTraining',
  'Walk',
  'Workout',
] as const;
