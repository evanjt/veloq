import {
  FfiPlanOwner,
  FfiPlanTargetMeasure,
  FfiWeekPlanCommand,
  FfiWeekPlanKind,
  type FfiPlanWeekEntry,
  type FfiPlanWeekTarget,
  type FfiWeekPlanDraft,
} from 'veloqrs';

/** What the head's Target cell reads: a figure for one time target over every sport, else a count. */
type TargetCell =
  { kind: 'absent' } | { kind: 'time'; seconds: number } | { kind: 'count'; count: number };

export function targetCell(targets: readonly FfiPlanWeekTarget[]): TargetCell {
  const [only] = targets;
  if (!only) return { kind: 'absent' };
  if (targets.length === 1 && only.measure === FfiPlanTargetMeasure.Time && only.sport === '') {
    return { kind: 'time', seconds: only.target };
  }
  return { kind: 'count', count: targets.length };
}

/** The sheet's own note: the athlete's week note, which a week has one of. */
export function ownWeekNote(notes: readonly FfiPlanWeekEntry[]): FfiPlanWeekEntry | undefined {
  return notes.find((n) => n.owner === FfiPlanOwner.Athlete && n.line != null);
}

/** The week's notes the source sent, listed beside the athlete's and named. */
export function receivedWeekNotes(notes: readonly FfiPlanWeekEntry[]): FfiPlanWeekEntry[] {
  return notes.filter((n) => n.owner !== FfiPlanOwner.Athlete);
}

/** What the Plan sheet for a week opens with. */
export interface PlanWeekSheetInput {
  week: string;
  note: string;
  noteId?: string | undefined;
  receivedNotes: FfiPlanWeekEntry[];
  targets: FfiPlanWeekTarget[];
}

/** A target the athlete is editing: its row, or a new one with no `key`. */
export interface TargetRow {
  key: string | null;
  sport: string;
  measure: FfiPlanTargetMeasure;
  target: number;
}

function figureOf(row: Pick<TargetRow, 'measure' | 'target'>): Partial<FfiWeekPlanDraft> {
  switch (row.measure) {
    case FfiPlanTargetMeasure.Time:
      return { plannedSeconds: row.target };
    case FfiPlanTargetMeasure.Distance:
      return { plannedMetres: row.target };
    default:
      return { targetLoad: row.target };
  }
}

/**
 * The writes that take the sheet's note and targets from what the week held to what the sheet
 * shows. A second note edits the first in the engine, so a note is always an Add. A target whose
 * figure is unchanged writes nothing.
 */
export function weekCommands(
  week: string,
  held: { note: string; noteId?: string | undefined; targets: readonly FfiPlanWeekTarget[] },
  next: { note: string; targets: readonly TargetRow[] }
): FfiWeekPlanCommand[] {
  const commands: FfiWeekPlanCommand[] = [];
  const text = next.note.trim();
  if (text !== held.note.trim() && text === '' && held.noteId != null) {
    commands.push(FfiWeekPlanCommand.Remove.new({ id: held.noteId }) as never);
  } else if (text !== held.note.trim() && text !== '') {
    commands.push(
      FfiWeekPlanCommand.Add.new({
        draft: { week, sport: '', text, kind: FfiWeekPlanKind.Note },
      }) as never
    );
  }
  const own = held.targets.filter((t) => t.owner === FfiPlanOwner.Athlete);
  const kept = new Set(next.targets.map((row) => row.key));
  for (const target of own) {
    if (!kept.has(target.key)) {
      commands.push(FfiWeekPlanCommand.Remove.new({ id: target.key }) as never);
    }
  }
  for (const row of next.targets) {
    const draft: FfiWeekPlanDraft = {
      week,
      sport: row.sport,
      text: '',
      kind: FfiWeekPlanKind.Target,
      ...figureOf(row),
    };
    if (row.key == null) {
      commands.push(FfiWeekPlanCommand.Add.new({ draft }) as never);
      continue;
    }
    const was = own.find((t) => t.key === row.key);
    if (was && was.target !== row.target) {
      commands.push(FfiWeekPlanCommand.Edit.new({ id: row.key, draft, clear: [] }) as never);
    }
  }
  return commands;
}
