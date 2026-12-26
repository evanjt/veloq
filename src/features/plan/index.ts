/**
 * What the rest of the tree takes from the plan, by name. The Plan screen is not here: its route
 * names it, and the barrel stays light, since the backup and the library wipe read it.
 */
import type { FfiWeekPlanCommand } from 'veloqrs';
import type { PlanStandInSheetInput } from './lib/standIn';
import type { PlanWeekSheetInput } from './lib/weekTargets';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/plan-share': { input: { first: string; today: string }; result: never };
    'sheets/plan-weeks': {
      input: { mode: 'move' | 'copy'; weeks: readonly string[] };
      result: import('veloqrs').FfiWeekPlanCommand;
    };
    'sheets/plan-race': {
      input: import('./lib/race').PlanRaceSheetInput;
      result: import('./lib/race').PlanRaceAnswer;
    };
    'sheets/plan-file': {
      input: import('./lib/workoutFile').PlanFileSheetInput;
      result: import('./lib/workoutFile').PlanFileAnswer;
    };
    'sheets/plan-use': {
      input: import('./screens/PlanUseSheet').PlanUseSheetInput;
      result: import('veloqrs').FfiWeekPlanCommand;
    };
  }
}

export { clearLastChange, getLastChange, setLastChange } from './lib/lastChange';
export type { PlanWeekSheetInput } from './lib/weekTargets';
export {
  notSameCommand,
  originalCommand,
  sameCommand,
  eventDeleteCommand,
  standInAsksFirst,
  standInGoesThere,
  standInHideCommand,
} from './lib/standIn';

/** The sheet route the Plan screen opens for a week's note and targets. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/plan-week': { input: PlanWeekSheetInput; result: FfiWeekPlanCommand[] };
    'sheets/plan-stand-in': { input: PlanStandInSheetInput; result: FfiWeekPlanCommand };
  }
}
export { daySheetActivities, daySheetEntries } from './lib/planWeek';
