import { useState } from 'react';
import { Animated, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useSensorStore } from '@/features/sensors';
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
import { WATCH_STAGE_KEY, type WatchGroup, type WatchMark } from '../lib/strengthWatch';
import { useStatusPulseAnimation } from '../hooks/useStatusPulseAnimation';
import { freshReading } from '../lib/sensorSamples';
import { useRecordingStore } from '../stores/RecordingStore';

const DOT = spacing.sm;

/** As wide as a digit in tabular figures, so the cell keeps its width at a reading. */
const FIGURE_SPACE = '\u2007';
/** The cell before any reading: a dash in the width of a three-digit reading. */
const PENDING_BPM = `${FIGURE_SPACE}${FIGURE_SPACE}–`;

function formatBpm(bpm: number): string {
  return String(Math.round(bpm)).padStart(3, FIGURE_SPACE);
}

interface TitleProps {
  /** When the engine began the workout, in seconds. */
  startedAt: number;
  setsDone: number;
  setCount: number;
  /** The engine's newest heart rate reading and when it stops being the live one, absent with none. */
  heartRate?: { bpm: number; freshUntil: number } | null | undefined;
  /** The watch following the lift, absent with none. */
  watch?: WatchMark | null | undefined;
  /** Opens the sheet that says where the link stands. */
  onWatchPress?: (() => void) | undefined;
}

// One glyph per group, told apart by shape as well as colour.
const WATCH_GLYPH: Record<WatchGroup, IconName> = {
  linked: 'watch-variant',
  setup: 'alert-circle-outline',
  working: 'watch-import-variant',
  gone: 'watch-vibrate-off',
};

const WATCH_TONE: Record<WatchGroup, 'positive' | 'caution' | 'neutral'> = {
  linked: 'positive',
  setup: 'caution',
  working: 'neutral',
  gone: 'neutral',
};

/** The watch's mark: one glyph for its group, a button when it has a press to run. */
export function WatchBadge({
  mark,
  onPress,
  testID = 'strength-header-watch',
}: {
  mark: WatchMark;
  onPress?: (() => void) | undefined;
  testID?: string;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // The label is the stage's own line, so two stages in one group still read differently.
  const label = t(`strength.watch.sheet.stage.${WATCH_STAGE_KEY[mark.stage]}`);
  const glyph = (
    <Icon
      testID={`strength-header-watch-${mark.group}`}
      name={WATCH_GLYPH[mark.group]}
      size={iconSize.sm}
      color={verdictColor(WATCH_TONE[mark.group], isDark)}
      accessibilityLabel={onPress ? undefined : label}
    />
  );
  if (!onPress) return glyph;
  return (
    <PressTarget
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t('strength.watch.sheet.open')}
      onPress={onPress}
      hitSlop={spacing.md}
    >
      {glyph}
    </PressTarget>
  );
}

/**
 * The live workout's header title: the record dot, the running clock and the sets done, with the
 * heart rate while a strap or the watch sends one. It subscribes to the one-second clock itself, so only this
 * title re-renders each second.
 */
export function StrengthHeaderTitle({
  startedAt,
  setsDone,
  setCount,
  heartRate,
  watch,
  onWatchPress,
}: TitleProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const nowMs = useClock();
  const pulse = useStatusPulseAnimation('recording');
  const strap = useRecordingStore((s) => s.latestSensor.heartrate);
  const strapPaired = useSensorStore((s) =>
    s.knownSensors.some((sensor) => sensor.kinds.includes('heartRate'))
  );
  const strapBpm = freshReading(strap, nowMs);
  const bpm = strapBpm ?? (heartRate && nowMs / 1000 < heartRate.freshUntil ? heartRate.bpm : null);
  const elapsed = formatDuration(Math.max(0, nowMs / 1000 - startedAt));
  const sets = t('strength.recorder.setsOfTotal', { done: setsDone, total: setCount });
  // A known watch or a paired strap holds the cell from the start, so a reading fills it.
  const holdsBpm = bpm != null || watch != null || strapPaired;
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
        {holdsBpm ? (
          <Text
            testID="strength-header-bpm"
            accessibilityLabel={bpm == null ? t('strength.recorder.heartRateNotYet') : undefined}
            style={styles.bpm}
          >
            {` · ${t('strength.recorder.heartRateBpm', {
              bpm: bpm == null ? PENDING_BPM : formatBpm(bpm),
            })}`}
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
  bpm: { fontVariant: ['tabular-nums'] },
  actions: { gap: COMPACT_ICON_BUTTON_GAP },
});
