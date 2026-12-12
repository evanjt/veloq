import type { ExplainerInput } from './sheetInputs';
import { openSheet } from './sheetRequest';

export type { ExplainerInput };

/**
 * Opens an explanation in the explainer sheet. Explanations are read, not acknowledged, so they
 * take a sheet; a system alert stays for confirmations, errors and notices.
 */
export function openExplainer(input: ExplainerInput): void {
  void openSheet('sheets/explainer', input);
}
