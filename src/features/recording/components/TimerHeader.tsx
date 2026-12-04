import React from 'react';
import { View, Animated } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { colors, iconSize, recording } from '@/theme';
import { IconButton } from '@/shared/ui/IconButton';
import { useAnnounceOnAppear } from '@/shared/ui/useAnnounceOnAppear';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { useTheme } from '@/shared/app';
import { getActivityIcon } from '@/shared/activity/activityUtils';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import type { ActivityType } from '@/types';
import type { RecordingMode, RecordingStatus } from '../types';
import { GpsSignalIndicator } from './GpsSignalIndicator';
import { RecordingCloseButton } from './RecordingCloseButton';
import { styles } from '../RecordingScreen.styles';
import { useTimer } from '../hooks/useTimer';
import { Icon } from '@/shared/ui/Icon';
import { Button } from '@/shared/ui/Button';
import { selectLabel } from '@/shared/ui/SelectButton';

/** The clock reads in the secondary ink while auto-pause holds it, and in the primary ink otherwise. */
function ElapsedTime({ color }: { color: string }) {
  const { formattedElapsed } = useTimer();
  return (
    <Text
      testID="recording-timer"
      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
      style={[styles.timerText, { color }]}
    >
      {formattedElapsed}
    </Text>
  );
}

function TimerHeaderInner({
  currentActivityType,
  status,
  statusPulse,
  mode,
  accuracy,
  autoPaused,
  isLocked,
  textPrimary,
  textSecondary,
  onOpenTypePicker,
  onLock,
}: {
  currentActivityType: ActivityType;
  status: RecordingStatus;
  statusPulse: Animated.Value;
  mode: RecordingMode;
  accuracy: number | null;
  autoPaused: boolean;
  isLocked: boolean;
  textPrimary: string;
  textSecondary: string;
  onOpenTypePicker: () => void;
  onLock: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const currentActivityColor = sportMarkColour(currentActivityType, isDark);
  const sportName = t(`activityTypes.${currentActivityType}`, currentActivityType);
  const statusSpoken = status === 'recording' ? t('spoken.rec') : t('recording.paused', 'Paused');
  // The phone is mounted or pocketed during a ride, so a change of state is
  // spoken: through the live regions below on Android, announced on iOS.
  // Nothing is recording on the screen waiting for Start, so it says nothing.
  let announcement: string | null = null;
  if (status !== 'idle') {
    announcement = autoPaused
      ? `${t('recording.autoPaused')}. ${t('recording.autoPausedHint')}`
      : statusSpoken;
  }
  useAnnounceOnAppear(announcement);

  return (
    <View style={styles.timerHeader}>
      <View>
        {status === 'idle' && <RecordingCloseButton />}
        <ElapsedTime color={autoPaused ? textSecondary : textPrimary} />
        {autoPaused ? (
          <Text
            testID="recording-autopause"
            style={[styles.autoPauseLabel, { color: textSecondary }]}
            accessibilityLiveRegion="polite"
          >
            {t('recording.autoPaused')} · {t('recording.autoPausedHint')}
          </Text>
        ) : null}
      </View>
      <View style={styles.headerRight}>
        <Button
          testID="recording-type-badge"
          variant="secondary"
          size="sm"
          opensMenu
          icon={{ name: getActivityIcon(currentActivityType), ink: currentActivityColor }}
          label={sportName}
          accessibilityLabel={selectLabel(t('recording.changeType'), sportName)}
          onPress={onOpenTypePicker}
          disabled={isLocked}
        />
        <View style={styles.statusRow}>
          <IconButton
            testID="recording-lock-toggle"
            style={styles.lockChip}
            onPress={onLock}
            disabled={isLocked}
            accessibilityLabel={t('recording.lockControls')}
          >
            <Icon
              name={isLocked ? 'lock' : 'lock-open-variant-outline'}
              size={iconSize.sm}
              color={textSecondary}
            />
          </IconButton>
          {/* Nothing is recording on a screen waiting for Start, and a badge
              reading PAUSED there would mislead. The
              GPS indicator goes with it: no watch runs while idle. */}
          {status !== 'idle' && (
            <View
              testID="recording-status"
              style={styles.statusBadge}
              accessibilityLiveRegion="polite"
            >
              <Animated.View
                testID="recording-status-dot"
                style={[
                  styles.statusDot,
                  {
                    backgroundColor:
                      status === 'recording'
                        ? recording[isDark ? 'dark' : 'light']
                        : colors.warningFill,
                    opacity: statusPulse,
                  },
                ]}
              />
              <Text
                style={[styles.statusText, { color: textSecondary }]}
                accessibilityLabel={statusSpoken}
              >
                {status === 'recording'
                  ? t('recording.rec', 'REC')
                  : t('recording.paused', 'Paused')}
              </Text>
              {mode === 'gps' && <GpsSignalIndicator accuracy={accuracy} />}
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

export const TimerHeader = React.memo(TimerHeaderInner);
