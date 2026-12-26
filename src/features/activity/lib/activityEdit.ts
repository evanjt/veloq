import type { TFunction } from 'i18next';
import {
  activities,
  FfiActivityEditField,
  type FfiActivityEdit,
  type FfiActivityEditChange,
  type FfiActivityEdits,
  type FfiSourceKind,
} from 'veloqrs';

import { openSheet } from '@/shared/app/sheetRequest';

/** What the edit sheet's fields hold: each the athlete's value, else the source's. */
interface ActivityEditForm {
  name: string;
  sport: string | undefined;
  description: string;
  rpe: number | undefined;
}

/** The fields as the sheet opens on them. */
export function activityEditForm(edits: FfiActivityEdits): ActivityEditForm {
  return {
    name: edits.edited.name ?? edits.source.name ?? '',
    sport: edits.edited.sport ?? edits.source.sport,
    description: edits.edited.description ?? edits.source.description ?? '',
    rpe: edits.edited.rpe ?? edits.source.rpe,
  };
}

/** The fields as the source holds them, which Restore original puts back. */
export function activityEditSourceForm(source: FfiActivityEdit): ActivityEditForm {
  return activityEditForm({ source, edited: {} } as FfiActivityEdits);
}

/**
 * The edit the fields amount to. A field that says what the source says is the source's, so a
 * later change at the source still shows; a blank name is the source's too, since a ride always
 * has one.
 */
export function activityEditOf(form: ActivityEditForm, source: FfiActivityEdit): FfiActivityEdit {
  const edit: FfiActivityEdit = {};
  const name = form.name.trim();
  if (name !== '' && name !== (source.name ?? '').trim()) edit.name = name;
  if (form.sport !== undefined && form.sport !== source.sport) edit.sport = form.sport;
  if (form.description !== (source.description ?? '')) edit.description = form.description;
  if (form.rpe !== undefined && form.rpe !== source.rpe) edit.rpe = form.rpe;
  return edit;
}

const FORM_FIELDS = [
  ['name', FfiActivityEditField.Name],
  ['sport', FfiActivityEditField.Sport],
  ['description', FfiActivityEditField.Description],
  ['rpe', FfiActivityEditField.Rpe],
] as const;

/** The fields the athlete changed since the form opened, which are the only ones a save may write. */
export function changedActivityEditFields(
  form: ActivityEditForm,
  opened: ActivityEditForm
): FfiActivityEditField[] {
  return FORM_FIELDS.filter(([field]) => form[field] !== opened[field]).map(([, id]) => id);
}

/**
 * Stores an edit through the engine, which keeps it over every later sync. Only the fields in
 * `changed` are written, over what the activity holds now, so a field set on another device
 * meanwhile stays. Resolves false when the engine refuses it.
 */
export async function saveActivityEdit(
  activityId: string,
  edit: FfiActivityEdit,
  changed: FfiActivityEditField[]
): Promise<boolean> {
  return activities.setActivityEdit(activityId, edit, changed);
}

/** Whether the athlete set any field over the source's. */
export function isActivityEdited(edits: FfiActivityEdits): boolean {
  const { name, sport, description, rpe } = edits.edited;
  return (
    name !== undefined || sport !== undefined || description !== undefined || rpe !== undefined
  );
}

/** The field a change names, as the sheet words it. An unknown token reads as itself. */
const FIELD_KEYS = {
  name: 'activityDetail.edit.changes.fields.name',
  sport: 'activityDetail.edit.changes.fields.sport',
  description: 'activityDetail.edit.changes.fields.description',
  rpe: 'activityDetail.edit.changes.fields.rpe',
} as const;

/** Who made a change, as the sheet words it. An unknown token reads as the athlete's own. */
const ACTOR_KEYS = {
  athlete: 'activityDetail.edit.changes.by.athlete',
  linked: 'activityDetail.edit.changes.by.linked',
  pairing: 'activityDetail.edit.changes.by.pairing',
} as const;

/**
 * One change as a line: the field, what it was and is when both are set, and who made it. A
 * description is never quoted, since it can run to 10,000 characters.
 */
export function activityEditChangeLine(change: FfiActivityEditChange, t: TFunction): string {
  const field = Object.hasOwn(FIELD_KEYS, change.field)
    ? t(FIELD_KEYS[change.field as keyof typeof FIELD_KEYS])
    : change.field;
  const actorKey = Object.hasOwn(ACTOR_KEYS, change.actor)
    ? ACTOR_KEYS[change.actor as keyof typeof ACTOR_KEYS]
    : ACTOR_KEYS.athlete;
  const by = t(actorKey);
  if (change.field === 'description' || change.before == null || change.after == null) {
    return t('activityDetail.edit.changes.plain', { field, by });
  }
  const value = (raw: string) => (change.field === 'sport' ? t(`activityTypes.${raw}`, raw) : raw);
  return t('activityDetail.edit.changes.from', {
    field,
    before: value(change.before),
    after: value(change.after),
    by,
  });
}

export interface ActivityEditSheetInput {
  activityId: string;
  edits: FfiActivityEdits;
  /** The source that holds the activity's own values; unknown names no source. */
  sourceKind?: FfiSourceKind | null | undefined;
}

/** Opens the edit sheet. It answers true once an edit is stored. */
export function openActivityEditSheet(input: ActivityEditSheetInput) {
  return openSheet('sheets/activity-edit', input);
}
