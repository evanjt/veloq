import { getIntlLocale } from './locale';

/**
 * The name of a two-letter country code (ISO 3166-1 alpha-2) in the app
 * language, so one code reads as Switzerland in English and Schweiz in German.
 * A code the platform does not name, or a platform without `Intl.DisplayNames`,
 * reads as the code itself.
 *
 * ```ts
 * countryName('CH'); // "Switzerland" in en-GB
 * ```
 */
export function countryName(code: string): string {
  if (typeof Intl.DisplayNames !== 'function') return code;
  return new Intl.DisplayNames([getIntlLocale()], { type: 'region' }).of(code) ?? code;
}
