import React, { useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import { batteryOptimisationExempt } from '@/features/recording/lib/recordingNotification';
import { batteryLineShows } from '@/features/recording/lib/interruptedRecording';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { useRecordingVisitStore } from '@/features/recording/stores/RecordingVisitStore';
import { Button } from '@/shared/ui/Button';
import { InlineNotice } from '@/shared/ui/InlineNotice';

/**
 * One-time, dismissable Android nudge to exempt Veloq from battery
 * optimisation so long recordings are not killed in the background. Opens the
 * system battery-optimisation list (never the per-app dialog directly).
 * Shown only while Android reports the app is not exempt, and never on a visit
 * that raised a system dialog. `settled` waits for the location question, so the
 * line does not draw and then withdraw.
 */
export function BatteryOptimisationNudge({ settled }: { settled: boolean }) {
  const { t } = useTranslation();
  const dismissed = useRecordingPreferences((s) => s.batteryOptDismissed);
  const isLoaded = useRecordingPreferences((s) => s.isLoaded);
  const dismiss = useRecordingPreferences((s) => s.dismissBatteryOptNudge);
  const exempt = useBatteryOptimisationExempt();
  const dialogRaised = useRecordingVisitStore((s) => s.dialogRaised);
  const interrupted = useRecordingVisitStore((s) => s.interruptedHeld);

  if (Platform.OS !== 'android' || !isLoaded || !settled) return null;
  if (!batteryLineShows({ exempt, dismissed, interrupted, dialogRaised })) return null;

  const openBatterySettings = () => {
    Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => {
      Linking.openSettings();
    });
  };

  return (
    <InlineNotice
      testID="battery-opt-nudge"
      tone="warning"
      icon="battery-alert-variant-outline"
      title={t('recording.batteryOptNudge', 'Battery optimisation')}
      onDismiss={dismiss}
      action={
        <Button
          onPress={openBatterySettings}
          label={t('recording.batteryOptOpenSettings', 'Fix')}
          variant="ghost"
          size="sm"
        />
      }
    />
  );
}

/**
 * The exemption is granted and revoked in system settings, which the nudge
 * itself opens, so it is read again on every return to the app. A read raises
 * no dialog.
 */
function useBatteryOptimisationExempt(): boolean {
  const android = Platform.OS === 'android';
  const [exempt, setExempt] = useState(() => android && batteryOptimisationExempt() === true);

  useEffect(() => {
    if (!android) return undefined;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') setExempt(batteryOptimisationExempt() === true);
    });
    return () => subscription.remove();
  }, [android]);

  return exempt;
}
