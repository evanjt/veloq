import { activities, type FfiActivityEdit, type FfiActivityEdits } from 'veloqrs';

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

/** Stores an edit through the engine, which keeps it over every later sync. False when the engine refuses it. */
export function saveActivityEdit(activityId: string, edit: FfiActivityEdit): boolean {
  return activities.setActivityEdit(activityId, edit);
}

/** Whether the athlete set any field over the source's. */
export function isActivityEdited(edits: FfiActivityEdits): boolean {
  const { name, sport, description, rpe } = edits.edited;
  return (
    name !== undefined || sport !== undefined || description !== undefined || rpe !== undefined
  );
}

export interface ActivityEditSheetInput {
  activityId: string;
  edits: FfiActivityEdits;
}

/** Opens the edit sheet. It answers true once an edit is stored. */
export function openActivityEditSheet(input: ActivityEditSheetInput) {
  return openSheet('sheets/activity-edit', input);
}
