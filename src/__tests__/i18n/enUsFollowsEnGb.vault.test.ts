/**
 * Scenario: a string is rewritten in en-GB, the reference locale, and nobody
 * carries the rewrite to en-US.
 *
 * Expected behaviour: the two locales say the same thing except where they
 * deliberately differ, and a one-sided rewrite fails here. The five FTP keys
 * were rewritten in en-GB in May 2026 and en-US went on describing an
 * estimation the generator had stopped doing, for four months, because nothing
 * compared the two files.
 *
 * A divergence is legitimate and is recorded below. Adding a key to that list
 * is the deliberate act the guard exists to force.
 */
import { resolvedLocale } from './resolvedLocale';
import enGB from '@/i18n/locales/en-GB.json';

const enUS = resolvedLocale('en-US');

/** Spelling that simply differs between the orthographies. */
const SPELLING = [
  'connectPage.builder.figures.normalisedPower',
  'connectPage.explore.figure.normalisedPower',
  'connectPage.facts.normalisedPower',
  'experimental.climbingBests.blurb',
  'about.openSource',
  'about.thirdPartyLicenses',
  'cache.analyzingRoutes',
  'cache.finalizingHeatmap',
  'cache.syncedStillAnalysing_one',
  'cache.syncedStillAnalysing_other',
  'common.cancelled',
  'exerciseLabels.scapular_stabilization',
  'importCollection.cancelledTitle',
  'connectPage.activity.steps',
  'connectPage.table.colour',
  'connectPage.selectionExport.cancelled',
  'exerciseLabels.t_stabilization',
  'exerciseLabels.three_way_ankle_mobilization',
  'exerciseLabels.weighted_t_stabilization',
  'feed.notificationsTitle',
  'formZones.greyZone',
  'insights.data.hrChange',
  'insights.efficiencyTrend.body',
  'insights.efficiencyTrend.changeBody',
  'insights.efficiencyTrend.changeSubtitle_one',
  'insights.efficiencyTrend.changeSubtitle_other',
  'insights.efficiencyTrend.subtitle_one',
  'insights.efficiencyTrend.subtitle_other',
  'insights.line.efficiency',
  'licenses.footer',
  'licenses.intro',
  'licenses.sectionSpecialLicenses',
  'licenses.title',
  'maps.colorByGradient',
  'maps.groupColourBy',
  'phaseNames.analysing',
  'phaseNames.cancelled',
  'phaseNames.diffing',
  'phaseNames.draining',
  'permissions.locationBackground',
  'recording.batteryOptNudge',
  'recording.splitAnnouncementKm',
  'recording.splitReachedKm',
  'sections.aerobicEfficiencyDetail',
  'sensors.availability.poweredOffHintIos',
  'settings.customiseByActivity',
  'settings.previewKeepWarning',
  'settings.previewLeaveMessage',
  'settings.previewPoolCost_one',
  'settings.previewPoolCost_other',
  'settings.previewRunning_one',
  'settings.previewRunning_other',
  'settings.previewStaleCatalogue_one',
  'settings.previewStaleCatalogue_other',
  'settings.reanalyzeSections',
  'spoken.kilometres_one',
  'spoken.kilometres_other',
  'spoken.metres_one',
  'spoken.metres_other',
  'spoken.per100Metres',
  'spoken.perKilometre',
  'whatsNew.tutorial.notificationsExampleSection',
  'whatsNew.v022.fitnessBody',
  'whatsNew.v030.strengthBody',
  'whatsNew.v040.recutFailedAfterApply',
  'whatsNew.v040.sectionPageLine',
  'whatsNew.v040.sectionPageTip',
];

/** Different words for the same thing, or a different register. */
const WORDING = [
  'activityTypes.Soccer',
  'emptyState.syncError.reason.internal',
  'emptyState.syncError.reason.network',
  'emptyState.syncError.reason.server',
  'emptyState.syncError.reason.storage',
  'emptyState.syncError.reason.unauthorized',
  'login.sessionDataKept',
  'maps.tapSelectEnd',
  'maps.tapSelectStart',
  'support.tipNote',
  'wellness.smoothingDescription',
  'wellness.smoothingHint',
  'wellness.smoothingTitle',
];

const DIVERGENT = new Set([...SPELLING, ...WORDING]);

function flatten(node: unknown, path: string[] = []): [string, string][] {
  if (typeof node === 'string') return [[path.join('.'), node]];
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    flatten(v, [...path, k])
  );
}

const gb = new Map(flatten(enGB));
const us = new Map(flatten(enUS));

describe('en-US follows en-GB', () => {
  it('differs only where the list says it may', () => {
    const unexpected = [...gb.entries()]
      .filter(([key, value]) => us.has(key) && us.get(key) !== value && !DIVERGENT.has(key))
      .map(([key]) => key);
    expect(unexpected).toEqual([]);
  });

  it('lists no key that has since been brought back into line', () => {
    const stale = [...DIVERGENT].filter((key) => !gb.has(key) || gb.get(key) === us.get(key));
    expect(stale).toEqual([]);
  });

  // The milestone reads `sportInfo[].eftp` out of the stored wellness body
  // (`persistence/fitness/derivations.rs`, `cycling_eftp`), which is
  // intervals.icu's estimate from the power curve. The copy said "FTP setting"
  // and this test held it there.
  it('the FTP copy says what the generator reports, in both', () => {
    for (const bundle of [gb, us]) {
      expect(bundle.get('insights.methodology.ftpEstimation')).toContain('30 days earlier');
      expect(bundle.get('insights.methodology.ftpEstimation')).not.toContain('FTP setting over');
    }
  });
});
