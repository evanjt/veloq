// Every source rule by the name `--rule` takes, in the order the guard runs them.

import countedTranslation from './counted-translation.mjs';
import joinedTranslations from './joined-translations.mjs';
import staticLoadingGlyph from './static-loading-glyph.mjs';
import chromeGlyphs from './chrome-glyphs.mjs';
import loneSpinnerInPadding from './lone-spinner-in-padding.mjs';
import coverageHooksRead from './coverage-hooks-read.mjs';
import pickerDefaultPeriod from './picker-default-period.mjs';
import insightTargets from './insight-targets.mjs';
import nativeHeader from './native-header.mjs';
import largeTitleScroll from './large-title-scroll.mjs';
import glyphStacks from './glyph-stacks.mjs';
import groundTokenText from './ground-token-text.mjs';
import darkCounterpart from './dark-counterpart.mjs';
import dimmedText from './dimmed-text.mjs';
import disabledInkContent from './disabled-ink-content.mjs';
import metricsOneWriter from './metrics-one-writer.mjs';
import oneLibraryOpen from './one-library-open.mjs';
import oneBack from './one-back.mjs';
import oneTextField from './one-text-field.mjs';
import sharedImportCycles from './shared-import-cycles.mjs';
import sharedUiAccessibility from './shared-ui-accessibility.mjs';
import bannerLiveRegion from './banner-live-region.mjs';
import selectedStateAccessibility from './selected-state-accessibility.mjs';
import decorativeIcons from './decorative-icons.mjs';
import invertColorsOptOut from './invert-colors-opt-out.mjs';
import noGeocoding from './no-geocoding.mjs';
import egressHosts from './egress-hosts.mjs';
import keptBackupKey from './kept-backup-key.mjs';
import unusedI18nKeys from './unused-i18n-keys.mjs';
import connectToggleControls from './connect-toggle-controls.mjs';
import connectNewTab from './connect-new-tab.mjs';
import connectAlertOwner from './connect-alert-owner.mjs';
import connectIconButtons from './connect-icon-buttons.mjs';
import connectPageTitles from './connect-page-titles.mjs';
import connectTerms from './connect-terms.mjs';
import maestroOpenLink from './maestro-open-link.mjs';
import writeTransactions from './write-transactions.mjs';
import testContrastCopies from './test-contrast-copies.mjs';
import connectRootScale from './connect-root-scale.mjs';
import handsetAppId from './handset-app-id.mjs';
import routeDefaultExports from './route-default-exports.mjs';
import sheetCardNavigation from './sheet-card-navigation.mjs';

export const RULES = {
  'counted-translation': countedTranslation,
  'joined-translations': joinedTranslations,
  'static-loading-glyph': staticLoadingGlyph,
  'chrome-glyphs': chromeGlyphs,
  'lone-spinner-in-padding': loneSpinnerInPadding,
  'coverage-hooks-read': coverageHooksRead,
  'picker-default-period': pickerDefaultPeriod,
  'insight-targets': insightTargets,
  'native-header': nativeHeader,
  'large-title-scroll': largeTitleScroll,
  'glyph-stacks': glyphStacks,
  'ground-token-text': groundTokenText,
  'dark-counterpart': darkCounterpart,
  'dimmed-text': dimmedText,
  'disabled-ink-content': disabledInkContent,
  'metrics-one-writer': metricsOneWriter,
  'one-library-open': oneLibraryOpen,
  'one-back': oneBack,
  'one-text-field': oneTextField,
  'shared-import-cycles': sharedImportCycles,
  'shared-ui-accessibility': sharedUiAccessibility,
  'banner-live-region': bannerLiveRegion,
  'selected-state-accessibility': selectedStateAccessibility,
  'decorative-icons': decorativeIcons,
  'invert-colors-opt-out': invertColorsOptOut,
  'no-geocoding': noGeocoding,
  'egress-hosts': egressHosts,
  'kept-backup-key': keptBackupKey,
  'unused-i18n-keys': unusedI18nKeys,
  'connect-toggle-controls': connectToggleControls,
  'connect-new-tab': connectNewTab,
  'connect-alert-owner': connectAlertOwner,
  'connect-icon-buttons': connectIconButtons,
  'connect-page-titles': connectPageTitles,
  'connect-terms': connectTerms,
  'maestro-open-link': maestroOpenLink,
  'write-transactions': writeTransactions,
  'test-contrast-copies': testContrastCopies,
  'connect-root-scale': connectRootScale,
  'handset-app-id': handsetAppId,
  'route-default-exports': routeDefaultExports,
  'sheet-card-navigation': sheetCardNavigation,
};
