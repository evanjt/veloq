import { resolvedLocale } from './resolvedLocale';
import * as fs from 'fs';
import * as path from 'path';
import pt from '@/i18n/locales/pt.json';
import ptBR from '@/i18n/locales/pt-BR.json';
import retired from './connectRetiredWording.json';
import deCH from '@/i18n/locales/de-CH.json';
import enGB from '@/i18n/locales/en-GB.json';
import { createInstance } from 'i18next';
import da from '@/i18n/locales/da.json';
import deDE from '@/i18n/locales/de-DE.json';
import { FfiSyncErrorReason, FfiSyncStep } from '../__shared__/veloqrsStub';
import { ACTIVITY_TYPES } from '@/shared/native/sportTaxonomy.generated';
import { getAllSlides, getTutorialSlidesFor } from '@/features/settings/components/whatsNew/slides';
import acceptedIdenticalValues from './acceptedIdenticalValues.json';
import { LOCALE_FALLBACKS, type SupportedLocale } from '../../i18n/types';

const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

const KEYS = ['activityRecorded', 'activityPr', 'activityFaster'] as const;

const localesActivityNotificationTitleStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function titlesOf(locale: string): Record<string, { title: string }> {
  return resolvedLocale(locale).notifications as unknown as Record<string, { title: string }>;
}

function flatten(node: unknown, path: string[] = []): [string, string][] {
  if (typeof node === 'string') return [[path.join('.'), node]];
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    flatten(v, [...path, k])
  );
}

function europeanSectionWords(bundle: unknown): string[] {
  return flatten(bundle)
    .filter(([, value]) => /secç|seccao/i.test(value))
    .map(([key, value]) => `${key}: ${value}`);
}

const localesConnectFeedVocabulary = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

type Bundle = Record<string, unknown>;

function bundleOf(locale: string): Bundle {
  return resolvedLocale(locale) as unknown as Bundle;
}

function valueAt(bundle: Bundle, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>(
      (acc, part) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
      bundle
    );
}

function stringLeaves(node: Record<string, unknown>, prefix = ''): [string, string][] {
  return Object.entries(node).flatMap(([key, value]) => {
    const dotted = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') return [[dotted, value] as [string, string]];
    if (value && typeof value === 'object') {
      return stringLeaves(value as Record<string, unknown>, dotted);
    }
    return [];
  });
}

function valueAtConnectRetiredWording(node: unknown, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>(
      (acc, part) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
      node
    );
}

const PLACEHOLDERS: Record<string, string[]> = {
  diffTotals: ['{{current}}', '{{proposed}}'],
  diffBreakdown: ['{{new}}', '{{changed}}', '{{gone}}'],
  diffUnchanged_other: ['{{count}}'],
  diffNoneKept_other: ['{{count}}'],
};

const localesCutoverStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function cardOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).whatsNew.v040 as Record<string, string>;
}

const OATH = /gopferteckel|siech/i;

function flattenDeChRegister(node: unknown, p: string[] = []): [string, string][] {
  if (typeof node === 'string') return [[p.join('.'), node]];
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    flattenDeChRegister(v, [...p, k])
  );
}

const plainLocales = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json') && f !== 'de-CH.json');

interface DestructiveMessage {
  key: string;
  /** What the call site passes, and so what the message must show. */
  params: string[];
  /** Locales whose wording waits on a decision, with the reason. */
  pending?: Record<string, string>;
}

const DESTRUCTIVE_MESSAGES: DestructiveMessage[] = [
  {
    key: 'recording.resumePreviousMessage',
    params: ['startTime', 'duration'],
  },
  { key: 'namedCorridors.deleteConfirm', params: ['name'] },
  { key: 'sections.deleteSectionConfirm', params: ['name'] },
  { key: 'recording.library.deleteConfirmMessage', params: ['sport', 'startTime'] },
];

function loadLocale(locale: string): Record<string, unknown> {
  return resolvedLocale(locale);
}

function forms(bundle: Record<string, unknown>, key: string): [string, string][] {
  const parts = key.split('.');
  const leaf = parts.pop() as string;
  let node: unknown = bundle;
  for (const part of parts) node = (node as Record<string, unknown> | undefined)?.[part];
  const parent = (node ?? {}) as Record<string, unknown>;
  return Object.entries(parent)
    .filter(([name]) => name === leaf || name.startsWith(`${leaf}_`))
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([name, text]) => [[...parts, name].join('.'), text]);
}

function missingParams(text: string, params: string[]): string[] {
  return params.filter((param) => !text.includes(`{{${param}}}`));
}

const cases = DESTRUCTIVE_MESSAGES.flatMap((message) =>
  locales.map((locale) => [locale, message.key, message] as const)
);

const PLACEHOLDERSElevationBackfillStrings: Record<string, string[]> = {
  elevationBackfillProgress: ['{{completed}}', '{{total}}'],
  elevationBackfillRetrying_one: ['{{count}}'],
  elevationBackfillRetrying_other: ['{{count}}'],
};

const localesElevationBackfillStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function settingsOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).settings as unknown as Record<string, string>;
}

const enAU = resolvedLocale('en-AU');

const DESTRUCTIVE_LABELS = [
  'activity.resetToDefault',
  'alerts.clearCacheTitle',
  'alerts.clearReload',
  'alerts.disconnectAndClearConfirm',
  'alerts.disconnectAndClearTitle',
  'alerts.signOut',
  'alerts.signOutTitle',
  'alerts.accountChangeContinue',
  'common.delete',
  'common.remove',
  'common.reset',
  'namedCorridors.delete',
  'namedCorridors.deleteTitle',
  'recording.discard',
  'recording.library.delete',
  'recording.library.deleteConfirmTitle',
  'sections.deleteSection',
  'sections.removeSection',
  'sections.resetBounds',
  'sections.resetReference',
  'sensors.forget',
  'settings.clearAllReload',
  'settings.clearMapCaches',
  'settings.deleteLibrary',
  'settings.previewDiscard',
  'settings.signOut',
];

const CONFIRMATION_NAMES: Record<string, RegExp[]> = {
  'alerts.clearCacheMessage': [
    /activity data/,
    /tracks/,
    /route matching/,
    /map cache/,
    /reload/,
    /90 days/,
  ],
  'alerts.signOutMessage': [/library/, /settings/, /this phone/, /again/],
  'alerts.disconnectAndClearMessage': [
    /signs you out/,
    /library/,
    /this phone/,
    /cannot be undone/,
  ],
  'namedCorridors.deleteConfirm': [/generated name/],
  'recording.library.deleteConfirmMessage': [/recording/, /this device/],
  'recording.resumePreviousMessage': [/moving time/],
};

const SHORT_VOICE = [
  'activity.noDataAvailable',
  'activityDetail.noMatchedSections',
  'fitness.restDay',
  'routes.noRoutesYet',
  'support.noCrashLog',
];

const AUSTRALIAN_VOCABULARY = ['activityTypes.Soccer'];

const MOST_SEEN = [
  'feed.firstSyncTitle',
  'feed.firstSyncBody',
  'feed.emptyLibrary.emptyTitle',
  'feed.failedToLoad',
  'activity.noHeartRateData',
  'activityDetail.noRouteMatchDescription',
  'activitySummary.downloading',
  'cache.syncedActivities_other',
  'cache.offlineUsingCached',
  'refresh.offline',
  'emptyState.offline.description',
  'emptyState.syncError.title',
  'emptyState.syncError.reason.network',
  'emptyState.error.title',
  'errorState.defaultTitle',
  'routes.noRoutesYet',
  'stats.noPowerData',
  'alerts.clearCacheMessage',
  'alerts.disconnectAndClearMessage',
  'recording.resumePreviousMessage',
  'notifications.activityBody.fasterOnRoute',
  'systemSurfaces.toSeeTraining',
  'systemSurfaces.insightsEmpty',
  'systemSurfaces.recordDescription',
  'settings.syncStep.activities',
  'support.thankYou',
];

const PERMANENT_GB = /permanently|cannot be undone/i;

const PERMANENT_AU = /permanently|for good|cannot be undone|can't be undone/i;

const RETIRED = /\bticker|\bsquiz|\bkip\b|\bcooked\b|\bchuck/i;

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1]).sort();
}

function isLabel(value: string): boolean {
  if (placeholders(value).length > 0) return false;
  const words = value.trim().split(/\s+/);
  if (words.length <= 2) return true;
  return words.every((word) => !/^\p{Ll}/u.test(word));
}

const au = new Map(flatten(enAU));

const gb = new Map(flatten(enGB));

const voiced = [...au.entries()].filter(([key, value]) => gb.has(key) && gb.get(key) !== value);

const enUS = resolvedLocale('en-US');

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
  'strengthImport.refused.unknownExercise',
  'connectPage.activity.steps',
  'connectPage.table.colour',
  'connectPage.table.selectGroup',
  'connectPage.labels.mergeConfirm',
  'connectPage.selectionExport.cancelled',
  'exerciseLabels.t_stabilization',
  'exerciseLabels.three_way_ankle_mobilization',
  'exerciseLabels.weighted_t_stabilization',
  'feed.notificationsTitle',
  'formZones.greyZone',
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
  'wellness.smoothingHint',
  'wellness.smoothingTitle',
];

const DIVERGENT = new Set([...SPELLING, ...WORDING]);

const us = new Map(flatten(enUS));

const BRITISH =
  /\b\w*(?:isation|ise|ised|ises|ising|ysed|ysing|yse|catalogue|colour|behaviour|favour|harbour|honour|neighbour|labour|flavour|armour|rumour|vapour|odour|savour|humour|endeavour|splendour|clamour|glamour|parlour|tumour|valour|fervour|vigour|rancour|candour|ardour|centre|metre|licence|grey|programme|modell|travell|cancell|labell|levell|fuell|signall)\w*\b/gi;

const ALLOWED = new Set([
  'exercise',
  'exercised',
  'exercises',
  'exercising',
  'advise',
  'advised',
  'advises',
  'revise',
  'revised',
  'revises',
  'supervise',
  'surprise',
  'surprised',
  'surprising',
  'otherwise',
  'precise',
  'promise',
  'promised',
  'rise',
  'rises',
  'rising',
  'risen',
  'wise',
  'raise',
  'raised',
  'raises',
  'arise',
  'noise',
  'premise',
  'compromise',
  'comprise',
  'comprised',
  'comprises',
  'enterprise',
  'disguise',
  'franchise',
  'expertise',
  'concise',
  'paradise',
  'praise',
  'cruise',
  'merchandise',
  'treatise',
  'demise',
  'despise',
  'improvise',
  'televise',
  'devise',
  'devised',
  'excise',
  'incise',
  'poise',
  'chemise',
  'apprise',
  'likewise',
  'clockwise',
  'anticlockwise',
  'prise',
  'wiseguy',
]);

const STORE_DIR = ['con', 'fig'].join('');

function britishForms(text: string): string[] {
  const visibleText = text.replace(/\{\{[^{}]+\}\}/g, '');
  return (visibleText.match(BRITISH) ?? []).filter((w) => !ALLOWED.has(w.toLowerCase()));
}

function storeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return storeFiles(path.join(dir, e.name));
    return e.name.endsWith('.txt') ? [path.join(dir, e.name)] : [];
  });
}

const localesLibraryExportHomeStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function readRaw(locale: string): { settings?: Record<string, string> } {
  return JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'));
}

const METRICS = ['fitness', 'form', 'hrv', 'rhr', 'eftp', 'pace', 'css', 'week'] as const;

const localesMetricLabelsDistinct = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function labelsOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).metrics as unknown as Record<string, string>;
}

const STRIPPED_WORDS = [
  'acao',
  'aerobico',
  'aparecerao',
  'aparencia',
  'aplicacao',
  'apos',
  'atras',
  'calendario',
  'cardiaca',
  'cartoes',
  'codigo',
  'comecara',
  'comparacao',
  'conclusao',
  'concluida',
  'concluido',
  'condicao',
  'condicoes',
  'conteudo',
  'correspondencia',
  'definicoes',
  'diario',
  'disponiveis',
  'distancia',
  'distribuicao',
  'duracao',
  'eficiencia',
  'eliminara',
  'esforco',
  'esforcos',
  'especifico',
  'estatisticas',
  'exportacao',
  'frequencia',
  'ginasio',
  'icone',
  'informacoes',
  'invalida',
  'invalido',
  'licenca',
  'licencas',
  'ligacao',
  'localizacao',
  'metricas',
  'natacao',
  'nao',
  'noticia',
  'obrigatoria',
  'orientacao',
  'otima',
  'otimo',
  'periodo',
  'permissao',
  'politica',
  'pontuacao',
  'possivel',
  'potencia',
  'proxima',
  'quao',
  'rapido',
  'recuperacao',
  'relacao',
  'repositorio',
  'ruido',
  'satelite',
  'sao',
  'seguranca',
  'selecao',
  'sensacao',
  'serao',
  'servico',
  'sessao',
  'sincronizacao',
  'suavizacao',
  'tendencia',
  'tendencias',
  'transicao',
  'ultima',
  'ultimo',
  'ultimos',
  'varias',
  'versao',
  'visualizacao',
  'voce',
  'excluira',
  'faca',
  'conexao',
  'configuracoes',
  'padrao',
  'restauracao',
  'referencia',
  'movel',
  'area',
  'ha',
  'mes',
  'ira',
  'tera',
  'series',
];

const STRIPPED = new RegExp(
  `(?<![\\p{L}\\p{N}])(${STRIPPED_WORDS.join('|')})(?![\\p{L}\\p{N}])`,
  'iu'
);

function strippedStrings(bundle: unknown): string[] {
  return flatten(bundle)
    .filter(([, value]) => STRIPPED.test(value.replace(/\{\{[^}]*\}\}/g, '')))
    .map(([key, value]) => `${key}: ${value}`);
}

const PLACEHOLDERSPreviewStrings: Record<string, string[]> = {
  previewAreaFallback: ['{{letter}}'],
  previewAreaVisits_one: ['{{count}}'],
  previewAreaVisits_other: ['{{count}}'],
  previewAreaSections_one: ['{{count}}'],
  previewAreaSections_other: ['{{count}}'],
  previewAreaRoutes_one: ['{{count}}'],
  previewAreaRoutes_other: ['{{count}}'],
  sectionMaxLength: ['{{distance}}'],
  sectionSameTraffic: ['{{value}}'],
  previewRunning_one: ['{{count}}'],
  previewRunning_other: ['{{count}}'],
  previewUnchanged_one: ['{{count}}'],
  previewUnchanged_other: ['{{count}}'],
  previewChanged_one: ['{{count}}'],
  previewChanged_other: ['{{count}}'],
  previewNew_one: ['{{count}}'],
  previewNew_other: ['{{count}}'],
  previewGone_one: ['{{count}}'],
  previewGone_other: ['{{count}}'],
  previewPoolCost_one: ['{{count}}', '{{duration}}'],
  previewPoolCost_other: ['{{count}}', '{{duration}}'],
  previewPoolUnreadable_one: ['{{count}}'],
  previewPoolUnreadable_other: ['{{count}}'],
  sectionParamRange: ['{{min}}', '{{max}}'],
};

const localesPreviewStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function blockOf(locale: string, block: 'settings' | 'sections'): Record<string, string> {
  return resolvedLocale(locale)[block] as Record<string, string>;
}

const localesScreenLiteralStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

const KEYSScreenLiteralStrings = [
  'sportFamilies.foot',
  'recording.fieldModeGps',
  'recording.fieldModeIndoor',
  'mapScreen.distanceAny',
  'mapScreen.distanceFilter',
  'mapScreen.distanceUnder',
  'mapScreen.distanceBetween',
  'mapScreen.distanceOver',
];

function load(locale: string): Record<string, unknown> {
  return resolvedLocale(locale);
}

function lookup(bundle: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as never)?.[part], bundle);
}

async function translatorFor(locale: string) {
  const instance = createInstance();
  await instance.init({
    lng: locale,
    resources: { [locale]: { translation: load(locale) } },
    interpolation: { escapeValue: false },
  });
  return (key: string, values: object): string =>
    (instance.t as unknown as (k: string, o: object) => string)(key, values);
}

const dir = path.join(__dirname, '../../i18n/locales');

const localesSessionExpiryStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function loginOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).login as Record<string, string>;
}

const localesSetAsReferenceConfirmStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function confirmOf(locale: string): string {
  return (resolvedLocale(locale).sections as unknown as Record<string, string>)
    .setAsReferenceConfirm;
}

const ON_DEVICE_REASSURANCE = /device|phone|kept|never leaves/i;

const SIGN_IN_COPY_KEYS = [
  'login.apiKeyDescription',
  'login.garminOnlyDescription',
  'filesSource.caption',
] as const;

const RETIRED_WORDING: Record<string, Record<string, string>> = {
  'en-GB': {
    'login.apiKeyDescription': 'For local-only mode. Your key never leaves your device.',
    'login.garminOnlyDescription':
      'No intervals.icu account needed. Veloq brings in your rides from Garmin with a Garmin key, and keeps them on this device.',
    'filesSource.caption': 'No account needed. Files are read on this phone and kept on it.',
    'login.useApiKey': 'Use API key instead',
  },
  da: {
    'login.apiKeyDescription': 'Til lokal tilstand. Din nøgle forlader aldrig din enhed.',
    'login.garminOnlyDescription':
      'Ingen intervals.icu-konto nødvendig. Veloq henter dine ture fra Garmin med en Garmin-nøgle og gemmer dem på denne enhed.',
    'filesSource.caption':
      'Ingen konto nødvendig. Filerne læses på denne telefon og bliver på den.',
    'login.useApiKey': 'Brug API-nøgle i stedet',
  },
  'de-CH': {
    'login.apiKeyDescription': 'Lokal-Modus. Schlüssel blibt bi dir.',
    'login.garminOnlyDescription':
      'Kein intervals.icu-Konto nötig. Veloq holt deine Fahrten mit einem Garmin-Schlüssel von Garmin und speichert sie auf diesem Gerät.',
    'filesSource.caption': 'Kei Konto nötig. D Dateie wärde uf däm Telefon gläse und blibe druf.',
  },
  'de-DE': {
    'login.apiKeyDescription': 'Für den Lokalmodus. Dein Schlüssel bleibt auf deinem Gerät.',
    'login.garminOnlyDescription':
      'Kein intervals.icu-Konto nötig. Veloq holt deine Fahrten mit einem Garmin-Schlüssel von Garmin und speichert sie auf diesem Gerät.',
    'filesSource.caption':
      'Kein Konto nötig. Die Dateien werden auf diesem Telefon gelesen und bleiben darauf.',
    'login.useApiKey': 'Stattdessen API-Schlüssel verwenden',
  },
  'es-419': {
    'login.apiKeyDescription': 'Para modo solo local. Tu clave nunca sale de tu dispositivo.',
    'login.useApiKey': 'Usar clave API en su lugar',
  },
  'es-ES': {
    'login.apiKeyDescription': 'Para modo solo local. Tu clave nunca sale de tu dispositivo.',
    'login.useApiKey': 'Usar clave API en su lugar',
  },
  es: {
    'login.apiKeyDescription': 'Modo local. Tu clave nunca sale de tu dispositivo.',
    'login.garminOnlyDescription':
      'No hace falta una cuenta de intervals.icu. Veloq trae tus salidas desde Garmin con una clave de Garmin y las guarda en este dispositivo.',
    'filesSource.caption':
      'No hace falta cuenta. Los archivos se leen en este teléfono y se quedan en él.',
  },
  fr: {
    'login.apiKeyDescription': 'Mode local. Votre clé ne quitte jamais votre appareil.',
    'login.garminOnlyDescription':
      'Aucun compte intervals.icu nécessaire. Veloq récupère vos sorties depuis Garmin avec une clé Garmin et les garde sur cet appareil.',
    'filesSource.caption':
      'Aucun compte requis. Les fichiers sont lus sur ce téléphone et y restent.',
  },
  it: {
    'login.apiKeyDescription':
      'Per modalità solo locale. La tua chiave non lascia mai il dispositivo.',
    'login.garminOnlyDescription':
      'Non serve un account intervals.icu. Veloq importa le tue uscite da Garmin con una chiave Garmin e le conserva su questo dispositivo.',
    'filesSource.caption':
      'Nessun account necessario. I file vengono letti su questo telefono e restano lì.',
  },
  ja: {
    'login.apiKeyDescription': 'ローカル専用モード。キーはデバイスの外に送信されません。',
    'login.garminOnlyDescription':
      'intervals.icuのアカウントは不要です。VeloqはGarminキーでGarminからアクティビティを取り込み、この端末に保存します。',
    'filesSource.caption':
      'アカウントは不要です。ファイルはこのスマートフォンで読み込まれ、スマートフォンに保存されます。',
  },
  nl: {
    'login.apiKeyDescription': 'Voor lokale modus. Je sleutel verlaat nooit je apparaat.',
    'login.garminOnlyDescription':
      'Geen intervals.icu-account nodig. Veloq haalt je ritten met een Garmin-sleutel op bij Garmin en bewaart ze op dit apparaat.',
    'filesSource.caption':
      'Geen account nodig. Bestanden worden op deze telefoon gelezen en blijven erop.',
  },
  pl: {
    'login.apiKeyDescription': 'Tryb lokalny. Twój klucz nigdy nie opuszcza urządzenia.',
    'login.garminOnlyDescription':
      'Konto intervals.icu nie jest potrzebne. Veloq pobiera Twoje przejazdy z Garmina za pomocą klucza Garmin i zapisuje je na tym urządzeniu.',
    'filesSource.caption':
      'Konto nie jest potrzebne. Pliki są odczytywane na tym telefonie i na nim zostają.',
  },
  'pt-BR': {
    'login.apiKeyDescription': 'Para modo local. Sua chave nunca sai do seu dispositivo.',
    'login.garminOnlyDescription':
      'Não é preciso ter uma conta intervals.icu. O Veloq traz suas atividades do Garmin com uma chave Garmin e as guarda neste dispositivo.',
    'filesSource.caption':
      'Não precisa de conta. Os arquivos são lidos neste celular e ficam nele.',
  },
  pt: {
    'login.apiKeyDescription': 'Modo local. A sua chave nunca sai do seu dispositivo.',
    'login.garminOnlyDescription':
      'Não é preciso uma conta intervals.icu. O Veloq traz as tuas atividades do Garmin com uma chave Garmin e guarda-as neste dispositivo.',
    'filesSource.caption':
      'Não é preciso conta. Os ficheiros são lidos neste telemóvel e ficam nele.',
  },
  'zh-Hans': {
    'login.apiKeyDescription': '仅本地模式。您的密钥不会离开您的设备。',
    'login.garminOnlyDescription':
      '无需 intervals.icu 账号。Veloq 使用 Garmin 密钥从 Garmin 获取你的骑行记录，并保存在此设备上。',
    'filesSource.caption': '无需账户。文件在这部手机上读取，并保存在手机上。',
  },
};

function valueAtSignInReassurance(node: unknown, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>(
      (acc, part) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
      node
    );
}

const FORMAL_FORM = /\bIhr(e|em|en|er|es)?\b|\bIhnen\b/;

const PLACEHOLDERSStreamBackfillStrings: Record<string, string[]> = {
  streamBackfillOwed_one: ['{{count}}'],
  streamBackfillOwed_other: ['{{count}}'],
  streamBackfillOwedSized_one: ['{{count}}', '{{size}}'],
  streamBackfillOwedSized_other: ['{{count}}', '{{size}}'],
  streamBackfillProgress: ['{{completed}}', '{{total}}'],
};

const localesStreamBackfillStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function feedOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).feed as unknown as Record<string, string>;
}

const en = resolvedLocale('en-AU');

const LOCALES = path.join(__dirname, '../../i18n/locales');

const KEYSStrengthAndPatternStrings = [
  'strength.setColumn',
  'strength.repsColumn',
  'strength.weightColumn',
  'strength.timeColumn',
  'strength.totalLabel',
  'strength.setsLabel',
  'strength.durationLabel',
  'strength.muscleSource',
  'strength.bodyTypeFromProfile',
  'strength.bodyTypeDefault',
  'strength.male',
  'strength.female',
  'routes.targetPower',
  'routes.targetHr',
  'routes.targetPace',
];

function lookupStrengthAndPatternStrings(bundle: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[part];
    return undefined;
  }, bundle);
}

const KEYSSyncErrorReasonStrings = [
  'unauthorized',
  'rateLimited',
  'server',
  'network',
  'storage',
  'notConfigured',
  'internal',
  'engineClosed',
  'storageFull',
  'permissionWithdrawn',
] as const;

const localesSyncErrorReasonStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function reasonsOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).emptyState.syncError.reason as Record<string, string>;
}

const KEYSSyncStepStrings = [
  'athlete',
  'sportSettings',
  'wellness',
  'census',
  'activities',
  'firstActivities',
  'curves',
  'intervalBodies',
  'remainingActivities',
  'recordActivities',
  'calendar',
] as const;

const ENGLISH_LOCALES = ['en-AU', 'en-GB', 'en-US'];

const localesSyncStepStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function settingsOfSyncStepStrings(locale: string): Record<string, unknown> {
  return resolvedLocale(locale).settings as Record<string, unknown>;
}

function stepsOf(locale: string): Record<string, string> {
  return settingsOfSyncStepStrings(locale).syncStep as Record<string, string>;
}

const STEP_WORD: Record<string, string> = {
  da: 'trin',
  'de-CH': 'Schritt',
  'de-DE': 'Schritt',
  'en-AU': 'step',
  'en-GB': 'step',
  'en-US': 'step',
  'es-419': 'paso',
  'es-ES': 'paso',
  es: 'paso',
  fr: 'étape',
  it: 'passaggio',
  ja: 'ステップ',
  nl: 'stap',
  pl: 'krok',
  'pt-BR': 'etapa',
  pt: 'passo',
  'zh-Hans': '步骤',
};

const KEYSTimeCountPlurals = ['time.yearsCount', 'time.daysCount'] as const;

const localesTimeCountPlurals = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

async function translatorForTimeCountPlurals(locale: string) {
  const instance = createInstance();
  const resources = resolvedLocale(locale);
  await instance.init({
    lng: locale,
    resources: { [locale]: { translation: resources } },
    interpolation: { escapeValue: false },
  });
  const translate = instance.t.bind(instance) as unknown as (
    key: string,
    options: { count: number }
  ) => string;
  return (key: string, count: number): string => translate(key, { count });
}

const SINGULAR_BY_LANGUAGE: Record<
  string,
  Record<(typeof KEYSTimeCountPlurals)[number], string>
> = {
  en: {
    'time.yearsCount': '1 year',
    'time.daysCount': '1 day',
  },
};

const ENGLISH = /^en(-|$)/;

const localesTourShowMeTips = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

const showMeSlides = [...new Set([...getTutorialSlidesFor(null), ...getAllSlides()])].filter(
  (slide) => slide.showMeRoute !== undefined
);

function lookupTourShowMeTips(bundle: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      bundle
    );
}

const REFERENCE_LOCALE = 'en-GB';

function getAllKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];

  for (const key of Object.keys(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    const value = obj[key];

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      keys.push(...getAllKeys(value as Record<string, unknown>, fullKey));
    } else {
      keys.push(fullKey);
    }
  }

  return keys;
}

function getValueAtPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }

  return current;
}

function loadLocaleTranslations(locale: string): Record<string, unknown> | null {
  const filePath = path.join(LOCALES_DIR, `${locale}.json`);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return resolvedLocale(locale);
}

function rawLocale(locale: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf-8'));
}

function getAvailableLocales(): string[] {
  if (!fs.existsSync(LOCALES_DIR)) {
    return [];
  }
  return fs
    .readdirSync(LOCALES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace('.json', ''));
}

function languageOf(locale: string): string {
  return locale.split('-')[0];
}

function keysFilledFromOtherLanguage(locale: string, referenceKeys: string[]): string[] {
  const language = languageOf(locale);
  // The table's chain for this locale: resolveLocaleChain maps a bare es to es-419, which is not what es reads.
  const chain: SupportedLocale[] = LOCALE_FALLBACKS[locale] ?? [locale as SupportedLocale];
  const ownLanguageSteps = chain.filter(
    (step) => languageOf(step) === language && fs.existsSync(path.join(LOCALES_DIR, `${step}.json`))
  );
  const held = new Set(ownLanguageSteps.flatMap((step) => getAllKeys(rawLocale(step))));
  return referenceKeys.filter((key) => !held.has(key));
}

function referenceLocale(): Record<string, unknown> {
  const data = loadLocaleTranslations(REFERENCE_LOCALE);
  if (!data) {
    throw new Error(`Reference locale ${REFERENCE_LOCALE}.json not found in ${LOCALES_DIR}`);
  }
  return data;
}

const BARE_COUNT_ALLOWLIST: Record<string, string> = {
  'notifications.activityBody.sectionPrCount':
    'The engine reads the stored template and substitutes the count itself, with no plural lookup.',
  'notifications.activityBody.sectionPrMany':
    'The engine reads the stored template and substitutes the count itself, with no plural lookup.',
};

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

vaultDescribe('activityNotificationTitleStrings', () => {
  /**
   * The enriched activity notification picks one of three titles. Two of them
   * are new, and on a collapsed Android lock screen the title is often the only
   * line the athlete reads, so a locale that is missing one falls back to
   * English on the very line that carries the finding.
   */

  describe('activity notification titles', () => {
    describe.each(localesActivityNotificationTitleStrings)('%s', (locale) => {
      const notifications = titlesOf(locale);

      it('keeps the three titles distinct', () => {
        const titles = KEYS.map((k) => notifications[k].title);
        expect(new Set(titles).size).toBe(KEYS.length);
      });
    });
  });
});

/**
 * The strings that credit Veloq for a figure it works out, shown in a library with no intervals.icu
 * rows, each beside the intervals.icu line it replaces. A locale's line keeps the placeholders of
 * that line, and names no intervals.icu.
 */
const VELOQ_CREDIT_PAIRS: [veloq: string, intervals: string][] = [
  ['activity.explanations.trainingLoadVeloq', 'activity.explanations.trainingLoad'],
  ['stats.decouplingProvenanceVeloq', 'stats.decouplingProvenance'],
  ['insights.methodology.ftpEstimationVeloq', 'insights.methodology.ftpEstimation'],
  ['insights.stalePr.methodologyVeloq', 'insights.stalePr.methodology'],
  ['insights.milestoneSheet.powerSummaryVeloq', 'insights.milestoneSheet.powerSummary'],
];

const placeholdersOf = (text: string) =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

vaultDescribe('Veloq credit lines', () => {
  /**
   * Scenario: a library with no intervals.icu rows shows figures Veloq worked out on the phone. The
   * copy beside them named intervals.icu as the calculator, so an athlete read a false credit.
   *
   * Expected behaviour: every locale holds a Veloq line for each intervals.icu line it replaces,
   * with the same placeholders, and no Veloq line names intervals.icu.
   */

  it('has a non-empty line in every locale, with the placeholders of the line it replaces', () => {
    const problems: string[] = [];
    for (const locale of locales) {
      const bundle = resolvedLocale(locale) as unknown as Record<string, unknown>;
      for (const [veloq, intervals] of VELOQ_CREDIT_PAIRS) {
        const line = getValueAtPath(bundle, veloq);
        const original = getValueAtPath(bundle, intervals);
        if (typeof line !== 'string' || line.trim() === '') {
          problems.push(`${locale} ${veloq} is missing`);
          continue;
        }
        if (typeof original === 'string') {
          if (JSON.stringify(placeholdersOf(line)) !== JSON.stringify(placeholdersOf(original))) {
            problems.push(`${locale} ${veloq} has different placeholders from ${intervals}`);
          }
        }
        if (line.includes('intervals.icu')) {
          problems.push(`${locale} ${veloq} names intervals.icu`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

vaultDescribe('saved session notice wording', () => {
  /**
   * Scenario: a strength session, a manual entry and a strength file import ended with the notice
   * "Ride saved on this device", because the three notices for a row kept on the device were
   * worded for a ride only.
   *
   * Expected behaviour: in every locale, those three notices name no ride, so the same notice
   * reads correctly after a run, a strength session or an import.
   */
  const NOTICE_KEYS = [
    'recording.savedLocallyNoScope',
    'recording.savedLocallyNoUpload',
    'recording.savedLocallyNoUploadGarmin',
  ] as const;
  const RIDE_WORDS = [
    /\bride\b/i,
    /\bFahrt\b/,
    /\bRit\b/,
    /\bPrzejazd\b/,
    /\bPercurso\b/,
    /\bRecorrido\b/,
    /\bPedal\b/,
    /ライド/,
    /骑行/,
  ];

  it.each(locales.flatMap((locale) => NOTICE_KEYS.map((key) => [locale, key] as const)))(
    '%s %s names no ride',
    (locale, key) => {
      const text = valueAt(bundleOf(locale), key);
      expect(typeof text).toBe('string');
      expect(RIDE_WORDS.filter((word) => word.test(text as string))).toEqual([]);
    }
  );
});

vaultDescribe('brazilianSpelling', () => {
  /**
   * Scenario: `pt` is European Portuguese and `pt-BR` Brazilian, and the section
   * word is where the two part: `secção` in Portugal, `seção` in Brazil. A merge
   * once took the European lines back into `pt-BR`, and the engine stamps the
   * section word into every new section's stored name.
   *
   * Expected behaviour: `pt-BR` never spells the word the European way, nor in
   * the unaccented form it once carried, while `pt` keeps its own spelling.
   */

  describe('Brazilian Portuguese spelling', () => {
    it('pt-BR spells the section word the Brazilian way', () => {
      expect(europeanSectionWords(ptBR)).toEqual([]);
    });

    it('pt keeps the European spelling', () => {
      expect(europeanSectionWords(pt).length).toBeGreaterThan(0);
    });

    it('pt stamps the accented European section word into stored names', () => {
      expect(flatten(pt).find(([k]) => k.endsWith('sectionWord'))?.[1]).toBe('Secção');
    });
  });
});

vaultDescribe('connectFeedVocabulary', () => {
  /**
   * Scenario: the phone's feed filter and the Connect library filter bound the
   * same engine field, moving time, and a locale that names the bound one way on
   * each surface gives the athlete two words for one filter. The same applies to
   * lift ground in zh-Hans, which named it 缆车 in some places and 升降 in others.
   *
   * Expected behaviour: in every locale the Connect duration legend resolves to
   * the phone's duration title, and in zh-Hans every lift key carries the one
   * term 缆车.
   */

  describe('duration bound name', () => {
    describe.each(localesConnectFeedVocabulary)('%s', (locale) => {
      it('gives the Connect duration legend the phone feed filter name', () => {
        const bundle = bundleOf(locale);
        expect(valueAt(bundle, 'connectPage.library.duration')).toBe(
          valueAt(bundle, 'feed.filter.duration')
        );
      });
    });
  });

  describe('lift ground term in zh-Hans', () => {
    const liftKeys = stringLeaves(bundleOf('en-GB'))
      .map(([key]) => key)
      .filter((key) => /lift/i.test(key) && !key.startsWith('exerciseLabels.'));
    const zh = bundleOf('zh-Hans');

    it.each(liftKeys)('%s uses 缆车', (key) => {
      const text = valueAt(zh, key);
      expect(typeof text).toBe('string');
      expect(text as string).toContain('缆车');
      expect(text as string).not.toContain('升降');
    });
  });
});

/**
 * Scenario: the English Connect strings dropped ride, attempt, pass and visit for activity and
 * traversal, and the other locales kept the old wording for the same keys.
 *
 * Expected behaviour: no locale still carries, on a reworded key, the wording it had before the
 * English change (recorded in connectRetiredWording.json).
 */

vaultDescribe('retired Connect wording', () => {
  const cases = Object.entries(retired as Record<string, Record<string, string>>).flatMap(
    ([locale, keys]) => Object.entries(keys).map(([key, stale]) => [locale, key, stale] as const)
  );

  it.each(cases)('%s connectPage.%s no longer carries its old wording', (locale, key, stale) => {
    const bundle = resolvedLocale(locale);
    expect(valueAtConnectRetiredWording(bundle, `connectPage.${key}`)).not.toBe(stale);
  });

  it.each(Object.keys(retired))(
    '%s names the compare chart with the activity chips word',
    (locale) => {
      const page = (
        resolvedLocale(locale) as unknown as {
          connectPage: {
            compare: { chart: string; series: { label: string } };
            activity: { streams: string };
          };
        }
      ).connectPage;
      expect(page.compare.chart).toBe(page.activity.streams);
      expect(page.compare.series.label).toBe(page.activity.streams);
    }
  );
});

/**
 * The change card reports the cutover in strings. Every locale needs a
 * real translation with the interpolation placeholders intact, otherwise the
 * card reads as English or renders a raw `{{value}}`.
 */

describe('cutover change card strings', () => {
  describe.each(localesCutoverStrings)('%s', (locale) => {
    const card = cardOf(locale);

    it.each(Object.keys(PLACEHOLDERS))('keeps the placeholders of %s', (key) => {
      for (const placeholder of PLACEHOLDERS[key]) {
        expect(card[key]).toContain(placeholder);
      }
    });
  });
});

vaultDescribe('deChRegister', () => {
  /**
   * Scenario: de-CH errors, failure messages and the buttons every dialog
   * shares are tongue in cheek: oaths are allowed, funny rather than hostile.
   * de-DE stays plain, so a Swiss reader who prefers it keeps that escape.
   * Destructive confirmations stay in dialect. Review each against de-DE and
   * name every category, count and date that de-DE names. Dialect wording cannot
   * be checked by equality, so review remains the rule for new confirmations.
   *
   * Labels, metric labels included, keep the register they were written in and
   * are not held to de-DE: a label may be dialect or standard German.
   *
   * An oath is aimed at the fault, never at the athlete: "Siech" may stand as
   * an exclamation, but no string calls the reader one.
   *
   * Expected behaviour: a Swiss oath in de-DE or in any locale other than
   * de-CH fails this suite, de-CH keeps its oaths on the error titles, and no
   * de-CH string addresses the reader as "Siech".
   */

  describe('de-CH register', () => {
    it.each(plainLocales)('%s carries no Swiss oath', (file) => {
      const locale = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, file), 'utf8'));
      const offenders = flattenDeChRegister(locale)
        .filter(([, value]) => OATH.test(value))
        .map(([key, value]) => `${key}: ${value}`);
      expect(offenders).toEqual([]);
    });

    it('keeps the oath on the error titles', () => {
      const ch = new Map(flattenDeChRegister(deCH));
      expect(ch.get('errorState.defaultTitle')).toMatch(OATH);
      expect(ch.get('alerts.clearFailedTitle')).toMatch(OATH);
      expect(ch.get('backup.notSavedTitle')).toMatch(OATH);
    });

    it('never calls the athlete a Siech', () => {
      const offenders = flattenDeChRegister(deCH)
        .filter(([, value]) => /,\s*siech\b/i.test(value))
        .map(([key, value]) => `${key}: ${value}`);
      expect(offenders).toEqual([]);
    });

    it('clear cache confirmation names the activity data, tracks and route matching it deletes', () => {
      const ch = new Map(flattenDeChRegister(deCH));
      const message = ch.get('alerts.clearCacheMessage') ?? '';
      expect(message).toMatch(/Aktivitäts?date/i);
      expect(message).toMatch(/spure?/i);
      expect(message).toMatch(/Routeabgleich|Routenabgleich/i);
      expect(message).toMatch(/90 Täg/);
    });

    it('sign-out confirmation names the library and settings it keeps on the phone', () => {
      const ch = new Map(flattenDeChRegister(deCH));
      const message = ch.get('alerts.signOutMessage') ?? '';
      expect(message).toMatch(/Bibliothek/);
      expect(message).toMatch(/Iistellige/);
      expect(message).toMatch(/Handy/);
    });

    it('clear cache action says it reloads after deleting', () => {
      const ch = new Map(flattenDeChRegister(deCH));
      expect(ch.get('alerts.clearReload')).toMatch(/nöi lade/i);
    });
  });
});

/**
 * Scenario: a confirmation whose button deletes something is translated, and
 * the translation drops the placeholder that named what goes. The call site
 * still passes the athlete, the count or the date, and the dialog renders
 * without it.
 *
 * Expected behaviour: every locale's form of every destructive message, every
 * plural form included, carries each parameter its call site passes. A locale
 * that cannot yet is named below with the reason, and stops being excused the
 * moment it carries them.
 */

/**
 * Listed rather than matched on a pattern, because a key's name does not say
 * that its button deletes. Only messages whose call site names what goes are
 * here: one that passes nothing has no placeholder to lose.
 */

/** The message and each of its plural forms, as `[suffixed key, text]`. */

describe('destructive confirmations name what they delete', () => {
  vaultIt('lists only locales that exist as pending', () => {
    const pending = DESTRUCTIVE_MESSAGES.flatMap((m) => Object.keys(m.pending ?? {}));
    expect(pending.filter((locale) => !locales.includes(locale))).toEqual([]);
  });

  it.each(cases)('%s %s carries what its call site passes', (locale, key, message) => {
    const found = forms(loadLocale(locale), key);
    expect(found.length).toBeGreaterThan(0);
    const missing = found
      .map(([name, text]) => [name, missingParams(text, message.params)] as const)
      .filter(([, params]) => params.length > 0);

    if (message.pending?.[locale]) {
      // An excused locale that now carries every parameter has outlived its excuse.
      expect(missing.length).toBeGreaterThan(0);
    } else {
      expect(missing).toEqual([]);
    }
  });
});

/**
 * The elevation backfill status line ships thirteen strings: seven of status,
 * four that say why the download is happening and what waits on it, and two
 * for the pause control and the paused state. Every
 * locale needs a real translation with the interpolation placeholders intact,
 * otherwise the line reads as English or renders a raw `{{count}}`. The retry
 * line counts activity tracks, so it is pluralised rather than one sentence for
 * every count.
 */

describe('elevation backfill strings', () => {
  describe.each(localesElevationBackfillStrings)('%s', (locale) => {
    const settings = settingsOf(locale);

    it.each(Object.keys(PLACEHOLDERSElevationBackfillStrings))(
      'keeps the placeholders of %s',
      (key) => {
        for (const placeholder of PLACEHOLDERSElevationBackfillStrings[key]) {
          expect(settings[key]).toContain(placeholder);
        }
      }
    );
  });
});

/**
 * Scenario: en-AU is written as Australian English for fun, tongue in cheek
 * and never mocking. An athlete who picks it reads Australian voice on the
 * screens they see most, and plain British English where a playful word would
 * get in the way of a fact or a decision.
 *
 * Voiced: prose, notices, empty states, celebrations, notifications, widget
 * copy and the message of a confirmation. As en-GB: labels (one or two words,
 * or Title Case), the title and button of every destructive confirmation, and
 * every placeholder. A confirmation still names everything en-GB names.
 *
 * Expected behaviour: a voiced label, a dropped placeholder, a softened
 * warning, a string too long for its layout or a retired slang term fails here.
 *
 * Spelling is not register and is guarded separately: en-GB is British, and
 * Australian and British orthography coincide across these strings.
 */

/**
 * Titles and buttons for an action that loses data. Listed rather than matched
 * on a pattern: a key whose name stops containing "delete" is still destructive.
 */

/**
 * What each voiced confirmation must still name, read off its en-GB wording:
 * the kinds of data it deletes and where they come back from.
 */

/** Short strings that are an empty state or a celebration, not a label. */

/**
 * Not register. en-GB's word names a different thing in Australian English, so
 * keeping it would be a mistranslation: football is a different sport here.
 */

/**
 * One string from each surface an athlete sees most. Each must read as en-AU,
 * so a bundle that falls back to en-GB on these screens fails here.
 */

/** A warning of permanent loss keeps a word as strong as en-GB's. */

/** Words a playful string may not use, because the rest of the UI does not. */

/** One or two words, or every word capitalised: a label rather than prose. */

describe('en-AU register', () => {
  vaultIt.each(DESTRUCTIVE_LABELS)('%s reads the same as en-GB', (key) => {
    expect(gb.get(key)).toBeDefined();
    expect(au.get(key)).toBe(gb.get(key));
  });

  vaultIt.each(Object.entries(CONFIRMATION_NAMES))(
    '%s still names what it deletes',
    (key, names) => {
      for (const name of names) expect(gb.get(key)).toMatch(name);
      const message = au.get(key) ?? '';
      expect(names.filter((name) => !name.test(message))).toEqual([]);
    }
  );

  vaultIt('keeps every label as en-GB, bar the listed short voice and vocabulary', () => {
    const allowed = new Set([...SHORT_VOICE, ...AUSTRALIAN_VOCABULARY]);
    const offenders = voiced
      .filter(([key]) => !allowed.has(key) && isLabel(gb.get(key) ?? ''))
      .map(([key, value]) => `${key}: ${gb.get(key)} -> ${value}`);
    expect(offenders).toEqual([]);
  });

  vaultIt('reads Australian on the surfaces an athlete sees most', () => {
    const plain = MOST_SEEN.filter((key) => au.get(key) === gb.get(key));
    expect(plain).toEqual([]);
  });

  vaultIt('keeps the short voice and the vocabulary', () => {
    const plain = [...SHORT_VOICE, ...AUSTRALIAN_VOCABULARY].filter(
      (key) => au.get(key) === gb.get(key)
    );
    expect(plain).toEqual([]);
  });

  it('carries exactly the placeholders en-GB carries', () => {
    const offenders = voiced
      .filter(([key, value]) => {
        const expected = placeholders(gb.get(key) ?? '');
        return placeholders(value).join(',') !== expected.join(',');
      })
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  vaultIt('keeps a warning of permanent loss as strong as en-GB', () => {
    const offenders = voiced
      .filter(([key, value]) => PERMANENT_GB.test(gb.get(key) ?? '') && !PERMANENT_AU.test(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  vaultIt('fits the layout en-GB fits', () => {
    const offenders = voiced
      .filter(([key, value]) => value.length > (gb.get(key) ?? '').length * 1.25 + 8)
      .map(([key, value]) => `${key}: ${gb.get(key)} -> ${value}`);
    expect(offenders).toEqual([]);
  });

  vaultIt('keeps the line breaks en-GB has', () => {
    const offenders = voiced
      .filter(([key, value]) => value.split('\n').length !== (gb.get(key) ?? '').split('\n').length)
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  vaultIt('drops every retired slang term', () => {
    const offenders = [...au.entries()]
      .filter(([, value]) => RETIRED.test(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });
});

vaultDescribe('enUsFollowsEnGb', () => {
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

  /** Spelling that simply differs between the orthographies. */

  /** Different words for the same thing, or a different register. */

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
    // (`persistence/fitness/derivations`, `cycling_eftp`), which is
    // intervals.icu's estimate from the power curve. The copy said "FTP setting"
    // and this test held it there.
    it('the FTP copy says what the generator reports, in both', () => {
      for (const bundle of [gb, us]) {
        expect(bundle.get('insights.methodology.ftpEstimation')).toContain('30 days earlier');
        expect(bundle.get('insights.methodology.ftpEstimation')).not.toContain('FTP setting over');
      }
    });
  });

  /**
   * Scenario: a British spelling is carried into en-US unchanged, which the
   * en-GB comparison cannot see because the two files then agree.
   *
   * Expected behaviour: no en-US string or en-US store text uses a British form.
   */

  // Words that end in the stems above and are spelt the same in American English.

  /** The listing's text files; the icon and screenshot images beside them are not text. */

  describe('en-US register', () => {
    it('uses no British spelling in any string', () => {
      const hits = flatten(enUS).flatMap(([key, value]) =>
        britishForms(value).map((w) => `${key}: ${w}`)
      );
      expect(hits).toEqual([]);
    });

    it('ignores interpolation identifiers in displayed strings', () => {
      expect(britishForms('{{metres}} m')).toEqual([]);
    });

    it('uses no British spelling in the store text', () => {
      const roots = [
        path.join(process.cwd(), STORE_DIR, 'fastlane', 'metadata', 'ios', 'en-US'),
        path.join(process.cwd(), STORE_DIR, 'fastlane', 'metadata', 'android', 'en-US'),
      ];
      const hits = roots.flatMap((root) =>
        storeFiles(root).flatMap((file) =>
          britishForms(fs.readFileSync(file, 'utf8')).map((w) => `${file}: ${w}`)
        )
      );
      expect(hits).toEqual([]);
    });

    it('flags the forms it exists to catch', () => {
      expect(
        britishForms('battery optimisation, Visualise, catalogue, analysed, analyzed')
      ).toEqual(['optimisation', 'Visualise', 'catalogue', 'analysed']);
    });

    it('flags the -our forms the en-GB base carries', () => {
      expect(britishForms('Harbour climb, honour, neighbouring, labour, flavour')).toEqual([
        'Harbour',
        'honour',
        'neighbouring',
        'labour',
        'flavour',
      ]);
    });

    it('leaves the -our words that are spelt the same in American English', () => {
      expect(britishForms('four hour your our tour source course')).toEqual([]);
    });

    it('flags doubled-l spellings and metre', () => {
      expect(
        britishForms(
          'Modelled travelling cancelled labelled levelled fuelled signalling metres modeled traveled canceled labeled leveled fueled signaling meters'
        )
      ).toEqual([
        'Modelled',
        'travelling',
        'cancelled',
        'labelled',
        'levelled',
        'fuelled',
        'signalling',
        'metres',
      ]);
    });
  });
});

vaultDescribe('libraryExportHomeStrings', () => {
  /**
   * Scenario: the library export is a complete copy for the athlete's own tools.
   * It keeps the home location and untrimmed tracks, so the privacy row and the
   * export pane both say so.
   */

  describe('library export keeps home', () => {
    it('names the library export on the privacy row', () => {
      const row = (resolvedLocale('en-GB').settings as unknown as Record<string, string>)
        .exportPrivacyDescription;
      expect(row).toMatch(/library export/i);
      expect(row).toMatch(/home/i);
    });

    it('warns on the export pane that tracks are untrimmed and home is included', () => {
      const note = (
        resolvedLocale('en-GB') as unknown as {
          connectPage: { export: { decryptedWarning: string } };
        }
      ).connectPage.export.decryptedWarning;
      expect(note).toMatch(/untrimmed/i);
      expect(note).toMatch(/home/i);
    });

    it.each(localesLibraryExportHomeStrings)(
      '%s keeps the radius placeholder on the privacy row',
      (locale) => {
        const row = readRaw(locale).settings?.exportPrivacyDescription;
        if (row !== undefined) expect(row).toContain('{{radius}}');
      }
    );
  });
});

vaultDescribe('metricLabelsDistinct', () => {
  /**
   * Scenario: the summary card names its supporting metrics with the translated
   * metric labels. A locale that gives two of them one word makes two tiles read
   * the same and speak one name for two different numbers.
   *
   * Expected behaviour: in every locale, the labels for these metrics are
   * pairwise distinct once the locale's fallback chain is applied.
   */

  describe('metric labels', () => {
    describe.each(localesMetricLabelsDistinct)('%s', (locale) => {
      it('gives each supporting metric its own label', () => {
        const labels = labelsOf(locale);
        const values = METRICS.map((key) => labels[key]);
        expect(new Set(values).size).toBe(METRICS.length);
      });
    });
  });
});

vaultDescribe('portugueseDiacritics', () => {
  /**
   * Scenario: `pt` and `pt-BR` strings were written without their accents, the
   * destructive confirmations among them ("nao pode ser desfeita", "sera excluido").
   * A missing accent can change the word: "e" for "é", "ha" for "há".
   *
   * Expected behaviour: no string in either bundle carries the unaccented form of a
   * word that Portuguese spells with a diacritic.
   */

  describe('Portuguese diacritics', () => {
    it('pt carries no unaccented form of an accented word', () => {
      expect(strippedStrings(pt)).toEqual([]);
    });

    it('pt-BR carries no unaccented form of an accented word', () => {
      expect(strippedStrings(ptBR)).toEqual([]);
    });

    it('the destructive account-change confirmation keeps its accents', () => {
      const message = flatten(ptBR).find(([k]) => k === 'alerts.disconnectAndClearMessage')?.[1];
      expect(message).toContain('Esta ação não pode ser desfeita');
    });
  });
});

/**
 * The detection preview ships thirty-six settings strings and two section
 * metric labels. Every locale needs a real translation with the interpolation
 * placeholders intact, otherwise the screen reads as English or renders a raw
 * `{{count}}`.
 */

describe('detection preview strings', () => {
  describe.each(localesPreviewStrings)('%s', (locale) => {
    const settings = blockOf(locale, 'settings');

    it.each(Object.keys(PLACEHOLDERSPreviewStrings))('keeps the placeholders of %s', (key) => {
      for (const placeholder of PLACEHOLDERSPreviewStrings[key]) {
        expect(settings[key]).toContain(placeholder);
      }
    });
  });
});

vaultDescribe('screenLiteralStrings', () => {
  /**
   * Scenario: screens that rendered English literals, or a count beside a bare
   * plural noun, must read from every locale, and a count of one must take the
   * singular form.
   */

  describe('screen literal strings', () => {
    describe.each(localesScreenLiteralStrings)('%s', (locale) => {
      it.each(KEYSScreenLiteralStrings)('has a non-empty %s', (key) => {
        const value = lookup(load(locale), key);
        expect(typeof value).toBe('string');
        expect((value as string).length).toBeGreaterThan(0);
      });

      it('interpolates both counts into the rescan before and after', async () => {
        const t = await translatorFor(locale);
        const line = t('settings.sectionsBeforeAfter', { before: 40, after: 42 });
        expect(line).toContain('40');
        expect(line).toContain('42');
        expect(line.indexOf('40')).toBeLessThan(line.indexOf('42'));
        expect(line).not.toContain('{{');
      });
    });

    it('reads the rescan before and after in English and German', async () => {
      expect(
        (await translatorFor('en-AU'))('settings.sectionsBeforeAfter', { before: 1, after: 3 })
      ).toBe('Sections before the rescan: 1. After: 3.');
      expect(
        (await translatorFor('de-DE'))('settings.sectionsBeforeAfter', { before: 1, after: 3 })
      ).toBe('Abschnitte vor dem Suchlauf: 1. Danach: 3.');
    });
  });
});

vaultDescribe('sectionWord', () => {
  describe('locale files never call a section a segment', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

    it.each(files)('%s has no value containing "segment"', (file) => {
      const hits: string[] = [];
      const walk = (node: unknown, trail: string) => {
        if (typeof node === 'string') {
          if (/segment/i.test(node)) hits.push(`${trail}: ${node}`);
        } else if (node && typeof node === 'object') {
          for (const [k, v] of Object.entries(node)) walk(v, `${trail}.${k}`);
        }
      };
      walk(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')), file);
      expect(hits).toEqual([]);
    });
  });
});

vaultDescribe('sessionExpiryStrings', () => {
  /**
   * The signed-out notice ships five strings. Every locale needs all of them,
   * the athlete line has to keep its placeholder, and none of it may sit there
   * in English. The event line names only the event, so a translation carrying
   * the old "please sign in again" tail would say it twice.
   *
   * There is one event line because there is one signal, a 401, and it cannot
   * tell an expiry from another device taking the token. A locale that
   * says either would be claiming something the server never said.
   */

  describe('session expiry strings', () => {
    describe.each(localesSessionExpiryStrings)('%s', (locale) => {
      const login = loginOf(locale);

      it('keeps the athlete placeholder', () => {
        expect(login.sessionRestoreAthlete).toContain('{{athleteId}}');
      });

      it('leaves the sign-in instruction to the restore line', () => {
        expect(login.sessionSignedOut).not.toContain(login.sessionRestore);
      });

      it('claims no expiry and no revocation', () => {
        expect(login.sessionSignedOut.toLowerCase()).not.toMatch(/expir|revok/);
        expect(login.sessionKeyRejected.toLowerCase()).not.toMatch(/expir|revok/);
      });

      it('names the key in the key line', () => {
        expect(login.sessionKeyRejected.toLowerCase()).toMatch(
          /api|kľúč|nøgle|schlüssel|clé|clave|chiave|sleutel|klucz|chave|キー|密钥/
        );
      });
    });
  });
});

vaultDescribe('setAsReferenceConfirmStrings', () => {
  /**
   * Using an attempt as a section's reference changes three things the athlete sees: the line the
   * section draws, the zero of the Ahead or behind view, and which rides match. The confirm must
   * name all three before the athlete accepts, in every locale.
   */

  describe('the use as reference confirm', () => {
    it('names the line, the plot and the recalculated matches in the source locale', () => {
      const message = confirmOf('en-GB');
      expect(message).toMatch(/\bline\b/);
      // The plot is named as the section panel names the view.
      expect(message).toMatch(/Ahead or behind/);
      expect(message).toMatch(/recalculated/);
    });

    it.each(localesSetAsReferenceConfirmStrings.filter((l) => !l.startsWith('en')))(
      'is translated from the current source in %s',
      (locale) => {
        const message = confirmOf(locale);
        expect(message).not.toBe(confirmOf('en-GB'));
        expect(message.split('\n\n')).toHaveLength(confirmOf('en-GB').split('\n\n').length);
      }
    );

    it.each(localesSetAsReferenceConfirmStrings)(
      'has the excluded attempt notice in %s',
      (locale) => {
        const sections = resolvedLocale(locale).sections as unknown as Record<string, string>;
        expect(sections.attemptExcluded).toBeTruthy();
      }
    );
  });
});

vaultDescribe('signInReassurance', () => {
  /**
   * Scenario: the sign-in screen stated that the athlete's data stays on the device on several lines,
   * the API key form, the Garmin form and the files caption, on top of the security note in the foot,
   * so one reassurance was read up to four times. The API key heading also said "instead", which
   * reads wrong once it sits in a list of ways in.
   *
   * Expected behaviour: the English sign-in copy outside the foot no longer restates the on-device
   * reassurance, and no locale still carries, on a sign-in key, the wording it had before that was
   * taken out (the old wording is listed below, so a rewrite that restores it fails here).
   */

  describe('sign-in reassurance', () => {
    it.each(SIGN_IN_COPY_KEYS)('%s in en-GB does not restate the on-device reassurance', (key) => {
      expect(String(valueAtSignInReassurance(resolvedLocale('en-GB'), key))).not.toMatch(
        ON_DEVICE_REASSURANCE
      );
    });

    const cases = Object.entries(RETIRED_WORDING).flatMap(([locale, keys]) =>
      Object.entries(keys).map(([key, stale]) => [locale, key, stale] as const)
    );

    it.each(cases)('%s %s no longer carries its old wording', (locale, key, stale) => {
      expect(valueAtSignInReassurance(resolvedLocale(locale), key)).not.toBe(stale);
    });
  });

  describe('sign-in warnings preserve the keep path', () => {
    it('tells a Danish athlete that signing in to the other account keeps the library', () => {
      expect(da.alerts.accountChangeUnknownDemoMessage).not.toMatch(/i stedet for at beholde/);
      expect(da.alerts.accountChangeUnknownDemoMessage).toMatch(
        /den konto først for at beholde det/
      );
    });

    it('addresses a German athlete as du and names the other account', () => {
      expect(deDE.alerts.accountChangeUnknownDemoMessage).not.toMatch(/\bSie\b|diesem Konto/);
      expect(deDE.alerts.accountChangeUnknownDemoMessage).toMatch(/dem anderen Konto/);
    });

    it('addresses the athlete as du when signing out and deleting local data', () => {
      expect(deDE.alerts.disconnectAndClearMessage).toMatch(/\bdich\b/);
      expect(deDE.alerts.disconnectAndClearMessage).not.toMatch(/\bSie\b/);
    });

    it('keeps the same form of address in the tile and background task messages', () => {
      expect(deDE.settings.tileCacheLimitHint).not.toMatch(/\bSie\b/);
      expect(deDE.settings.stillRunning).toMatch(/\bDu\b|\bdu\b/);
      expect(deDE.settings.stillRunning).not.toMatch(/\bSie\b/);
    });

    it('uses no formal possessive or dative anywhere in de-DE', () => {
      const offenders = flatten(deDE)
        .filter(([, value]) => FORMAL_FORM.test(value))
        .map(([key]) => key);
      expect(offenders).toEqual([]);
    });

    it('addresses the athlete as du in the notification consent text', () => {
      expect(deDE.notifications.privacy.brief).not.toMatch(/\bSie\b/);
      expect(deDE.notifications.privacy.brief).toMatch(/\bdu\b|\bdein/);
    });
  });
});

vaultDescribe('streamBackfillStrings', () => {
  /**
   * The stream backfill row ships six strings: the label, a pluralised count of
   * what is owed, the progress line, and the two controls. A locale missing one
   * renders the row half in English, and a placeholder dropped in translation
   * renders a raw `{{count}}` next to a Download button.
   */

  describe('stream backfill strings', () => {
    describe.each(localesStreamBackfillStrings)('%s', (locale) => {
      const settings = settingsOf(locale);

      it.each(Object.keys(PLACEHOLDERSStreamBackfillStrings))(
        'keeps the placeholders of %s',
        (key) => {
          for (const placeholder of PLACEHOLDERSStreamBackfillStrings[key]) {
            expect(settings[key]).toContain(placeholder);
          }
        }
      );
    });
  });
});

vaultDescribe('strengthAndPatternStrings', () => {
  /**
   * Scenario: the strength panels and the pattern card were written in English
   * straight into the components, so a non-English athlete reads English there
   * and nowhere else. The body-type note also said the diagram was chosen "at
   * random" when the code always falls back to male.
   * Expected behaviour: every string these three components draw comes from a
   * key, the reference locale carries it (and so every locale, through
   * translations.test.ts), and the fallback note says default rather than random.
   * That a component calls `t` with a key the bundle holds is lint-translation-keys.mjs.
   */

  describe('the strength and pattern strings', () => {
    it.each(KEYSStrengthAndPatternStrings)('%s exists in en-AU', (key) => {
      expect(typeof lookupStrengthAndPatternStrings(en as Record<string, unknown>, key)).toBe(
        'string'
      );
    });

    // Every other locale is held to the reference one in translations.test.ts,
    // so no one reads English here alone.
    it('exists in the reference locale', () => {
      const bundle = JSON.parse(fs.readFileSync(path.join(LOCALES, 'en-GB.json'), 'utf8'));
      expect(
        KEYSStrengthAndPatternStrings.filter(
          (key) => typeof lookupStrengthAndPatternStrings(bundle, key) !== 'string'
        )
      ).toEqual([]);
    });

    it('calls the fallback body type a default, not a random choice', () => {
      const note = lookupStrengthAndPatternStrings(
        en as Record<string, unknown>,
        'strength.bodyTypeDefault'
      ) as string;

      expect(note.toLowerCase()).not.toContain('random');
    });
  });
});

vaultDescribe('syncErrorReasonStrings', () => {
  /**
   * Scenario: the sync banner names why a sync failed. The engine classifies the
   * failure and hands over a reason; the banner turns that into a line.
   *
   * Expected behaviour: every reason the engine can produce has a real
   * translation in every locale. A missing one falls back to the
   * engine's own English, which is the bug this replaced.
   */

  describe('sync error reason strings', () => {
    it('has a key for every reason the engine can produce', () => {
      const members = Object.values(FfiSyncErrorReason).filter((v) => typeof v === 'number');
      expect(KEYSSyncErrorReasonStrings).toHaveLength(members.length);
    });

    describe.each(localesSyncErrorReasonStrings)('%s', (locale) => {
      const reasons = reasonsOf(locale);

      it('names no reason the engine cannot produce', () => {
        expect(Object.keys(reasons).sort()).toEqual([...KEYSSyncErrorReasonStrings].sort());
      });
    });
  });
});

vaultDescribe('syncStepStrings', () => {
  /**
   * Scenario: the sync line names the endpoint the engine is on. The engine
   * reports the step as a token and the bundle turns it into a line, for the
   * same reason the failure reason is handled that way.
   *
   * Expected behaviour: every step the engine can report has a real translation
   * in every locale, and the line that carries the step counts keeps
   * its placeholders. A missing one leaves an athlete reading a raw key.
   */

  describe('sync step strings', () => {
    it('has a key for every step the engine can report', () => {
      const members = Object.values(FfiSyncStep).filter((v) => typeof v === 'number');
      expect(KEYSSyncStepStrings).toHaveLength(members.length);
    });

    /** The defect: the counters count steps, and the line called them activities. */
    it('counts steps without calling them activities', () => {
      const english = settingsOfSyncStepStrings('en-GB');
      expect(english.syncActivitiesProgress).toBeUndefined();
      expect(english.syncStepProgress).toBe('{{label}} (step {{completed}} of {{total}})');
    });

    /** Every English line says whose data the step is fetching, not just what. */
    it.each(ENGLISH_LOCALES)('%s names whose data each step fetches', (locale) => {
      const steps = stepsOf(locale);
      const impersonal = KEYSSyncStepStrings.filter((k) => !steps[k].includes('your'));
      expect(impersonal).toEqual([]);
    });

    describe.each(localesSyncStepStrings)('%s', (locale) => {
      const steps = stepsOf(locale);
      const progress = settingsOfSyncStepStrings(locale).syncStepProgress as string;

      it('names no step the engine cannot report', () => {
        expect(Object.keys(steps).sort()).toEqual([...KEYSSyncStepStrings].sort());
      });

      it('keeps the placeholders of the step count', () => {
        for (const placeholder of ['{{label}}', '{{completed}}', '{{total}}']) {
          expect(progress).toContain(placeholder);
        }
      });

      it('keeps the placeholders of the per-activity count', () => {
        const itemsProgress = settingsOfSyncStepStrings(locale).syncStepItemsProgress as string;
        for (const placeholder of [
          '{{label}}',
          '{{completed}}',
          '{{total}}',
          '{{itemsDone}}',
          '{{itemsTotal}}',
        ]) {
          expect(itemsProgress).toContain(placeholder);
        }
      });

      /** "(8 of 10)" beside a noun reads as a count of that noun; the step word stops it. */
      it('says the counter is a step', () => {
        expect(progress).toContain(STEP_WORD[locale]);
      });

      /**
       * The defect: "Checking what is missing" named nothing and read as a
       * fault. Every locale's census line says what it lists and where from.
       */
      it('names the source the census lists', () => {
        expect(steps.census).toContain('intervals.icu');
      });
    });
  });
});

vaultDescribe('tableTennisLabel', () => {
  describe('de-CH table tennis label', () => {
    it('does not use the Swiss German word for table football', () => {
      expect(deCH.activityTypes.TableTennis).not.toMatch(/töggel/i);
    });
  });
});

vaultDescribe('timeCountPlurals', () => {
  /**
   * Scenario: a count of one rendered through the shared time keys must use the
   * singular form of each locale ("1 year", not "1 years"), and the plural
   * categories a locale distinguishes must each have a form.
   */

  describe('time count plural forms', () => {
    describe.each(localesTimeCountPlurals)('%s', (locale) => {
      it.each(KEYSTimeCountPlurals)(
        '%s resolves for one and for many without a raw key',
        async (key) => {
          const t = await translatorForTimeCountPlurals(locale);
          for (const count of [1, 2, 5, 22]) {
            const out = t(key, count);
            expect(out).not.toBe(key);
            expect(out).toContain(String(count));
          }
        }
      );
    });

    describe.each(localesTimeCountPlurals.filter((l) => l.startsWith('en')))(
      '%s singular',
      (locale) => {
        it.each(KEYSTimeCountPlurals)('%s renders one in the singular', async (key) => {
          const t = await translatorForTimeCountPlurals(locale);
          expect(t(key, 1)).toBe(SINGULAR_BY_LANGUAGE.en[key]);
          expect(t(key, 2)).toMatch(/^2 (years|days)/);
        });
      }
    );

    it.each(['de-DE', 'de-CH', 'es', 'es-ES', 'es-419', 'fr', 'it', 'nl', 'pt', 'pt-BR', 'da'])(
      '%s uses a distinct singular for a count of one',
      async (locale) => {
        const t = await translatorForTimeCountPlurals(locale);
        for (const key of KEYSTimeCountPlurals) {
          const one = t(key, 1).replace('1', '#');
          const many = t(key, 2).replace('2', '#');
          if (locale === 'de-CH' && key === 'time.yearsCount') continue;
          if (locale === 'nl' && key === 'time.yearsCount') continue;
          if (locale === 'da' && key === 'time.yearsCount') continue;
          expect(one).not.toBe(many);
        }
      }
    );

    it('pl separates one from few, and few from many for years', async () => {
      const t = await translatorForTimeCountPlurals('pl');
      const form = (key: string, n: number) => t(key, n).replace(String(n), '#');
      for (const key of KEYSTimeCountPlurals) {
        expect(form(key, 1)).not.toBe(form(key, 2));
      }
      expect(form('time.yearsCount', 2)).not.toBe(form('time.yearsCount', 5));
      expect(form('time.yearsCount', 22)).toBe(form('time.yearsCount', 2));
    });
  });
});

vaultDescribe('tourShowMeTips', () => {
  /**
   * Scenario: a tour slide offers Show Me and the athlete taps it. The tour
   * navigates to the feature and leaves the return pill on screen.
   *
   * Expected behaviour: every slide that offers Show Me lands with a tip on that
   * pill saying what to do there, in every locale. A slide that navigated with no
   * tip left the athlete on a screen with nothing to try.
   */

  describe('the tour Show Me tips', () => {
    it('gives every slide that offers Show Me a tip', () => {
      const missing = showMeSlides
        .filter((slide) => slide.showMeTip === undefined)
        .map((slide) => slide.titleKey);
      expect(missing).toEqual([]);
    });

    it('gives each landing its own tip', () => {
      const tips = showMeSlides.map((slide) => slide.showMeTip);
      expect(new Set(tips).size).toBe(tips.length);
    });

    describe.each(localesTourShowMeTips)('%s', (locale) => {
      const bundle = resolvedLocale(locale);
      const reference = resolvedLocale('en-GB');

      it.each(showMeSlides.map((slide) => [slide.titleKey, slide.showMeTip ?? '']))(
        'has a translated tip for %s',
        (_title, tipKey) => {
          const tip = lookupTourShowMeTips(bundle, tipKey);
          expect(`${locale} ${typeof tip}`).toBe(`${locale} string`);
          expect((tip as string).trim().length).toBeGreaterThan(0);
          if (!ENGLISH.test(locale)) {
            expect(`${locale} ${tip as string}`).not.toBe(
              `${locale} ${lookupTourShowMeTips(reference, tipKey) as string}`
            );
          }
        }
      );
    });
  });
});

describe('translations', () => {
  /**
   * Translation Completeness Test
   *
   * This test ensures:
   * 1. All resolved locales have the same keys as the reference locale (en-GB)
   * (Keys used in source are checked by scripts/lint-translation-keys.mjs.)
   *
   * It helps identify missing translations and track progress for new languages.
   *
   * Run with: npx jest translations.test.ts
   */

  // Reference locale (the source of truth)

  // Path to locales directory

  /**
   * Recursively get all keys from a nested object
   */

  /**
   * Get value at a dot-notation path in an object
   */

  /**
   * Load the strings visible after the locale's fallback chain.
   */

  /**
   * The bundle as the file holds it, before any fallback chain fills a key in.
   */

  /**
   * Get all available locale files
   */

  /** The language a locale tag belongs to: the part before its region or script. */

  /**
   * The keys a locale's fallback chain fills from a bundle in another language. The chain's steps
   * in the locale's own language count as its translation; any other step supplies the key in a
   * different language, which the locale shows under its own name.
   */

  /** The reference bundle, or a throw naming the missing file, so no describe branches on it. */

  vaultTest('reference locale exists', () => {
    expect(loadLocaleTranslations(REFERENCE_LOCALE)).not.toBeNull();
  });

  describe('Translation Completeness', () => {
    const referenceKeys = getAllKeys(referenceLocale());
    const availableLocales = getAvailableLocales();

    test(`Reference locale (${REFERENCE_LOCALE}) should have translations`, () => {
      expect(referenceKeys.length).toBeGreaterThan(0);
    });

    // Each non-reference locale must resolve every reference key.
    test.each(availableLocales.filter((l) => l !== REFERENCE_LOCALE))(
      '%s exists and has every reference key',
      (locale) => {
        const localeData = loadLocaleTranslations(locale);
        expect(localeData).not.toBeNull();

        const localeKeys = getAllKeys(localeData as Record<string, unknown>);
        const missingKeys = referenceKeys.filter((key) => !localeKeys.includes(key));
        expect(missingKeys).toEqual([]);
      }
    );

    // Key parity above reads the fallback chain, so a key the locale lacks passes from English.
    // Here each key must be held by the locale's own file or a same-language step of its chain.
    test.each(availableLocales.filter((l) => l !== REFERENCE_LOCALE))(
      '%s holds every reference key in its own language',
      (locale) => {
        expect(keysFilledFromOtherLanguage(locale, referenceKeys)).toEqual([]);
      }
    );

    // A key deleted from the reference bundle stays in a locale's own file unless something names it.
    // A plural form a language selects (`_few`, `_many`) counts as its base key, which the reference
    // bundle holds under the forms English uses.
    vaultTest.each(availableLocales.filter((l) => l !== REFERENCE_LOCALE))(
      '%s has no key the reference locale lacks',
      (locale) => {
        const stripPlural = (key: string) => key.replace(PLURAL_SUFFIX, '');
        const referenceBases = new Set(referenceKeys.map(stripPlural));
        const ownKeys = getAllKeys(rawLocale(locale));
        expect(ownKeys.filter((key) => !referenceBases.has(stripPlural(key)))).toEqual([]);
      }
    );

    // An empty value keeps its key, so key parity passes and the screen renders a blank label.
    test.each(availableLocales)('%s gives every key a non-empty string', (locale) => {
      const localeData = loadLocaleTranslations(locale) as Record<string, unknown>;
      const blank = getAllKeys(localeData).filter((key) => {
        const value = getValueAtPath(localeData, key);
        return typeof value !== 'string' || value.trim().length === 0;
      });
      expect(blank).toEqual([]);
    });

    // Placeholders and plural forms per locale belong to the locale bundle guard, which reads each
    // bundle without the English fallback filling a missing form in.

    vaultTest.each(availableLocales.filter((l) => !ENGLISH_LOCALES.includes(l)))(
      '%s translates every leaf or records why its en-US value is accepted',
      (locale) => {
        const reference = loadLocaleTranslations('en-US') as Record<string, unknown>;
        const localeData = loadLocaleTranslations(locale) as Record<string, unknown>;
        const copied = getAllKeys(localeData).filter(
          (key) => getValueAtPath(localeData, key) === getValueAtPath(reference, key)
        );
        const accepted: Record<string, string> =
          acceptedIdenticalValues[locale as keyof typeof acceptedIdenticalValues] ?? {};
        expect(copied.filter((key) => !accepted[key]?.trim())).toEqual([]);
      }
    );

    vaultTest.each(availableLocales.filter((l) => !ENGLISH_LOCALES.includes(l)))(
      '%s accepts only live leaves identical to en-US',
      (locale) => {
        const reference = loadLocaleTranslations('en-US') as Record<string, unknown>;
        const localeData = loadLocaleTranslations(locale) as Record<string, unknown>;
        const accepted: Record<string, string> =
          acceptedIdenticalValues[locale as keyof typeof acceptedIdenticalValues] ?? {};
        const stale = Object.keys(accepted).filter((key) => {
          const value = getValueAtPath(localeData, key);
          return typeof value !== 'string' || value !== getValueAtPath(reference, key);
        });
        expect(stale).toEqual([]);
      }
    );
  });

  // Strings that stay singular-form because something other than i18next resolves them. Each needs its reason.

  describe('Count strings carry plural forms', () => {
    const availableLocales = getAvailableLocales();
    vaultTest.each(availableLocales)(
      '%s has no {{count}} string without a plural suffix',
      (locale) => {
        const data = loadLocaleTranslations(locale) as Record<string, unknown>;
        const bare = getAllKeys(data).filter((key) => {
          const value = getValueAtPath(data, key);
          return (
            typeof value === 'string' &&
            value.includes('{{count}}') &&
            !PLURAL_SUFFIX.test(key) &&
            !BARE_COUNT_ALLOWLIST[key]
          );
        });
        expect(bare).toEqual([]);
      }
    );
  });
});

vaultDescribe('figure origin copy', () => {
  /**
   * Scenario: the lines that say who worked a figure out name each origin a library holds, and no
   * line about a ride Veloq scored mentions Garmin files.
   *
   * Expected behaviour: every locale holds each of these keys and none of the replaced ones.
   */
  const held = [
    'activity.provenance.veloqNumbers',
    'fitnessScreen.provenanceVeloq',
    'fitnessScreen.methodVeloq',
    'fitnessScreen.methodIntervals',
    'fitnessScreen.methodBoth',
    'insights.explanation.sourcesActivities',
    'insights.explanation.sourcesFiguresIntervals',
    'insights.explanation.sourcesFiguresVeloq',
    'insights.explanation.sourcesFiguresBoth',
    'insights.explanation.sourcesHrvIntervals',
    'insights.explanation.sourcesHrvGarmin',
    'insights.explanation.sourcesHrvHealth',
    'insights.explanation.sourcesDetail',
  ];
  const removed = [
    'fitnessScreen.provenanceGarmin',
    'fitnessScreen.methodGarmin',
    'insights.explanation.sources',
    'insights.explanation.sourcesGarmin',
    'insights.explanation.sourcesVeloq',
    'insights.explanation.sourcesVeloqGarmin',
  ];
  const ofVeloqAlone = [
    'activity.provenance.veloqNumbers',
    'fitnessScreen.provenanceVeloq',
    'fitnessScreen.methodVeloq',
  ];

  it('is complete in every locale, with the replaced keys gone', () => {
    const problems: string[] = [];
    for (const locale of locales) {
      const bundle = resolvedLocale(locale) as unknown as Record<string, unknown>;
      for (const key of held) {
        const line = getValueAtPath(bundle, key);
        if (typeof line !== 'string' || line.trim() === '') problems.push(`${locale} ${key}`);
        else if (ofVeloqAlone.includes(key) && /Garmin|intervals\.icu/.test(line)) {
          problems.push(`${locale} ${key} names a source`);
        }
      }
      for (const key of removed) {
        if (getValueAtPath(bundle, key) !== undefined) problems.push(`${locale} still has ${key}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('sport names', () => {
  it('names every sport type the engine declares in en-GB', () => {
    const named = new Set(Object.keys(enGB.activityTypes));
    expect(ACTIVITY_TYPES.filter((type) => !named.has(type))).toEqual([]);
  });
});

const NOTICE_WORDS = ['offline', 'paused', 'updating'] as const;

function noticeWordsOf(locale: string): Partial<Record<(typeof NOTICE_WORDS)[number], string>> {
  const raw = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf8')) as {
    notice?: Partial<Record<(typeof NOTICE_WORDS)[number], string>>;
  };
  return raw.notice ?? {};
}

vaultDescribe('the status notice words', () => {
  // A regional file repeating its base's word is a guard failure, so it leaves the word to the base.
  it.each(locales)(
    '%s holds each notice word in its own file or inherits it from its base, one or two words long',
    (locale) => {
      const chain = [locale, ...(LOCALE_FALLBACKS[locale as SupportedLocale] ?? [])];
      for (const key of NOTICE_WORDS) {
        const holder = chain.find((name) => noticeWordsOf(name)[key] !== undefined);
        expect(holder).toBeDefined();
        const word = noticeWordsOf(holder!)[key]!;
        expect(word.trim().split(/\s+/).length).toBeLessThanOrEqual(2);
      }
    }
  );
});
