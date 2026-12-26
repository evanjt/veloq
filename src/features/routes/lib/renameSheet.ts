import { openSheet } from '@/shared/app/sheetRequest';
import type { NameSaveOutcome } from './sectionRenameFailure';

export interface RenameSheetInput {
  /** The sheet's title, what the athlete is doing: "Rename section". */
  title: string;
  /** What is being named: the field's accessible name. Not drawn, the title names it. */
  label: string;
  /** The name the field opens on, empty for a subject with no name. */
  initial: string;
  /** One line under the field saying what the name is given to, where the title alone does not. */
  help?: string;
  /**
   * Called with the typed name, untrimmed. The sheet closes once it is saved
   * and stays open with the reason when it is not.
   */
  save: (name: string) => Promise<NameSaveOutcome>;
}

/** Opens the rename sheet. The result is not read: the sheet saves through `input.save`. */
export function openRenameSheet(input: RenameSheetInput) {
  return openSheet('sheets/rename', input);
}
