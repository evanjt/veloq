/**
 * What the library-rebuilt warning says was lost.
 *
 * A quarantine renames a database that cannot be opened aside and starts a
 * fresh one. The engine carries over the rows a rebuild cannot re-derive, and
 * the rest of the catalogue comes back with the next sync. Only a loss of
 * something the athlete owns is worth telling them, so the warning is built
 * from the report's unread counts and says nothing when `anythingLost` is
 * false. A count of zero is left out rather than printed.
 */
import type { FfiQuarantineReport } from 'veloqrs';

import { i18n } from '@/i18n';

type QuarantineLossKey =
  | 'ridesLost'
  | 'recordings'
  | 'routeNames'
  | 'sections'
  | 'history'
  | 'pins'
  | 'intents'
  | 'details'
  | 'lifts'
  | 'files'
  | 'others'
  | 'unrefillable'
  | 'settings';

interface QuarantineLossPart {
  key: QuarantineLossKey;
  count: number;
}

function counted(count: number | undefined): number {
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * The owned rows the rebuild could not carry, files first because no sync
 * brings those back, then the athlete's own sections and what hangs on them.
 * Null when nothing owned was lost, which is when the warning is not raised.
 */
function quarantineLossParts(report: FfiQuarantineReport | null): QuarantineLossPart[] | null {
  if (!report?.anythingLost) return null;
  return [
    { key: 'ridesLost', count: counted(report.ridesLost) },
    { key: 'recordings', count: counted(report.recordingsUnread) },
    { key: 'routeNames', count: counted(report.routeNamesUnread) },
    { key: 'sections', count: counted(report.sectionsUnread) },
    { key: 'history', count: counted(report.historyUnread) },
    { key: 'pins', count: counted(report.pinsUnread) },
    { key: 'intents', count: counted(report.intentsUnread) },
    { key: 'details', count: counted(report.activityDetailsUnread) },
    { key: 'lifts', count: counted(report.liftsUnread) },
    { key: 'files', count: counted(report.filesUnread) },
    { key: 'others', count: counted(report.othersUnread) },
    { key: 'unrefillable', count: counted(report.unrefillableUnread) },
    { key: 'settings', count: report.settingsUnread === true ? 1 : 0 },
  ].filter((part): part is QuarantineLossPart => part.count > 0);
}

/** Spelled out so the unused-key guard sees each one. */
const LOST_KEY = {
  ridesLost: 'engine.quarantine.lost.ridesLost',
  recordings: 'engine.quarantine.lost.recordings',
  routeNames: 'engine.quarantine.lost.routeNames',
  sections: 'engine.quarantine.lost.sections',
  history: 'engine.quarantine.lost.history',
  pins: 'engine.quarantine.lost.pins',
  intents: 'engine.quarantine.lost.intents',
  details: 'engine.quarantine.lost.details',
  lifts: 'engine.quarantine.lost.lifts',
  files: 'engine.quarantine.lost.files',
  others: 'engine.quarantine.lost.others',
  unrefillable: 'engine.quarantine.lost.unrefillable',
  settings: 'engine.quarantine.lost.settings',
} as const satisfies Record<QuarantineLossKey, string>;

/** The loss as one phrase, or null when nothing owned was lost. */
export function quarantineLossText(report: FfiQuarantineReport | null): string | null {
  const parts = quarantineLossParts(report);
  if (!parts) return null;
  return parts
    .map((part) => i18n.t(LOST_KEY[part.key], { count: part.count }))
    .join(i18n.t('engine.quarantine.separator'));
}
