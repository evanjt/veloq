// The export builder's decisions, apart from its view: the address a selection opens it at, which
// forms the phone refuses, and the privacy trim the phone holds. Pure, so a test drives it
// without a browser.

import { EXPORT_HREF } from './library';
import { parse, queryValue, withQuery, write, type Route } from './router';
import type { ExportForm } from './exportArchive';
import type { FfiBackupScreenData } from './schema';

/** Every form the phone writes, in the order the builder offers them. */
export const EXPORT_FORMS: readonly ExportForm[] = [
  'encrypted',
  'decrypted',
  'gpx',
  'fit',
  'table',
];

const isForm = (value: string | null): value is ExportForm =>
  EXPORT_FORMS.includes(value as ExportForm);

/** What an address asks the builder for: the activity keys to keep and the form to open on. */
export type ExportRequest = { keys: string[] | null; form: ExportForm | null };

/** The builder's address for a selection: its activity keys and the form it was asked in. */
export function exportBuilderHref(keys: readonly string[], form: ExportForm | null): string {
  return write(
    withQuery(parse(EXPORT_HREF), {
      keys: keys.length > 0 ? keys.map(encodeURIComponent).join(',') : null,
      form,
    })
  );
}

/** The selection and form an address opens the builder with; none for the whole library. */
export function exportRequestOf(route: Route): ExportRequest {
  const keys: string[] = [];
  for (const part of (queryValue(route, 'keys') ?? '').split(',')) {
    try {
      const key = decodeURIComponent(part);
      if (key && !keys.includes(key)) keys.push(key);
    } catch {
      // A key that does not decode names no activity.
    }
  }
  const form = queryValue(route, 'form');
  return { keys: keys.length > 0 ? keys : null, form: isForm(form) ? form : null };
}

/**
 * The form the builder opens on. A sealed export the phone refuses, because no recovery key is
 * saved, opens on the open archive, which the phone writes without one; any other form stays as
 * it was asked.
 */
export function openingFormOf(asked: ExportForm, sealedRefused: boolean): ExportForm {
  return asked === 'encrypted' && sealedRefused ? 'decrypted' : asked;
}

const QUOTED_FORM = new RegExp(`[\`'"](${EXPORT_FORMS.join('|')})[\`'"]`);

/**
 * The phone's reason for refusing a form: its failed estimate for that form names the form first,
 * quoted, as the phone names a form it does not write before the forms it takes. Any other
 * failure refuses no form.
 */
export function refusalOf(form: ExportForm, error: Error | null): string | null {
  if (!error) return null;
  return QUOTED_FORM.exec(error.message)?.[1] === form ? error.message : null;
}

/**
 * The privacy trim the phone holds: the radius around home that GPX and FIT files leave out, or
 * null when no home is set or the radius is zero, which is the phone's own off.
 */
export function privacyTrimOf(
  backup: Pick<FfiBackupScreenData, 'homeLat' | 'homeLng' | 'radiusM'>
): { radiusM: number } | null {
  const radiusM = Number(backup.radiusM ?? '0');
  if (!backup.homeLat || !backup.homeLng || !(radiusM > 0)) return null;
  return { radiusM };
}
