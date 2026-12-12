import { openSheet } from '@/shared/app/sheetRequest';
import type { ThresholdEditorInput } from './thresholdEditor';

/** Opens the threshold editor sheet. The result is not read: the sheet saves through `input.save`. */
export function openThresholdEditor(input: ThresholdEditorInput) {
  return openSheet('sheets/threshold-editor', input);
}
