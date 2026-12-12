import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import {
  rescanRefusalKey,
  useRetiredSectionCount,
  useRouteSettings,
  useSectionRescan,
} from '@/features/routes';
import {
  composeAccessibilityLabel,
  NavRow,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  StatusLine,
  Txt,
} from '@/shared/ui';
import { Spinner } from '@/shared/ui/Spinner';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { SettingsCard, SettingsScreen } from '@/features/settings';
import { navigateTo } from '@/shared/app/navigation';
import { confirmAction } from '@/shared/ui/dialog';

function DetectionSettingsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  const routeMatchingEnabled = useRouteSettings((s) => s.settings.enabled);
  const setRouteMatchingEnabled = useRouteSettings((s) => s.setEnabled);
  const retiredCount = useRetiredSectionCount();
  const palette = isDark ? darkColors : colors;
  const textSecondary = palette.textSecondary;
  const danger = palette.errorText;

  const {
    forceRescan,
    isScanning,
    cancelScan,
    result: rescanResult,
    failed: rescanFailed,
    stillRunning: rescanStillRunning,
    refusal: rescanRefusal,
  } = useSectionRescan();

  // The confirm dialog's Reanalyse used to drop the engine's answer, so a
  // refused rescan closed the alert and showed nothing at all.
  const refusalKey = rescanRefusalKey(rescanRefusal);

  const handleRescan = useCallback(() => {
    confirmAction({
      title: t('settings.reanalyzeSections'),
      message: t('settings.reanalyzeWarning'),
      confirmLabel: t('settings.reanalyzeSections'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => forceRescan(),
    });
  }, [t, forceRescan]);

  // While a scan runs the row is its own Cancel, so there is one target for the
  // one action and the spinner marks the work.
  const rescanTitle = isScanning ? t('common.cancel') : t('settings.reanalyzeSections');
  const describing = t('settings.reanalyzeDescription');
  // A line the run produced replaces the describing line until the next action.
  const rescanSettled =
    rescanResult !== null || refusalKey !== null || rescanStillRunning || rescanFailed;

  return (
    <ScreenSafeAreaView testID="detection-settings-screen">
      <SettingsScreen>
        <SettingsCard>
          <SwitchRow
            icon="map-marker-path"
            title={t('settings.routeMatching')}
            value={routeMatchingEnabled}
            onValueChange={setRouteMatchingEnabled}
          />
        </SettingsCard>

        {!routeMatchingEnabled && (
          <Text
            testID="detection-matching-off"
            style={[styles.matchingOff, { color: textSecondary }]}
          >
            {t('settings.routeMatchingOff')}
          </Text>
        )}

        <SettingsCard>
          <RowGroup>
            <NavRow
              testID="detection-preview-row"
              icon="map-search-outline"
              title={t('settings.previewSections')}
              onPress={() => navigateTo('/detection-preview')}
              disabled={!routeMatchingEnabled}
            />
            <NavRow
              testID="route-grouping-preview-row"
              icon="source-branch"
              title={t('settings.previewRouteGrouping')}
              onPress={() => navigateTo('/route-grouping-preview')}
              disabled={!routeMatchingEnabled}
            />
            <NavRow
              testID="retired-sections-row"
              icon="history"
              title={t('sectionHistory.seeRetired')}
              subtitle={retiredCount > 0 ? String(retiredCount) : t('sectionHistory.retiredEmpty')}
              onPress={() => navigateTo('/detection-preview?layer=retired')}
              disabled={retiredCount === 0}
            />
            <Row
              testID="detection-rescan-button"
              behaviour="act"
              icon="refresh"
              onPress={isScanning ? cancelScan : handleRescan}
              busy={isScanning}
              disabled={!routeMatchingEnabled && !isScanning}
              accessibilityLabel={composeAccessibilityLabel(
                rescanTitle,
                rescanSettled ? undefined : describing
              )}
            >
              <View style={styles.rescanText}>
                <Txt numberOfLines={1}>{rescanTitle}</Txt>

                {/* The result stays until the next rescan replaces it, never on a timer. */}
                {rescanResult ? (
                  <StatusLine
                    testID="detection-rescan-result"
                    tone="success"
                    message={t('settings.sectionsBeforeAfter', {
                      before: rescanResult.before,
                      after: rescanResult.after,
                    })}
                    textStyle={[styles.status, { color: textSecondary }]}
                  />
                ) : null}

                {refusalKey !== null && (
                  <StatusLine
                    testID="detection-rescan-refused"
                    tone="info"
                    message={t(refusalKey)}
                    textStyle={[styles.status, { color: textSecondary }]}
                  />
                )}

                {rescanStillRunning ? (
                  <StatusLine
                    testID="detection-rescan-still-running"
                    tone="pending"
                    message={t('settings.stillRunning')}
                    textStyle={[styles.status, { color: textSecondary }]}
                  />
                ) : null}

                {rescanFailed ? (
                  <StatusLine
                    tone="error"
                    message={t(
                      'settings.rescanFailed',
                      'The rescan could not finish. Some activity tracks could not be read.'
                    )}
                    textStyle={[styles.status, { color: danger }]}
                  />
                ) : null}

                {rescanSettled ? null : (
                  <Txt role="bodySmall" tone="secondary" numberOfLines={2}>
                    {describing}
                  </Txt>
                )}
              </View>
              {isScanning ? <Spinner inControl color={palette.actionPrimary} /> : null}
            </Row>
          </RowGroup>
        </SettingsCard>
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  matchingOff: {
    ...typography.bodySmall,
    marginTop: spacing.xs,
    paddingHorizontal: layout.screenPadding,
  },
  rescanText: {
    flex: 1,
  },
  status: {
    ...typography.bodySmall,
    marginTop: spacing.xxs,
  },
});

export default withScreenBoundary(DetectionSettingsScreenContent, 'DetectionSettings');
