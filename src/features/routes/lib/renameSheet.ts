import { openSheet } from '@/shared/app/sheetRequest';
import type { NameSaveOutcome } from './sectionRenameFailure';

export interface RenameSheetInput {
  /** What is being named, the sheet's title and its field's name. */
  label: string;
  /** The name the field opens on, empty for a subject with no name. */
  initial: string;
  /**
   * Called with the typed name, untrimmed. The sheet closes once it is saved
   * and stays open with the reason when it is not.
   */
  save: (name: string) => Promise<NameSaveOutcome>;
}

/** Opens the rename sheet. The result is not read: the sheet saves through `input.save`. */
export function openRenameSheet(input: RenameSheetInput) {
  return openSheet<RenameSheetInput, void>('sheets/rename', input);
}
