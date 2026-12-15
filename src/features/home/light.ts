/**
 * What a module that must not load the Home components needs: reading and
 * refreshing the planned workouts, and scheduling a widget snapshot.
 * `scripts/lint-feature-imports.mjs` counts an import of it as a barrel import.
 */
export { readPlannedWorkouts, refreshPlannedWorkouts } from './lib/calendarEvents';
export { scheduleWidgetSnapshot } from './lib/widgetBridge';
