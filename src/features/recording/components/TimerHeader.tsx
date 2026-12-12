import React from 'react';
import { View, Animated } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { colors, iconSize, recording } from '@/theme';
import { IconButton } from '@/shared/ui/IconButton';
import { Stack } from '@/shared/ui/Stack';
import { useAnnounceOnAppear } from '@/shared/ui/useAnnounceOnAppear';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { useTheme } from '@/shared/app';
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
  const statusSpoken =
    status === 'idle'
      ? t('recording.notStarted', 'Not started')
      : status === 'recording'
        ? t('spoken.rec')
        : t('recording.paused', 'Paused');
  // The phone is mounted or pocketed during a ride, so a change of state is
  // spoken: through the live regions below on Android, announced on iOS. The
  // screen waiting for Start speaks that it has not started, once on arrival.
  const announcement =
    status !== 'idle' && autoPaused
      ? `${t('recording.autoPaused')}. ${t('recording.autoPausedHint')}`
      : statusSpoken;
  useAnnounceOnAppear(announcement);

  return (
    <View style={styles.timerHeader}>
      <View>
        <View testID="recording-timer-row" style={styles.timerRow}>
          {status === 'idle' && <RecordingCloseButton />}
          <ElapsedTime color={autoPaused ? textSecondary : textPrimary} />
        </View>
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
          icon={{ sport: currentActivityType, ink: currentActivityColor }}
          label={sportName}
          accessibilityLabel={selectLabel(t('recording.changeType'), sportName)}
          onPress={onOpenTypePicker}
          disabled={isLocked}
        />
        <Stack row gap="sm">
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
          {/* Nothing is recording on a screen waiting for Start, so the slot
              names that rather than a dot and a REC or PAUSED badge. The GPS
              indicator is not shown: no watch runs while idle. */}
          {status === 'idle' ? (
            <Text
              testID="recording-status-idle"
              style={[styles.statusText, { color: textSecondary }]}
              accessibilityLiveRegion="polite"
            >
              {t('recording.notStarted', 'Not started')}
            </Text>
          ) : (
            <Stack row gap="xs" testID="recording-status" accessibilityLiveRegion="polite">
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
            </Stack>
          )}
        </Stack>
      </View>
    </View>
  );
}

export const TimerHeader = React.memo(TimerHeaderInner);
