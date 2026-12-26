/**
 * The recording screen's single transient status slot. Shows at most one
 * message at a time (lap press > refused foreground service > failing crash
 * backup > GPS warning > sensor issue > km-split toast) with an animated swap, replacing the old stack of independent
 * banners. A GPS warning may carry its own buttons, such as Stop, so it asks
 * without covering the ride.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import Animated from 'react-native-reanimated';

import { navigateTo } from '@/shared/app/navigation';
import { colors, colorWithOpacity, opacity, iconSize, layout, spacing, typography } from '@/theme';
import { selectStatusMessage, type StatusSlotInput } from '../lib/statusSlot';
import { Button, InlineNotice, OpenSettingsButton } from '@/shared/ui';
import { Stack } from '@/shared/ui/Stack';
import { Icon } from '@/shared/ui/Icon';
import { useMotion } from '@/shared/ui/reduceMotion';
import { useAnnounceOnAppear } from '@/shared/ui/useAnnounceOnAppear';

// Every message drops in and lifts out alike, so a swap reads as one slot.

interface StatusSlotProps extends StatusSlotInput {
  onDismissGpsWarning: () => void;
}

function StatusSlotInner({
  backgroundTrackingWarning,
  backupWarning,
  gpsWarning,
  gpsWarningOpensSettings,
  gpsWarningDetail,
  gpsWarningActions,
  sensorIssue,
  splitBanner,
  lapBanner,
  onDismissGpsWarning,
}: StatusSlotProps) {
  const message = selectStatusMessage({
    backgroundTrackingWarning,
    backupWarning,
    gpsWarning,
    gpsWarningOpensSettings,
    gpsWarningDetail,
    gpsWarningActions,
    sensorIssue,
    splitBanner,
    lapBanner,
  });
  // A rider with the phone mounted or pocketed learns the slot by ear. A fault
  // interrupts, through an assertive live region on Android; a split waits.
  useAnnounceOnAppear(message?.spoken);
  const statusMotion = useMotion('status');
  if (!message) return null;

  // Each fault is a warning notice the slot speaks itself, through the live
  // region on its wrapper, so the notice does not announce a second time.
  // No dismiss on the first two: the ride still cannot record off screen after
  // it is read, and a backup failure clears once a write lands. Freeing
  // storage does that, not reading it.
  if (message.kind === 'background' || message.kind === 'backup') {
    return (
      <Animated.View
        key={message.kind}
        {...statusMotion}
        style={styles.slot}
        testID={`status-slot-${message.kind}`}
        accessibilityLiveRegion="assertive"
      >
        <InlineNotice
          tone="warning"
          icon={message.kind === 'backup' ? 'content-save-alert-outline' : 'alert-circle-outline'}
          title={message.text}
          announce={false}
        />
      </Animated.View>
    );
  }

  if (message.kind === 'gps') {
    return (
      <Animated.View
        key="gps"
        {...statusMotion}
        style={styles.slot}
        testID="status-slot-gps"
        accessibilityLiveRegion="assertive"
      >
        <InlineNotice
          tone="warning"
          icon="alert-circle-outline"
          title={message.text}
          detail={message.detail}
          action={
            message.opensSettings ? (
              <OpenSettingsButton testID="status-slot-gps-settings" />
            ) : undefined
          }
          onDismiss={onDismissGpsWarning}
          announce={false}
        >
          {message.actions ? (
            <Stack row gap="sm" justify="end" wrap>
              {message.actions.map((action) => (
                <Button
                  key={action.label}
                  {...(action.testID !== undefined && { testID: action.testID })}
                  label={action.label}
                  onPress={action.onPress}
                  variant={action.destructive ? 'destructiveText' : 'ghost'}
                  size="sm"
                />
              ))}
            </Stack>
          ) : null}
        </InlineNotice>
      </Animated.View>
    );
  }

  if (message.kind === 'sensor') {
    return (
      <Animated.View
        key="sensor"
        {...statusMotion}
        style={styles.slot}
        testID="status-slot-sensor"
        accessibilityLiveRegion="assertive"
      >
        <InlineNotice
          tone="warning"
          icon="bluetooth"
          title={message.text}
          onPress={() => navigateTo('/sensor-settings')}
          announce={false}
        />
      </Animated.View>
    );
  }

  // A lap and a split are the ride's own marks, drawn alike under the lap flag.
  return (
    <Animated.View
      key={message.kind}
      {...statusMotion}
      style={[styles.row, styles.splitRow]}
      testID={`status-slot-${message.kind}`}
      accessibilityLiveRegion="polite"
      accessible
      accessibilityLabel={message.spoken}
    >
      <Icon name="flag-variant" size={iconSize.sm} color={colors.textOnFill} />
      <Text style={[styles.text, { color: colors.textOnFill }]}>{message.text}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  slot: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xsPlus,
    borderRadius: layout.borderRadiusSm,
  },
  splitRow: {
    backgroundColor: colorWithOpacity(colors.successFill, opacity.strong),
  },
  text: {
    ...typography.bodyCompact,
    flex: 1,
  },
});

/**
 * The recording screen re-renders every second while the timer runs, so the
 * parts of it that do not change with the clock are held here.
 */
export const StatusSlot = React.memo(StatusSlotInner);
