// The name, sport, description and effort of an activity as the page's edit form holds them, and
// the edit they amount to. A field the form holds as null is the source's; an edit names only
// the fields that differ from it, so a later change at the source still shows.

import type { FfiActivityEdit, FfiActivityEdits } from './schema';

/** The fields an edit sets; a field left out is the source's value. */
export type ActivityEditFields = Partial<FfiActivityEdit>;

/** What the form's inputs hold: the athlete's text, or null for the source's value. */
export interface ActivityEditForm {
  name: string | null;
  sport: string | null;
  description: string | null;
  rpe: string | null;
}

const EDIT_FIELDS = ['name', 'sport', 'description', 'rpe'] as const;
export type ActivityEditField = (typeof EDIT_FIELDS)[number];

/** An edit as the link takes it: the fields it sets, with a null one left out. */
export function presentFields(edit: FfiActivityEdit | ActivityEditFields): ActivityEditFields {
  const fields: ActivityEditFields = {};
  if (edit.name != null) fields.name = edit.name;
  if (edit.sport != null) fields.sport = edit.sport;
  if (edit.description != null) fields.description = edit.description;
  if (edit.rpe != null) fields.rpe = edit.rpe;
  return fields;
}

/** The form as it opens: each field the athlete's value, and the source's where they set none. */
export function activityEditForm(edits: FfiActivityEdits): ActivityEditForm {
  const { edited } = edits;
  return {
    name: edited.name,
    sport: edited.sport,
    description: edited.description,
    rpe: edited.rpe === null ? null : String(edited.rpe),
  };
}

/**
 * Whether the form holds anything other than what it opened on: a field the athlete typed, or a
 * source's value put back by its control, counts. A field typed back to the opening text does not.
 */
export function activityFormDiffers(form: ActivityEditForm, opened: ActivityEditForm): boolean {
  return EDIT_FIELDS.some((field) => form[field] !== opened[field]);
}

/** The fields the athlete changed since the form opened, in the order the form lists them. */
export function changedFields(
  form: ActivityEditForm,
  opened: ActivityEditForm
): ActivityEditField[] {
  return EDIT_FIELDS.filter((field) => form[field] !== opened[field]);
}

/**
 * The edit the form amounts to. A field that says what the source says is the source's, a blank
 * name is the source's since an activity always has one, and a removed description is the empty
 * one. An effort off the scale goes as typed, so the engine refuses it and says why.
 */
export function activityEditOf(
  form: ActivityEditForm,
  source: FfiActivityEdit
): ActivityEditFields {
  const edit: ActivityEditFields = {};
  const name = form.name?.trim() ?? '';
  if (name !== '' && name !== (source.name ?? '').trim()) edit.name = name;
  if (form.sport !== null && form.sport !== '' && form.sport !== source.sport) {
    edit.sport = form.sport;
  }
  if (form.description !== null && form.description !== (source.description ?? '')) {
    edit.description = form.description;
  }
  const rpe = form.rpe === null || form.rpe.trim() === '' ? null : Number(form.rpe);
  if (rpe !== null && Number.isFinite(rpe) && rpe !== source.rpe) edit.rpe = rpe;
  return edit;
}

/** The one field a refused edit set, which the refusal is shown under; null when it set several or none. */
export function refusedField(edit: ActivityEditFields): ActivityEditField | null {
  const set = EDIT_FIELDS.filter((field) => edit[field] !== undefined);
  return set.length === 1 ? (set[0] ?? null) : null;
}
