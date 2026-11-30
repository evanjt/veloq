/**
 * Which record zips a carrier the athlete cannot browse deletes after a run.
 *
 * Such a carrier shares the athlete's account storage, so a zip a day would
 * grow it without bound. The rule keeps the newest few zips, then the newest
 * of each of the most recent weeks and of each of the most recent months, and
 * names the rest. The zip a run just wrote is never named, and a run whose
 * own write is not in the listing names nothing, so a failed write cannot cost
 * the athlete the zips that are still the only copies.
 */

import { safeGetTime } from '@/shared/format/format';

/** Newest zips kept whatever their age. */
const KEEP_RECENT = 7;
/** Recent distinct weeks that keep their newest zip. */
const KEEP_WEEKS = 8;
/** Recent distinct months that keep their newest zip. */
const KEEP_MONTHS = 12;

interface Listed {
  id: string;
  timestamp: string;
}

/** The local date of the Monday of the week an instant falls in, as a key. */
function weekKey(at: Date): string {
  const monday = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return `${monday.getFullYear()}-${monday.getMonth()}-${monday.getDate()}`;
}

function monthKey(at: Date): string {
  return `${at.getFullYear()}-${at.getMonth()}`;
}

/** The ids to delete: those outside the rule, never `writtenId`, none when it is not listed. */
export function backupsToPrune(entries: readonly Listed[], writtenId: string): string[] {
  if (!entries.some((entry) => entry.id === writtenId)) return [];

  const dated = entries
    .map((entry) => ({ id: entry.id, at: safeGetTime(new Date(entry.timestamp)) }))
    .filter((entry) => entry.at > 0)
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));

  const keep = new Set<string>([writtenId]);
  for (const entry of dated.slice(0, KEEP_RECENT)) keep.add(entry.id);

  const weeks = new Set<string>();
  const months = new Set<string>();
  for (const entry of dated) {
    const at = new Date(entry.at);
    const week = weekKey(at);
    if (!weeks.has(week) && weeks.size < KEEP_WEEKS) {
      weeks.add(week);
      keep.add(entry.id);
    }
    const month = monthKey(at);
    if (!months.has(month) && months.size < KEEP_MONTHS) {
      months.add(month);
      keep.add(entry.id);
    }
  }

  return dated.filter((entry) => !keep.has(entry.id)).map((entry) => entry.id);
}
