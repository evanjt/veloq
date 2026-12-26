/**
 * What a module that must not load the Home components needs: reading and
 * refreshing the planned workouts, telling which of them an activity has answered,
 * and scheduling a widget snapshot.
 * `scripts/lint-feature-imports.mjs` counts an import of it as a barrel import.
 */
export {
  isAnsweredWorkout,
  readPlannedWorkouts,
  refreshPlannedWorkouts,
} from './lib/calendarEvents';
export { isAnsweredLine, isDoableLine } from './lib/todayPlanLines';
export { scheduleWidgetSnapshot } from './lib/widgetBridge';
