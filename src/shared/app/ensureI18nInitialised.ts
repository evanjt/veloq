/**
 * Make sure i18next holds the athlete's saved language. Only the launch path
 * initialises it, so a headless start finds an empty store, and a template
 * resolved there is its own key. Idempotent: a process that already ran the
 * launch path is left as it is.
 */
export async function ensureI18nInitialised(): Promise<void> {
  /* eslint-disable @typescript-eslint/no-require-imports -- a headless start loads i18n and the language store only when it needs them. */
  const { i18n, initialiseI18n } = require('@/i18n') as typeof import('@/i18n');
  if (i18n.isInitialized) return;
  const { initialiseLanguage } = require('./LanguageStore') as typeof import('./LanguageStore');
  /* eslint-enable @typescript-eslint/no-require-imports */
  await initialiseI18n(await initialiseLanguage());
}
