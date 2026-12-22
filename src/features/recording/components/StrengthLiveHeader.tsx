import { useState } from 'react';
import { Animated, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { formatDuration } from '@/shared/format/format';
import { Button } from '@/shared/ui/Button';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { Icon } from '@/shared/ui/Icon';
import { COMPACT_ICON_BUTTON_GAP, IconButton } from '@/shared/ui/IconButton';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Stack } from '@/shared/ui/Stack';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  recording,
  spacing,
  typography,
  verdictColor,
} from '@/theme';
import type { IconName } from '@/shared/ui/Icon';

import { useClock } from '../hooks/useTimer';
import type { WatchMark } from '../lib/strengthWatch';
import { useStatusPulseAnimation } from '../hooks/useStatusPulseAnimation';
import { useRecordingStore } from '../stores/RecordingStore';

const DOT = spacing.sm;

interface TitleProps {
  /** When the engine began the workout, in seconds. */
  startedAt: number;
  setsDone: number;
  setCount: number;
  /** The watch following the lift, absent with none. */
  watch?: WatchMark | null | undefined;
  /** Asks for what keeps the watch linked with the phone locked, when that is missing. */
  onWatchPress?: (() => void) | undefined;
}

// Told apart by shape as well as colour.
const WATCH_GLYPH: Record<WatchMark, IconName> = {
  connected: 'watch-variant',
  waiting: 'watch-import-variant',
  notAnswering: 'watch-vibrate-off',
};

const WATCH_LABEL = {
  connected: 'strength.watch.connected',
  waiting: 'strength.watch.waiting',
  notAnswering: 'strength.watch.notAnswering',
} as const satisfies Record<WatchMark, string>;

function WatchBadge({ mark, onPress }: { mark: WatchMark; onPress?: (() => void) | undefined }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const tone = mark === 'connected' ? 'positive' : mark === 'notAnswering' ? 'caution' : 'neutral';
  const label = t(WATCH_LABEL[mark]);
  const glyph = (
    <Icon
      testID={`strength-header-watch-${mark}`}
      name={WATCH_GLYPH[mark]}
      size={iconSize.sm}
      color={verdictColor(tone, isDark)}
      accessibilityLabel={onPress ? undefined : label}
    />
  );
  if (!onPress) return glyph;
  return (
    <PressTarget
      testID="strength-header-watch"
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${t('strength.watch.lockedTitle')}`}
      onPress={onPress}
      hitSlop={spacing.md}
    >
      {glyph}
    </PressTarget>
  );
}

/**
 * The live workout's header title: the record dot, the running clock and the sets done, with the
 * strap's heart rate while one sends. It subscribes to the one-second clock itself, so only this
 * title re-renders each second.
 */
export function StrengthHeaderTitle({
  startedAt,
  setsDone,
  setCount,
  watch,
  onWatchPress,
}: TitleProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const nowMs = useClock();
  const pulse = useStatusPulseAnimation('recording');
  const bpm = useRecordingStore((s) => s.latestSensor.heartrate?.value);
  const elapsed = formatDuration(Math.max(0, nowMs / 1000 - startedAt));
  const sets = t('strength.recorder.setsOfTotal', { done: setsDone, total: setCount });
  return (
    <View style={styles.title} testID="strength-header">
      <Stack row gap="xs">
        <Animated.View
          testID="strength-header-dot"
          style={[
            styles.dot,
            { backgroundColor: recording[isDark ? 'dark' : 'light'], opacity: pulse },
          ]}
        />
        <Text
          testID="strength-header-clock"
          maxFontSizeMultiplier={DENSE_TEXT_SCALE}
          style={[styles.clock, { color: palette.textPrimary }]}
        >
          {elapsed}
        </Text>
        {watch ? <WatchBadge mark={watch} onPress={onWatchPress} /> : null}
      </Stack>
      <Text
        maxFontSizeMultiplier={DENSE_TEXT_SCALE}
        style={[styles.caption, { color: palette.textSecondary }]}
      >
        <Text testID="strength-header-sets">{sets}</Text>
        {bpm != null ? (
          <Text testID="strength-header-bpm">
            {` · ${t('strength.recorder.heartRateBpm', { bpm: Math.round(bpm) })}`}
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

interface ActionsProps {
  /** Sets ticked done. While none is, the workout can still be swapped for another. */
  setsDone: number;
  onFocus: () => void;
  /** Absent while there is only one exercise, with nothing to reorder it against. */
  onReorder?: (() => void) | undefined;
  onChangeWorkout: () => void;
  onDiscard: () => void;
  onFinish: () => void;
  /** Undoes the last press from the watch, absent when there is none to undo. */
  onUndoWatch?: (() => void) | undefined;
}

/**
 * The narrowest window, in dp per unit of text scale, at which Discard keeps its label beside
 * Finish. Narrower, the label becomes the icon button's accessibility label.
 */
const DISCARD_LABEL_MIN_WIDTH = 360;

/** The ⋯ menu, Discard and Finish, on the right of the live workout's header. */
export function StrengthHeaderActions({
  setsDone,
  onFocus,
  onReorder,
  onChangeWorkout,
  onDiscard,
  onFinish,
  onUndoWatch,
}: ActionsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const palette = isDark ? darkColors : colors;
  const [open, setOpen] = useState(false);
  const entries: MenuPopupAction[] = [
    {
      key: 'focus',
      testID: 'strength-menu-focus',
      label: t('strength.focus.open'),
      onPress: onFocus,
    },
    ...(onReorder
      ? [
          {
            key: 'reorder',
            testID: 'strength-menu-reorder',
            label: t('strength.recorder.reorderExercises'),
            onPress: onReorder,
          },
        ]
      : []),
    ...(setsDone === 0
      ? [
          {
            key: 'change-workout',
            testID: 'strength-menu-change-workout',
            label: t('strength.recorder.changeWorkout'),
            destructive: true,
            onPress: onChangeWorkout,
          },
        ]
      : []),
  ];
  const labelled = width / fontScale >= DISCARD_LABEL_MIN_WIDTH;
  return (
    <Stack row style={styles.actions}>
      {onUndoWatch ? (
        <IconButton
          testID="strength-undo-watch"
          compact
          variant="ghost"
          accessibilityLabel={t('strength.watch.undo')}
          onPress={onUndoWatch}
        >
          <Icon name="undo" size={iconSize.md} color={palette.textSecondary} />
        </IconButton>
      ) : null}
      <MenuPopup
        title={t('strength.recorder.workoutMenu')}
        entries={entries}
        visible={open}
        onDismiss={() => setOpen(false)}
        closeOnSelect
      >
        <IconButton
          testID="strength-header-menu"
          compact
          variant="ghost"
          accessibilityLabel={t('strength.recorder.workoutMenu')}
          onPress={() => setOpen(true)}
        >
          <Icon name="dots-vertical" size={iconSize.md} color={palette.textSecondary} />
        </IconButton>
      </MenuPopup>
      {setsDone > 0 ? (
        labelled ? (
          <Button
            testID="strength-discard"
            size="sm"
            variant="destructive"
            label={t('strength.recorder.discard')}
            onPress={onDiscard}
          />
        ) : (
          <IconButton
            testID="strength-discard"
            compact
            variant="destructive"
            accessibilityLabel={t('strength.recorder.discard')}
            onPress={onDiscard}
          >
            <IconButton.Glyph name="delete" />
          </IconButton>
        )
      ) : null}
      <Button
        testID="strength-finish"
        size="sm"
        variant="secondary"
        label={t('strength.recorder.finish')}
        onPress={onFinish}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  title: { alignItems: 'flex-start' },
  dot: { width: DOT, height: DOT, borderRadius: layout.borderRadiusFull },
  clock: { ...typography.statsValue, fontVariant: ['tabular-nums'] },
  caption: { ...typography.caption },
  actions: { gap: COMPACT_ICON_BUTTON_GAP },
});
