import React, { useCallback, useRef } from 'react';
import { View, StyleSheet, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { openSheet } from '@/shared/app/sheetRequest';
import { offerCrashLog } from '@/shared/app/supportLinks';
import { buildCommit, formatVersionLine } from '@/shared/format/buildStamp';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import { Row, RowGroup, SectionTitle, SwitchRow, Txt } from '@/shared/ui';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { Icon } from '@/shared/ui/Icon';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { experimentalOnCount } from '@/features/settings/lib/experimental';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';
import { SpokeRow } from './SpokeRow';
import {
  SECTION_ROW_STYLES,
  SECTION_ROW_STYLE_LABEL,
  SECTION_ROW_STYLE_NAMES,
} from '../lib/sectionRowStyles';

const UNLOCK_TAPS = 5;
const UNLOCK_WINDOW_MS = 6000;

/** Five taps on the version line unlock the debug switch, each within six seconds of the last. */
function useVersionUnlockTap(): () => void {
  const debugUnlocked = useDebugStore((s) => s.unlocked);
  const tapCount = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  return useCallback(() => {
    if (debugUnlocked) return;
    tapCount.current += 1;
    clearTimeout(tapTimer.current);
    if (tapCount.current >= UNLOCK_TAPS) {
      tapCount.current = 0;
      useDebugStore.getState().unlock();
    } else {
      tapTimer.current = setTimeout(() => {
        tapCount.current = 0;
      }, UNLOCK_WINDOW_MS);
    }
  }, [debugUnlocked]);
}

/** Development builds only: how a section with no typed name reads in the Sections list. */
function SectionRowStylePicker() {
  const style = useDebugStore((s) => s.sectionRowStyle);
  const setStyle = useDebugStore((s) => s.setSectionRowStyle);
  const load = useDebugStore((s) => s.loadSectionRowStyle);
  React.useEffect(() => {
    void load();
  }, [load]);
  const next =
    SECTION_ROW_STYLES[(SECTION_ROW_STYLES.indexOf(style) + 1) % SECTION_ROW_STYLES.length] ??
    'today';
  return (
    <Row
      testID="settings-section-row-style"
      behaviour="act"
      accessibilityLabel={SECTION_ROW_STYLE_LABEL}
      onPress={() => void setStyle(next)}
    >
      <View style={styles.rowInfo}>
        <Txt role="bodyBold">{SECTION_ROW_STYLE_LABEL}</Txt>
        <Text testID="settings-section-row-style-value" style={styles.rowDescription}>
          {SECTION_ROW_STYLE_NAMES[style]}
        </Text>
      </View>
    </Row>
  );
}

/**
 * The developer group the settings hub ends on, and the version line below it. Experimental
 * features and the crash log always show; the debug switch and the dashboard show once unlocked.
 */
export function DeveloperSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const debugUnlocked = useDebugStore((s) => s.unlocked);
  const debugEnabled = useDebugStore((s) => s.enabled);
  const setDebugEnabled = useDebugStore((s) => s.setEnabled);
  const experimentalOn = useDebugStore((s) => experimentalOnCount(s));
  const handleVersionTap = useVersionUnlockTap();

  const crashLogAnchor = useRef<ViewInstance>(null);
  const handleShareCrashLog = useCallback(() => offerCrashLog(t, crashLogAnchor), [t]);
  const handleViewCrashLog = useCallback(() => void openSheet('sheets/crash-log', null), []);

  const versionLine = formatVersionLine(Constants.expoConfig?.version ?? '0.0.1', buildCommit());
  const textColor = isDark ? darkColors.textPrimary : colors.textPrimary;
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <>
      <SectionTitle
        level="group"
        testID="settings-group-developer"
        style={settingsStyles.groupLabel}
      >
        {t('about.developer')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <SpokeRow
            route="experimental"
            icon="flask-outline"
            subtitle={
              experimentalOn === 0
                ? t('common.off')
                : t('experimental.onCount', { count: experimentalOn })
            }
            testID="settings-nav-experimental"
          />

          <Row
            testID="support-crash-log"
            ref={crashLogAnchor}
            behaviour="act"
            accessibilityLabel={t('support.shareCrashLog')}
            onPress={handleShareCrashLog}
          >
            <Icon name="bug-outline" size={iconSize.md} color={mutedColor} />
            <Text style={[styles.crashLogText, { color: textColor }]}>
              {t('support.shareCrashLog')}
            </Text>
            <ChromeIcon name="share" size={iconSize.md} color={mutedColor} />
          </Row>

          <Row
            testID="support-view-crash-log"
            behaviour="navigate"
            accessibilityLabel={t('support.viewCrashLog')}
            onPress={handleViewCrashLog}
          >
            <Icon name="file-document-outline" size={iconSize.md} color={mutedColor} />
            <Text style={[styles.crashLogText, { color: textColor }]}>
              {t('support.viewCrashLog')}
            </Text>
          </Row>

          {debugUnlocked || debugEnabled ? (
            <SwitchRow
              title={t('settings.debugMode')}
              description={t('settings.debugModeDescription')}
              value={debugEnabled}
              onValueChange={setDebugEnabled}
              testID="settings-debug-switch"
            />
          ) : null}

          {debugEnabled ? (
            <Row
              testID="settings-developer-dashboard-link"
              behaviour="navigate"
              accessibilityLabel={t('settings.developerDashboard')}
              onPress={() => navigateTo('/debug')}
            >
              <View style={styles.rowInfo}>
                <Txt role="bodyBold">{t('settings.developerDashboard')}</Txt>
                <Text style={[styles.rowDescription, isDark && styles.rowDescriptionDark]}>
                  {t('settings.developerDashboardDescription')}
                </Text>
              </View>
            </Row>
          ) : null}
        </RowGroup>
      </SettingsCard>

      {__DEV__ ? <SectionRowStylePicker /> : null}

      <Row
        testID="settings-version-text"
        behaviour="act"
        accessibilityLabel={`${t('about.version')} ${versionLine}`}
        onPress={handleVersionTap}
      >
        <Text style={[styles.versionText, { color: mutedColor }]}>
          {t('about.version')} {versionLine}
        </Text>
      </Row>
    </>
  );
}

const styles = StyleSheet.create({
  rowInfo: {
    flex: 1,
    marginRight: spacing.md,
  },
  rowDescription: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  rowDescriptionDark: {
    color: darkColors.textSecondary,
  },
  versionText: {
    ...typography.body,
    flex: 1,
  },
  crashLogText: {
    ...typography.body,
    flex: 1,
  },
});
