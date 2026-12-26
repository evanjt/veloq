/**
 * Hand the engine the exercise labels for the language the app is running in, so the
 * exercise search and the names it shows read the same text.
 *
 * The table is the bundles' labels merged along the locale's fallback chain, so a label
 * the athlete's language lacks reads from the next locale. One translator lookup per
 * label cost a few tens of milliseconds before the splash, so the merge reads the bundles.
 */

import { i18n } from './index';
import { loadLocale, localesToLoad } from './localeBundles';
import { strength } from 'veloqrs';

/**
 * Each label the chain holds. Merged from the root locale up, so the athlete's own
 * locale overrides, and an empty string falls through as `returnEmptyString: false` does.
 */
function exerciseLabelTable(locale: string): Map<string, string> {
  const table = new Map<string, string>();
  for (const bundle of localesToLoad(locale).reverse()) {
    const labels = loadLocale(bundle).exerciseLabels as Record<string, unknown> | undefined;
    for (const [key, text] of Object.entries(labels ?? {})) {
      if (typeof text === 'string' && text !== '') table.set(key, text);
    }
  }
  return table;
}

export function handExerciseLabels(): void {
  if (!i18n.language) return;
  strength.setExerciseLabels(exerciseLabelTable(i18n.language));
}
