// The edits the routes, sections and activity panes offer. One table names the
// write method and params of each, so a pane never builds a call by hand. The
// engine decides whether an edit is allowed; this carries its refusal text.

import type { ParseKeys } from 'i18next';

import { writeNotice } from './notices';
import { type Matcher, type Optimistic, type WriteOptions } from './query';
import type { ActivityEditField, ActivityEditFields } from './activityEdit';
import type { FfiLabelChange, Methods } from './schema';

export type Edit =
  | { kind: 'renameSection'; id: string; name: string; was: string }
  | { kind: 'setLift'; id: string; isLift: boolean }
  | { kind: 'accept'; id: string }
  | { kind: 'acceptMany'; ids: string[] }
  | { kind: 'setEnabled'; id: string; enabled: boolean }
  | { kind: 'setEnabledMany'; ids: string[]; enabled: boolean }
  | { kind: 'deleteSection'; id: string }
  | { kind: 'sectionPass'; id: string; activityId: string; excluded: boolean }
  | { kind: 'renameRoute'; id: string; name: string; was: string }
  | { kind: 'routePass'; id: string; activityId: string; excluded: boolean }
  | { kind: 'setReference'; id: string; activityId: string; was: string | null }
  | { kind: 'resetReference'; id: string; was: string | null }
  | { kind: 'heatmap'; activityId: string; hidden: boolean }
  | { kind: 'heatmapMany'; activityIds: string[]; hidden: boolean }
  | {
      kind: 'correctSets';
      activityId: string;
      setOrders: number[];
      category: number;
      name: number | null;
    }
  | { kind: 'revertSets'; activityId: string; setOrders: number[] }
  | { kind: 'labels'; activityIds: string[]; add: string[]; remove: string[] }
  /** `merges` is whether `to` is a label the library already holds, which the rename folds into. */
  | { kind: 'renameLabel'; from: string; to: string; merges: boolean }
  /** `count` is how many activities carry the label, which the notice names. */
  | { kind: 'removeLabel'; label: string; count?: number }
  | {
      kind: 'activityEdit';
      activityId: string;
      edit: ActivityEditFields;
      was: ActivityEditFields;
      /** The fields the write sets; the others keep what the phone holds when it runs. */
      changed: ActivityEditField[];
    };

export type Call = { method: keyof Methods; params: object };

/** The write method and params an edit is sent as. */
export function callOf(edit: Edit): Call {
  switch (edit.kind) {
    case 'renameSection':
      return { method: 'section.rename', params: { id: edit.id, name: edit.name } };
    case 'setLift':
      return { method: 'section.setLift', params: { id: edit.id, isLift: edit.isLift } };
    case 'accept':
      return { method: 'section.accept', params: { id: edit.id } };
    case 'acceptMany':
      return { method: 'section.acceptMany', params: { ids: edit.ids } };
    case 'setEnabled':
      return {
        method: edit.enabled ? 'section.enable' : 'section.disable',
        params: { id: edit.id },
      };
    case 'setEnabledMany':
      return {
        method: 'section.setEnabledMany',
        params: { ids: edit.ids, enabled: edit.enabled },
      };
    case 'deleteSection':
      return { method: 'section.delete', params: { id: edit.id } };
    case 'sectionPass':
      return {
        method: edit.excluded ? 'section.excludeActivity' : 'section.includeActivity',
        params: { id: edit.id, activityId: edit.activityId },
      };
    case 'renameRoute':
      return { method: 'route.rename', params: { id: edit.id, name: edit.name } };
    case 'routePass':
      return {
        method: edit.excluded ? 'route.excludeActivity' : 'route.includeActivity',
        params: { id: edit.id, activityId: edit.activityId },
      };
    case 'setReference':
      return {
        method: 'route.setReference',
        params: { id: edit.id, activityId: edit.activityId },
      };
    case 'resetReference':
      return { method: 'route.resetReference', params: { id: edit.id } };
    case 'heatmapMany':
      return {
        method: 'heatmap.setHiddenMany',
        params: { activityIds: edit.activityIds, hidden: edit.hidden },
      };
    case 'correctSets':
      return {
        method: 'strength.correctSets',
        params: {
          activityId: edit.activityId,
          setOrders: edit.setOrders,
          category: edit.category,
          name: edit.name,
        },
      };
    case 'revertSets':
      return {
        method: 'strength.revertSets',
        params: { activityId: edit.activityId, setOrders: edit.setOrders },
      };
    case 'labels':
      return {
        method: 'activity.setLabels',
        params: { activityIds: edit.activityIds, add: edit.add, remove: edit.remove },
      };
    case 'renameLabel':
      return { method: 'labels.rename', params: { from: edit.from, to: edit.to } };
    case 'removeLabel':
      return { method: 'labels.remove', params: { label: edit.label } };
    case 'activityEdit':
      return {
        method: 'activity.setEdit',
        params: { activityId: edit.activityId, edit: edit.edit, changed: edit.changed },
      };
    case 'heatmap':
    default:
      return {
        method: 'heatmap.setHidden',
        params: { activityId: edit.activityId, hidden: edit.hidden },
      };
  }
}

/** The reads that carry an activity's name, sport, description and effort. */
const ACTIVITY_EDIT_READS = [
  'activity.detail',
  'activity.record',
  'activity.summary',
  'activity.preview',
  'feed.page',
] as const;

/** The reads that carry a route: its list row, detail, attempts, lines, and the activities and insights that name it. */
const ROUTE_READS = [
  'routes.screen',
  'route.detail',
  'route.performance',
  'route.attempts',
  'route.history',
  'geo.routeLines',
  'geo.route',
  'geo.routeLatest',
  'activity.detail',
  'activity.preview',
  'route.standing',
  'insights.data',
] as const;

/** The reads that show a strength session's sets: its exercise sets, the activity, the exercise, the muscle, the picker's last-done and the screen. */
const STRENGTH_READS = [
  'activity.exerciseSets',
  'activity.detail',
  'strength.screen',
  'strength.exercise',
  'strength.muscle',
  'strength.lastTime',
  'strength.picker',
] as const;

/** The reads that carry a section: its list row, detail, history, lines, and the activities and insights that name it. */
const SECTION_READS = [
  'routes.screen',
  'section.detail',
  'section.performance',
  'section.history',
  'section.excluded',
  'section.standing',
  'sections.retired',
  'sections.names',
  'geo.sections',
  'geo.section',
  'geo.sectionPasses',
  'geo.sectionVersion',
  'activity.detail',
  'activity.sections',
  'insights.data',
  'insights.workoutSections',
] as const;

/** The reads that carry an activity's labels: the library's list and totals, the feed and the activity. */
const LABEL_READS = [
  'labels.list',
  'feed.labelTotals',
  'feed.page',
  'feed.totals',
  'activity.detail',
  'activity.preview',
] as const;

/**
 * The reads an edit changes. The heatmap switch changes the detail of each
 * activity it names;
 * a route edit changes the route reads, and a section edit the section reads.
 * No other screen's read is asked again.
 */
export function invalidatesOf(edit: Edit): Matcher {
  switch (edit.kind) {
    case 'labels':
    case 'renameLabel':
    case 'removeLabel':
      return LABEL_READS;
    case 'heatmap':
    case 'heatmapMany':
      return ['activity.detail'];
    case 'correctSets':
    case 'revertSets':
      return STRENGTH_READS;
    case 'activityEdit':
      return ACTIVITY_EDIT_READS;
    case 'renameRoute':
    case 'routePass':
    case 'setReference':
    case 'resetReference':
      return ROUTE_READS;
    default:
      return SECTION_READS;
  }
}

type SectionDetail = Methods['section.detail']['result'];
type RouteDetail = Methods['route.detail']['result'];
type ActivityDetail = Methods['activity.detail']['result'];

/** The activity's own detail, with the exclusion of one route or section changed. */
function membershipOptimistic(
  kind: 'route' | 'section',
  id: string,
  activityId: string,
  excluded: boolean
): Optimistic {
  return {
    method: 'activity.detail',
    args: { id: activityId },
    update: (held: ActivityDetail) => ({
      ...held,
      memberships: (held.memberships ?? []).map((member) =>
        member.kind === kind && member.id === id ? { ...member, excluded } : member
      ),
    }),
  };
}

/** An excluded pass is listed as excluded, and an included one is not. */
function passesWith(listed: readonly string[], activityId: string, excluded: boolean): string[] {
  const rest = listed.filter((id) => id !== activityId);
  return excluded ? [...rest, activityId] : rest;
}

/**
 * The detail reads an edit shows at once while the phone answers: a rename
 * changes the name, an excluded pass leaves the rows and joins the excluded
 * list, an included one leaves the excluded list. The rows an included pass
 * would return are not held, so they show once the detail is read again.
 */
function optimisticOf(edit: Edit): Optimistic[] {
  switch (edit.kind) {
    case 'renameSection':
      return [
        {
          method: 'section.detail',
          args: { id: edit.id },
          update: (held: SectionDetail) => ({
            ...held,
            section: { ...held.section, name: edit.name },
          }),
        },
      ];
    case 'sectionPass':
      return [
        {
          method: 'section.detail',
          args: { id: edit.id },
          update: (held: SectionDetail) => ({
            ...held,
            activityRows: edit.excluded
              ? held.activityRows.filter((row) => row.activityId !== edit.activityId)
              : held.activityRows,
            excludedActivityIds: passesWith(
              held.excludedActivityIds,
              edit.activityId,
              edit.excluded
            ),
          }),
        },
        membershipOptimistic('section', edit.id, edit.activityId, edit.excluded),
      ];
    case 'renameRoute':
      return [
        {
          method: 'route.detail',
          args: { id: edit.id },
          update: (held: RouteDetail) => ({
            ...held,
            group: { ...held.group, customName: edit.name },
          }),
        },
      ];
    case 'routePass':
      return [
        {
          method: 'route.detail',
          args: { id: edit.id },
          update: (held: RouteDetail) => ({
            ...held,
            // The held read has no name, date or time for a row it has not seen, so
            // a fresh exclusion lists the id until the detail is read again.
            excludedAttempts: edit.excluded
              ? [
                  ...held.excludedAttempts.filter((row) => row.activityId !== edit.activityId),
                  { activityId: edit.activityId, name: '', date: 0, movingTime: 0 },
                ]
              : held.excludedAttempts.filter((row) => row.activityId !== edit.activityId),
          }),
        },
        membershipOptimistic('route', edit.id, edit.activityId, edit.excluded),
      ];
    case 'heatmap':
      return [
        {
          method: 'activity.detail',
          args: { id: edit.activityId },
          update: (held: ActivityDetail) => ({ ...held, heatmapHidden: edit.hidden }),
        },
      ];
    default:
      return [];
  }
}

/**
 * The notice an answered edit shows and the edit that puts back what it
 * changed. Null for an edit nothing reverts, such as accepting a section.
 */
export function undoOf(edit: Edit): {
  notice: ParseKeys;
  /** What the notice's text names. */
  values?: Record<string, unknown>;
  reverse: Edit;
} | null {
  switch (edit.kind) {
    case 'renameSection':
      return {
        notice: 'connectPage.undo.renamed',
        reverse: { ...edit, name: edit.was, was: edit.name },
      };
    case 'renameRoute':
      return {
        notice: 'connectPage.undo.renamed',
        reverse: { ...edit, name: edit.was, was: edit.name },
      };
    case 'sectionPass':
      return {
        notice: edit.excluded ? 'connectPage.undo.excluded' : 'connectPage.undo.included',
        reverse: { ...edit, excluded: !edit.excluded },
      };
    case 'routePass':
      return {
        notice: edit.excluded ? 'connectPage.undo.excluded' : 'connectPage.undo.included',
        reverse: { ...edit, excluded: !edit.excluded },
      };
    case 'setReference':
      return edit.was === null
        ? null
        : {
            notice: 'connectPage.undo.reference',
            reverse: { ...edit, activityId: edit.was, was: edit.activityId },
          };
    case 'resetReference':
      return edit.was === null
        ? null
        : {
            notice: 'connectPage.undo.reference',
            reverse: { kind: 'setReference', id: edit.id, activityId: edit.was, was: null },
          };
    case 'heatmap':
    case 'heatmapMany':
      return {
        notice: edit.hidden ? 'connectPage.undo.hidden' : 'connectPage.undo.shown',
        reverse: { ...edit, hidden: !edit.hidden },
      };
    case 'activityEdit':
      return {
        notice: 'connectPage.undo.activityEdited',
        reverse: { ...edit, edit: edit.was, was: edit.edit },
      };
    case 'acceptMany':
      return { notice: 'connectPage.undo.accepted', reverse: edit };
    case 'setEnabledMany':
      return {
        notice: edit.enabled ? 'connectPage.undo.sectionsShown' : 'connectPage.undo.sectionsHidden',
        reverse: { ...edit, enabled: !edit.enabled },
      };
    case 'labels':
      return {
        notice: 'connectPage.undo.labelled',
        values: { count: edit.activityIds.length },
        reverse: { ...edit, add: edit.remove, remove: edit.add },
      };
    case 'renameLabel':
      return edit.merges
        ? null
        : {
            notice: 'connectPage.undo.labelRenamed',
            values: { from: edit.from, to: edit.to },
            reverse: { ...edit, from: edit.to, to: edit.from },
          };
    case 'removeLabel':
      return {
        notice: 'connectPage.undo.labelRemoved',
        values: { label: edit.label, count: edit.count ?? 0 },
        reverse: { kind: 'labels', activityIds: [], add: [edit.label], remove: [] },
      };
    case 'correctSets':
      return {
        notice: 'connectPage.undo.exercise',
        reverse: { kind: 'revertSets', activityId: edit.activityId, setOrders: edit.setOrders },
      };
    default:
      return null;
  }
}

/** How a Connect write is made safe: an undo that takes it back, or a confirm that names what it costs. */
export type WritePolicy = { safe: 'undo' | 'confirm'; reason: string };

/**
 * The one table of the rule for Connect writes. A write that can be taken back sends an undo and
 * asks nothing. One that cannot asks first, naming the item and what it costs. Every write in
 * `methods.json` is listed, and `check:connect-write-policy` refuses one that is not.
 */
export const WRITE_POLICY: Record<string, WritePolicy> = {
  'section.rename': { safe: 'undo', reason: 'renamed back to the old name' },
  'section.removeName': {
    safe: 'confirm',
    reason: 'the name is gone for good, and no other write brings it back',
  },
  'section.setLift': { safe: 'undo', reason: 'set back to the old value' },
  'section.accept': { safe: 'undo', reason: 'section.unaccept returns it to suggested' },
  'section.acceptMany': { safe: 'undo', reason: 'section.unaccept returns them to suggested' },
  'section.acceptAll': { safe: 'undo', reason: 'section.unaccept returns them to suggested' },
  'section.unaccept': { safe: 'undo', reason: 'section.accept returns them to accepted' },
  'section.enable': { safe: 'undo', reason: 'section.disable turns it off again' },
  'section.disable': { safe: 'undo', reason: 'section.enable turns it on again' },
  'section.setEnabledMany': { safe: 'undo', reason: 'the opposite switch is sent' },
  'section.delete': {
    safe: 'undo',
    reason: 'retires the section and section.restore brings it back',
  },
  'section.excludeActivity': { safe: 'undo', reason: 'section.includeActivity counts it again' },
  'section.includeActivity': {
    safe: 'undo',
    reason: 'section.excludeActivity leaves it out again',
  },
  'section.excludeLap': { safe: 'undo', reason: 'section.includeLap counts it again' },
  'section.includeLap': { safe: 'undo', reason: 'section.excludeLap leaves it out again' },
  'section.editBounds': { safe: 'undo', reason: 'the engine answers the edit that reverts it' },
  'section.create': {
    safe: 'undo',
    reason: 'the athlete retires it with section.delete, which section.restore reverses',
  },
  'section.merge': {
    safe: 'undo',
    reason: 'section.restore brings the merged-away section back from its ledger',
  },
  'section.restore': { safe: 'undo', reason: 'section.delete retires it again' },
  'route.rename': { safe: 'undo', reason: 'renamed back to the old name' },
  'route.excludeActivity': { safe: 'undo', reason: 'route.includeActivity counts it again' },
  'route.includeActivity': { safe: 'undo', reason: 'route.excludeActivity leaves it out again' },
  'route.setReference': { safe: 'undo', reason: 'set back to the previous reference' },
  'route.resetReference': { safe: 'undo', reason: 'set back to the previous reference' },
  'heatmap.setHidden': { safe: 'undo', reason: 'the opposite switch is sent' },
  'heatmap.setHiddenMany': { safe: 'undo', reason: 'the opposite switch is sent' },
  'activity.setEdit': { safe: 'undo', reason: 'the edit the activity held before is sent again' },
  'activity.readyMany': {
    safe: 'undo',
    reason: 'activity.stopReadyMany ends it, and it only reads from the source',
  },
  'activity.stopReadyMany': {
    safe: 'undo',
    reason: 'activity.readyMany starts it again over the same list',
  },
  'jobs.command': {
    safe: 'confirm',
    reason:
      'cancelling a backup or a section run throws its work away, so the page asks first; pause and resume are each other, and a run now is asked for again',
  },
  'detection.setEnabled': {
    safe: 'undo',
    reason: 'one switch the athlete sends back, and the pane offers the Undo',
  },
  'detection.setStrictness': {
    safe: 'confirm',
    reason: 'a change recuts every section and route, which no undo takes back',
  },
  'detection.setSectionConfig': {
    safe: 'confirm',
    reason: 'a change recuts every section and route, which no undo takes back',
  },
  'detection.previewStart': {
    safe: 'undo',
    reason: 'it stores nothing, and detection.previewCancel stops the run',
  },
  'detection.previewCancel': {
    safe: 'undo',
    reason: 'it stores nothing, and detection.previewStart runs the preview again',
  },
  'calendar.fetchWindow': {
    safe: 'undo',
    reason: 'the same days are fetched again from the source, which holds the events',
  },
  'calendar.weekAdd': { safe: 'undo', reason: 'calendar.weekRemove takes the added line off' },
  'calendar.weekEdit': {
    safe: 'undo',
    reason: 'the engine answers the line as it stood, and calendar.weekEdit writes it back',
  },
  'calendar.weekMove': { safe: 'undo', reason: 'calendar.weekMove moves it back by as many days' },
  'calendar.weekRemove': {
    safe: 'confirm',
    reason: 'the line is gone, and a line added again does not keep the activity recorded from it',
  },
  'calendar.weekFillAccept': {
    safe: 'undo',
    reason: 'calendar.weekRemove takes off each line the fill added, after a preview lists them',
  },
  'settings.set': { safe: 'undo', reason: 'a setting is one value the athlete can set back' },
  'strength.importSession': {
    safe: 'confirm',
    reason: 'the athlete reads what the file holds, chooses what it becomes and confirms',
  },
  'strength.saveWorkout': {
    safe: 'undo',
    reason: 'a saved workout is edited or deleted with its own undo',
  },
  'strength.renameWorkout': { safe: 'undo', reason: 'renamed back to the old name' },
  'strength.deleteWorkout': {
    safe: 'confirm',
    reason:
      'the undo is rebuilt in the browser and ends with the notice, so the dialog names the workout',
  },
  'strength.restoreWorkout': { safe: 'undo', reason: 'strength.deleteWorkout removes it again' },
  'strength.setEquipment': { safe: 'undo', reason: 'the setup held before is sent back' },
  'strength.liveEdit': {
    safe: 'undo',
    reason: 'the session in progress is edited again from its own screen',
  },
  'strength.correctSets': {
    safe: 'undo',
    reason: 'strength.revertSets puts the sets back to the exercise the watch wrote',
  },
  'strength.revertSets': {
    safe: 'confirm',
    reason: 'the exercise chosen for the sets is dropped and the watch exercise returns',
  },
  'activity.setLabels': {
    safe: 'undo',
    reason: 'the same write sends each label back on the activities the answer says it changed',
  },
  'labels.rename': {
    safe: 'undo',
    reason: 'renamed back when nothing was merged; a merge asks first, naming the label it joins',
  },
  'labels.remove': {
    safe: 'undo',
    reason: 'activity.setLabels puts the label back on the activities the answer names',
  },
  'views.save': {
    safe: 'undo',
    reason: 'views.remove takes the view out, and a replaced address is saved again',
  },
  'views.rename': { safe: 'undo', reason: 'renamed back to the old name' },
  'views.reorder': { safe: 'undo', reason: 'the previous order is sent again' },
  'views.remove': { safe: 'undo', reason: 'views.save keeps the same name and address again' },
  'import.begin': {
    safe: 'confirm',
    reason: 'the athlete picks the archive and the commit asks before it changes the library',
  },
  'import.commit': {
    safe: 'undo',
    reason: 'the commit scans the archive and stores nothing, and import.cancel discards it',
  },
  'import.confirm': {
    safe: 'confirm',
    reason: 'the athlete reads the scan of the archive and confirms before the library changes',
  },
  'import.cancel': {
    safe: 'undo',
    reason: 'nothing was written to the library, so nothing is lost',
  },
  'import.stop': {
    safe: 'undo',
    reason: 'what the job stored stays, and the same files can be sent again to finish the rest',
  },
  'export.begin': { safe: 'undo', reason: 'writes a spool and nothing in the library' },
  'export.status': { safe: 'undo', reason: 'reads a spool and nothing in the library' },
  'export.read': { safe: 'undo', reason: 'reads a spool and nothing in the library' },
  'export.done': { safe: 'undo', reason: 'deletes a spool the page can ask for again' },
  'garmin.connectKey': { safe: 'undo', reason: 'garmin.disconnect removes the key again' },
  'garmin.disconnect': { safe: 'confirm', reason: 'the key is removed and must be pasted again' },
  'link.unlink': {
    safe: 'confirm',
    reason: 'the Unlink dialog asks first, and the browser needs a new scan to link again',
  },
};

/**
 * The writes that put a label change back: one per distinct set of activities, since a write
 * adds and removes the same labels on all of its activities. Each label returns to exactly the
 * activities the answer says it changed, under the spelling the library holds for it.
 */
function labelsUndo(result: unknown): Call | Call[] | null {
  const changes = (result as { changes?: FfiLabelChange[] } | null)?.changes ?? [];
  const groups = new Map<string, { ids: string[]; add: string[]; remove: string[] }>();
  for (const change of changes) {
    if (change.activityIds.length === 0) continue;
    const ids = [...change.activityIds].sort();
    const key = ids.join('\u0000');
    const group = groups.get(key) ?? { ids: change.activityIds, add: [], remove: [] };
    (change.added ? group.remove : group.add).push(change.label);
    groups.set(key, group);
  }
  if (groups.size === 0) return null;
  const calls = [...groups.values()].map((group) => ({
    method: 'activity.setLabels' as const,
    params: { activityIds: group.ids, add: group.add, remove: group.remove },
  }));
  return calls.length === 1 ? (calls[0] as Call) : calls;
}

/**
 * The write that puts an edit back, from the edit and what the phone answered. Accepting several
 * sections is taken back for the sections the phone accepted, which can be fewer than were asked.
 */
function undoCallOf(edit: Edit, result: unknown): Call | Call[] | null {
  const undo = undoOf(edit);
  if (!undo) return null;
  if (edit.kind === 'labels') return labelsUndo(result);
  if (edit.kind === 'removeLabel') {
    const ids = (result as { activityIds?: string[] } | null)?.activityIds ?? [];
    return ids.length === 0
      ? null
      : {
          method: 'activity.setLabels',
          params: { activityIds: ids, add: [edit.label], remove: [] },
        };
  }
  if (edit.kind === 'acceptMany') {
    const ids = (result as { ids?: string[] } | null)?.ids ?? edit.ids;
    return { method: 'section.unaccept', params: { ids } };
  }
  return callOf(undo.reverse);
}

export type Outcome = { ok: true } | { ok: false; refusal: string; notice?: ParseKeys | undefined };

type Write = (method: never, params: never, options?: WriteOptions) => Promise<{ ok: boolean }>;

/**
 * Send an edit. The write names the reads it changes, so the reads that show
 * it are asked again when the phone answers, and shows the detail it changes
 * at once. An edit that can be reversed carries its notice and the undo. A
 * refusal returns the engine's text, which is empty when it gave none.
 */
export async function applyEdit(write: Write, edit: Edit): Promise<Outcome> {
  const { method, params } = callOf(edit);
  const undo = undoOf(edit);
  const optimistic = optimisticOf(edit);
  try {
    const done = await write(method as never, params as never, {
      invalidates: invalidatesOf(edit),
      ...(optimistic.length > 0 ? { optimistic } : {}),
      ...(undo
        ? {
            notice: undo.notice,
            ...(undo.values ? { noticeValues: undo.values } : {}),
            undo: (_params: never, result: never) => undoCallOf(edit, result),
          }
        : {}),
    });
    // A write that answers a value, as the activity edit does, has no `ok`; only a false one fails.
    if (done.ok === false) return { ok: false, refusal: '' };
  } catch (error) {
    return {
      ok: false,
      refusal: error instanceof Error ? error.message : String(error),
      notice: writeNotice(error),
    };
  }
  return { ok: true };
}
