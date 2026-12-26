/**
 * Hand the engine the notification templates for the locale the app is running
 * in, so a push handler woken with no JavaScript alive can still write a
 * sentence.
 *
 * The bundles stay in TypeScript and i18next stays the only thing that
 * resolves one. Rust holds the resolved strings for whichever locale
 * was last pushed, and formats with those.
 *
 * `setNameTranslations` is the same gesture for two words and keeps them in a
 * process global, which a handler in a fresh process cannot read. These go to
 * the settings table.
 */

import { settings } from 'veloqrs';
import { i18n } from './index';
import { getEngine } from '@/shared/native/engine';
import { debug } from '@/shared/debug/debug';
import { getIntlLocale } from '@/shared/format/locale';
import { localeDatePattern } from '@/shared/format/datePattern';

const log = debug.create('NotificationTemplates');

/**
 * Every key a notification sentence is built from: the clause templates, the
 * three titles, the two fitness milestone sentences, the seconds unit a delta
 * under a minute is written in, and the name of each muscle group a strength
 * session's clause lists.
 *
 * Named here rather than derived from the bundle, so a key that loses its
 * reader still fails the `unused-i18n-keys` source rule
 * (`scripts/lib/sourceRules/unused-i18n-keys.mjs`, run by the
 * `lint:source-rules` guard) and a renamed one fails the parity test beside it.
 * They interpolate `{{name}}`, `{{delta}}`, `{{count}}`, `{{current}}`,
 * `{{change}}`, `{{value}}`, `{{muscles}}`, `{{muscle}}`, `{{date}}`,
 * `{{faster}}`, `{{slower}}` and `{{total}}` and nothing else, and no locale carries a plural variant of any of them.
 */
export const NOTIFICATION_TEMPLATE_KEYS = [
  'notifications.activityBody.aSection',
  'notifications.activityBody.routePr',
  'notifications.activityBody.routePrDelta',
  'notifications.activityBody.routePrUnnamed',
  'notifications.activityBody.routePrUnnamedDelta',
  'notifications.activityBody.sectionPr',
  'notifications.activityBody.sectionPrDelta',
  'notifications.activityBody.sectionPrEstimated',
  'notifications.activityBody.sectionPrCount',
  'notifications.activityBody.sectionPrMany',
  'notifications.activityBody.sectionPrManyOne',
  'notifications.activityBody.fasterOnRoute',
  'notifications.activityBody.fasterOnRouteDelta',
  'notifications.activityBody.prAttempts',
  'notifications.activityBody.prAttemptsStored',
  'notifications.activityBody.sectionSummary',
  'notifications.activityBody.sectionSummarySlower',
  'notifications.activityBody.slowerOnRoute',
  'notifications.activityBody.slowerOnSection',
  'notifications.activityBody.newSection',
  'notifications.activityBody.newSectionUnnamed',
  'notifications.activityBody.strengthMuscles',
  'notifications.activityBody.strengthVolumeEver',
  'notifications.activityBody.strengthVolumeSince',
  'notifications.activityBody.strengthMuscleEver',
  'notifications.activityBody.strengthMuscleSince',
  'notifications.activityBody.strengthMonthVolume',
  'notifications.activityPr.title',
  'notifications.activityFaster.title',
  'notifications.activityRecorded.title',
  'insights.ftpIncrease',
  'insights.paceImproved',
  'insights.swimPaceImproved',
  'units.secondsValue',
  'strength.muscles.abs',
  'strength.muscles.adductors',
  'strength.muscles.biceps',
  'strength.muscles.calves',
  'strength.muscles.chest',
  'strength.muscles.deltoids',
  'strength.muscles.forearm',
  'strength.muscles.gluteal',
  'strength.muscles.hamstring',
  'strength.muscles.lowerBack',
  'strength.muscles.obliques',
  'strength.muscles.quadriceps',
  'strength.muscles.trapezius',
  'strength.muscles.triceps',
  'strength.muscles.upperBack',
] as const;

/**
 * The keys the locale's short date patterns are stored under beside the
 * templates, each a JSON `DatePattern`: a strength record's "since" day, and
 * the same with the year for a day in another year.
 */
export const NOTIFICATION_DATE_KEYS = {
  monthDay: 'dates.monthDay',
  monthDayYear: 'dates.monthDayYear',
} as const;

function datePairs(): { key: string; value: string }[] {
  const locale = getIntlLocale();
  return [
    {
      key: NOTIFICATION_DATE_KEYS.monthDay,
      value: JSON.stringify(localeDatePattern(locale, { month: 'short', day: 'numeric' })),
    },
    {
      key: NOTIFICATION_DATE_KEYS.monthDayYear,
      value: JSON.stringify(
        localeDatePattern(locale, { month: 'short', day: 'numeric', year: 'numeric' })
      ),
    },
  ];
}

/** The key the name an ended lift is saved under goes by, `STRENGTH_NAME_KEY` in the engine. */
export const STRENGTH_NAME_KEY = 'names.strengthSession';

/**
 * The words a generated route or section name is built from, stored beside the
 * templates so a handler in a fresh process names them as the screens do, and
 * the name a lift the engine saves by itself takes. The keys match
 * `ROUTE_WORD_KEY`, `SECTION_WORD_KEY` and `STRENGTH_NAME_KEY` in the engine.
 */
function nameWordPairs(): { key: string; value: string }[] {
  return [
    { key: 'names.routeWord', value: i18n.t('routes.routeWord') },
    { key: 'names.sectionWord', value: i18n.t('routes.sectionWord') },
    { key: STRENGTH_NAME_KEY, value: i18n.t('strength.recorder.reviewName') },
  ];
}

/**
 * Resolve them against the current bundle and store them.
 *
 * Call it only once the bundle is in i18next's store. Before that every key
 * resolves as itself, and a bundle of keys is what the handler would render.
 *
 * Silent when there is no engine: the launch path runs this before the
 * library's identity is settled on some routes, and a push cannot arrive on an
 * install that has never signed in.
 */
export function pushNotificationTemplates(): void {
  const engine = getEngine();
  if (!engine) return;

  const locale = i18n.language;
  if (!locale) return;

  // `skipOnVariables` leaves `{{name}}` in the stored template for Rust to
  // substitute, rather than resolving it to an empty string here. The cast is
  // i18next's key union refusing a `string[]` overload it does accept.
  const resolve = i18n.t as unknown as (key: string, options: object) => string;
  const templates = NOTIFICATION_TEMPLATE_KEYS.map((key) => ({
    key,
    value: resolve(key, { interpolation: { skipOnVariables: true } }),
  }));

  // A key that resolves as itself means the bundle is not loaded yet. Storing
  // that would leave the handler rendering dotted paths on a lock screen, so
  // keep whatever the last good push left.
  if (templates.some((pair) => pair.value === pair.key)) {
    log.warn('notification templates unresolved, keeping the stored bundle', locale);
    return;
  }

  try {
    settings.setNotificationTemplates(locale, [...templates, ...datePairs(), ...nameWordPairs()]);
  } catch (e) {
    log.warn('could not store notification templates', e);
  }
}
