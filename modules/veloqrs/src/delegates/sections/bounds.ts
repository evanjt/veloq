/**
 * Section bounds delegates.
 *
 * Geometry editing for existing sections: trim to a narrower sub-range, reset
 * back to the original polyline, expand to a user-supplied wider polyline,
 * take another activity's line as the reference and hand it back, or put a
 * stored version back and pin the section there.
 * The edit runs in the engine off the JS thread, re-matches activities and
 * fans out change events via `notifyAll` once it has ended, because both
 * summaries and polylines can change. It resolves with the rides the edit took
 * out of the section, or null when it failed.
 */

import { validateId } from '../../conversions';
import { FfiSectionBoundsEdit } from '../../generated/veloqrs';
import type { FfiDepartedRide } from '../../generated/veloqrs';
import type { DelegateHost } from '../host';

/** One edit to a section's bounds, the indices in the range the edit names. */
export type SectionBoundsEdit =
  /** `lineVersion` is the version of the stored line the indices were read from. */
  | { kind: 'trim'; sectionId: string; startIndex: number; endIndex: number; lineVersion?: number }
  | { kind: 'reset'; sectionId: string }
  /** `startIndex..=endIndex` of the activity's track becomes the section's line. */
  | {
      kind: 'expand';
      sectionId: string;
      activityId: string;
      startIndex: number;
      endIndex: number;
    }
  /** The stretch of the activity's track that runs the line becomes the line. */
  | { kind: 'setReference'; sectionId: string; activityId: string }
  | { kind: 'resetReference'; sectionId: string }
  /** A stored geometry version becomes the line, and the section is pinned to it. */
  | { kind: 'revert'; sectionId: string; version: number };

function toEngineEdit(edit: SectionBoundsEdit): FfiSectionBoundsEdit {
  switch (edit.kind) {
    case 'trim':
      return FfiSectionBoundsEdit.Trim.new({
        sectionId: edit.sectionId,
        startIndex: edit.startIndex,
        endIndex: edit.endIndex,
        ...(edit.lineVersion === undefined ? {} : { lineVersion: edit.lineVersion }),
      });
    case 'reset':
      return FfiSectionBoundsEdit.Reset.new({ sectionId: edit.sectionId });
    case 'expand':
      return FfiSectionBoundsEdit.Expand.new({
        sectionId: edit.sectionId,
        activityId: edit.activityId,
        startIndex: edit.startIndex,
        endIndex: edit.endIndex,
      });
    case 'setReference':
      return FfiSectionBoundsEdit.SetReference.new({
        sectionId: edit.sectionId,
        activityId: edit.activityId,
      });
    case 'resetReference':
      return FfiSectionBoundsEdit.ResetReference.new({ sectionId: edit.sectionId });
    case 'revert':
      return FfiSectionBoundsEdit.Revert.new({
        sectionId: edit.sectionId,
        version: edit.version,
      });
    default:
      return edit satisfies never;
  }
}

export async function runSectionBoundsEdit(
  host: DelegateHost,
  edit: SectionBoundsEdit
): Promise<FfiDepartedRide[] | null> {
  if (!host.ready) return null;
  validateId(edit.sectionId, 'section ID');
  if (edit.kind === 'expand' || edit.kind === 'setReference') {
    validateId(edit.activityId, 'activity ID');
  }
  try {
    const departed = await host.timedAsync('runSectionBoundsEdit', () =>
      host.engine.sections().runSectionBoundsEdit(toEngineEdit(edit))
    );
    host.notifyAll('sections');
    return departed;
  } catch (e) {
    // empty-on-error: a write; null is its failure and [] is no ride departing.
    console.error('[Engine] runSectionBoundsEdit failed:', edit, e);
    return null;
  }
}
