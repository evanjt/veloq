import React, { useCallback, useRef } from 'react';
import { View, StyleSheet, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { offerCrashLog } from '@/shared/app/supportLinks';
import { buildCommit, formatVersionLine } from '@/shared/format/buildStamp';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import { Row, RowGroup, SwitchRow } from '@/shared/ui';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { Icon } from '@/shared/ui/Icon';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { settingsStyles } from './settingsStyles';

const UNLOCK_TAPS = 5;
const UNLOCK_WINDOW_MS = 2000;

/** Five taps on the version row unlock the developer rows, each within two seconds of the last. */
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

/** The version and the rows an athlete rarely needs, kept off the settings index. */
export function DeveloperRows() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const debugUnlocked = useDebugStore((s) => s.unlocked);
  const debugEnabled = useDebugStore((s) => s.enabled);
  const setDebugEnabled = useDebugStore((s) => s.setEnabled);
  const handleVersionTap = useVersionUnlockTap();

  const crashLogAnchor = useRef<ViewInstance>(null);
  const handleShareCrashLog = useCallback(() => offerCrashLog(t, crashLogAnchor), [t]);

  const versionLine = formatVersionLine(Constants.expoConfig?.version ?? '0.0.1', buildCommit());
  const textColor = isDark ? darkColors.textPrimary : colors.textPrimary;
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <RowGroup>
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

      <Row
        testID="settings-experimental-dashboard-link"
        behaviour="navigate"
        accessibilityLabel={t('settings.experimentalFeatures')}
        onPress={() => navigateTo('/experimental')}
      >
        <View style={styles.rowInfo}>
          <Text style={[styles.rowLabel, isDark && settingsStyles.textLight]}>
            {t('settings.experimentalFeatures')}
          </Text>
          <Text style={[styles.rowDescription, isDark && styles.rowDescriptionDark]}>
            {t('settings.experimentalDashboardDescription')}
          </Text>
        </View>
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
            <Text style={[styles.rowLabel, isDark && settingsStyles.textLight]}>
              {t('settings.developerDashboard')}
            </Text>
            <Text style={[styles.rowDescription, isDark && styles.rowDescriptionDark]}>
              {t('settings.developerDashboardDescription')}
            </Text>
          </View>
        </Row>
      ) : null}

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
    </RowGroup>
  );
}

const styles = StyleSheet.create({
  rowInfo: {
    flex: 1,
    marginRight: spacing.md,
  },
  rowLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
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
    ...typography.bodySmallBold,
    flex: 1,
  },
});
