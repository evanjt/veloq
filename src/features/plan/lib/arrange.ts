import { FfiWeekPlanCommand, type FfiPlanWeekDay, type FfiPlanWeekEntry } from 'veloqrs';

/** The slot of an entry on any day of the week. A dated slot is its `YYYY-MM-DD`. */
export const ANY_SLOT = 'any';

/** Where an entry sits while the week is arranged: a day's date, or `ANY_SLOT`. */
export type Slot = string;

export function slotOf(day: string | null | undefined): Slot {
  return day ?? ANY_SLOT;
}

/** The slots in the order the screen draws them: the seven days, then Any day. */
export function slotsOf(days: readonly FfiPlanWeekDay[]): Slot[] {
  return [...days.slice(1), ...days.slice(0, 1)].map((d) => slotOf(d.day));
}

/** The slot an entry sat in when the week was read. */
export function originOf(base: readonly FfiPlanWeekDay[], key: string): Slot {
  const day = base.find((d) => d.entries.some((e) => e.key === key));
  return slotOf(day?.day);
}

/** Whether the athlete may drag an entry: one of their own lines the engine lets change. */
export function canArrange(entry: FfiPlanWeekEntry): boolean {
  return entry.mayChange && entry.line != null;
}

/** The slot one step up or down from `slot`, or null at an end. Any day sits below Sunday. */
export function stepSlot(slots: readonly Slot[], slot: Slot, by: -1 | 1): Slot | null {
  const at = slots.indexOf(slot);
  if (at < 0) return null;
  return slots[at + by] ?? null;
}

/** Records that `key` was put on `target`, dropping the record when it is back where it began. */
export function place(
  moved: Readonly<Record<string, Slot>>,
  key: string,
  origin: Slot,
  target: Slot
): Record<string, Slot> {
  const next = { ...moved };
  if (target === origin) delete next[key];
  else next[key] = target;
  return next;
}

interface SlotBlock {
  slot: Slot;
  y: number;
  height: number;
}

/** The slot a point `y` points of the list falls in, the nearest one when it is off the list. */
export function slotAtOffset(blocks: readonly SlotBlock[], y: number): Slot | null {
  let best: SlotBlock | null = null;
  let gap = Number.POSITIVE_INFINITY;
  for (const block of blocks) {
    const away =
      y < block.y ? block.y - y : y > block.y + block.height ? y - block.y - block.height : 0;
    if (away < gap) {
      gap = away;
      best = block;
    }
  }
  return best?.slot ?? null;
}

/** The band at each end of the list where a held drag scrolls it, in points. */
const EDGE_SCROLL_ZONE = 72;
/** The most a list scrolls in one tick of a held drag, in points. */
const EDGE_SCROLL_MAX = 16;

/**
 * The offset a held drag scrolls the list to: toward an edge the finger is in, faster the nearer
 * it is to the edge, and never past either end of the list.
 */
export function edgeScrollOffset({
  at,
  top,
  height,
  offset,
  maxOffset,
}: {
  /** The finger's height on screen, in window points. */
  at: number;
  /** The list's top and height on screen, in window points. */
  top: number;
  height: number;
  offset: number;
  maxOffset: number;
}): number {
  const fromTop = at - top;
  const fromBottom = top + height - at;
  let step = 0;
  if (fromTop < EDGE_SCROLL_ZONE) {
    step = -EDGE_SCROLL_MAX * (1 - Math.max(fromTop, 0) / EDGE_SCROLL_ZONE);
  } else if (fromBottom < EDGE_SCROLL_ZONE) {
    step = EDGE_SCROLL_MAX * (1 - Math.max(fromBottom, 0) / EDGE_SCROLL_ZONE);
  }
  return Math.min(Math.max(Math.round(offset + step), 0), Math.max(maxOffset, 0));
}

/** The entries each slot shows: those that began there and stayed, then those put there. */
export function arrangedEntries(
  base: readonly FfiPlanWeekDay[],
  moved: Readonly<Record<string, Slot>>
): Map<Slot, FfiPlanWeekEntry[]> {
  const out = new Map<Slot, FfiPlanWeekEntry[]>();
  for (const day of base) out.set(slotOf(day.day), []);
  for (const day of base) {
    for (const entry of day.entries) {
      if (moved[entry.key] == null) out.get(slotOf(day.day))?.push(entry);
    }
  }
  for (const day of base) {
    for (const entry of day.entries) {
      const to = moved[entry.key];
      if (to != null) out.get(to)?.push(entry);
    }
  }
  return out;
}

/** One move command per target slot, in the order the week reads, for the one change Done sends. */
export function arrangeCommands(
  monday: string,
  slots: readonly Slot[],
  moved: Readonly<Record<string, Slot>>
): FfiWeekPlanCommand[] {
  return slots.flatMap((slot) => {
    const ids = Object.keys(moved).filter((key) => moved[key] === slot);
    if (ids.length === 0) return [];
    return [
      FfiWeekPlanCommand.MoveTo.new({
        ids,
        week: monday,
        ...(slot === ANY_SLOT ? {} : { day: slot }),
      }) as never as FfiWeekPlanCommand,
    ];
  });
}

/**
 * The name of the first moved entry that is gone or changed in a fresh read of the week since the
 * mode opened, or null when every one stands as the athlete saw it.
 */
export function changedMeanwhile(
  base: readonly FfiPlanWeekDay[],
  fresh: readonly FfiPlanWeekDay[],
  moved: Readonly<Record<string, Slot>>
): string | null {
  const now = new Map(fresh.flatMap((d) => d.entries).map((e) => [e.key, e]));
  for (const entry of base.flatMap((d) => d.entries)) {
    if (moved[entry.key] == null) continue;
    const later = now.get(entry.key);
    if (!later || JSON.stringify(later.line) !== JSON.stringify(entry.line)) return entry.name;
  }
  return null;
}
