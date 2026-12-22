/**
 * What the "your library was rebuilt" notice says it kept.
 *
 * A quarantine renames a database that cannot be opened aside and starts a
 * fresh one, which is the right call: the alternative is an engine that is
 * bricked on every launch. The engine carries over the rows a rebuild cannot
 * re-derive and counts them, the rides read from a file or recorded on the
 * phone among them; the rest of the catalogue is left behind because the next
 * sync refills it.
 *
 * This is only the rule for turning the report counts into a sentence. A count
 * of zero is left out rather than printed: an athlete who never pinned a
 * geometry reads "0 pins kept" as something lost.
 */
import type { FfiQuarantineReport } from 'veloqrs';

export type QuarantineNoticeKey =
  | 'ridesCarried'
  | 'sections'
  | 'history'
  | 'geometry'
  | 'pins'
  | 'intents'
  | 'recordings'
  | 'routeNames'
  | 'settings';

interface QuarantineNoticePart {
  key: QuarantineNoticeKey;
  count: number;
}

/**
 * The rides no sync brings back first, with the recordings and route names
 * that live only on this phone, then the athlete's own sections, because those
 * are what they would miss. The rest follow in the order they mean something
 * to someone reading: what happened to those sections, then the geometry
 * behind them, then the pins on it, then the corridors they removed, and the
 * export and backup choices last.
 */
const ORDER: QuarantineNoticeKey[] = [
  'ridesCarried',
  'recordings',
  'routeNames',
  'sections',
  'history',
  'geometry',
  'pins',
  'intents',
  'settings',
];

/**
 * The parts of the notice, or null when there was no quarantine. A rebuild
 * that rescued nothing answers an empty list: the notice still says what
 * happened, since the athlete who lost the most is the one who most needs
 * telling, and only the kept line is left out.
 */
export function quarantineNoticeParts(
  report: FfiQuarantineReport | null
): QuarantineNoticePart[] | null {
  if (!report) return null;
  const counts: Partial<Record<QuarantineNoticeKey, number>> = report;
  return ORDER.map((key) => ({ key, count: counted(counts[key]) })).filter(
    (part) => part.count > 0
  );
}

function counted(count: number | undefined): number {
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * The rides read from a file that kept neither their rows nor their original,
 * zero when there was no quarantine. The engine has let go of their files, so
 * importing them again brings them back, which is what the notice says.
 */
export function quarantineRidesLost(report: FfiQuarantineReport | null): number {
  return counted(report?.ridesLost);
}

/**
 * Whether the old file's settings table could not be read, so the export home
 * radius and the backup switches may need setting again. Read on its own, not
 * as a count: the choices that were carried are already named in the kept
 * list, and an unread table is the case where the athlete has to act.
 */
export function quarantineSettingsUnread(report: FfiQuarantineReport | null): boolean {
  return report?.settingsUnread === true;
}
