import { useMemo, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useSensorStore } from '@/features/sensors';
import { useTheme } from '@/shared/app';
import { formatDuration } from '@/shared/format/format';
import { Sparkline } from '@/shared/charts';
import { Button } from '@/shared/ui/Button';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { FitText } from '@/shared/ui/FitText';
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
const TRACE_WIDTH = spacing.xxl * 2;
const TRACE_HEIGHT = typography.caption.lineHeight;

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
  /** The last few minutes of readings, oldest first, empty with none. */
  heartRateTrace?: readonly number[] | undefined;
  /** The watch following the lift, absent with none. */
  watch?: WatchMark | null | undefined;
  /** Opens the sheet that says where the link stands. */
  onWatchPress?: (() => void) | undefined;
}

// A watch in every group. The groups are told apart by the glyph's shape, its colour and, for
// the one that needs the athlete, a small dot beside it, never a bare exclamation mark.
const WATCH_GLYPH: Record<WatchGroup, IconName> = {
  linked: 'watch-variant',
  setup: 'watch-variant',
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
  const tone = verdictColor(WATCH_TONE[mark.group], isDark);
  const glyph = (
    <View>
      <Icon
        testID={`strength-header-watch-${mark.group}`}
        name={WATCH_GLYPH[mark.group]}
        size={iconSize.sm}
        color={tone}
        accessibilityLabel={onPress ? undefined : label}
      />
      {mark.group === 'setup' ? (
        <View style={[styles.watchDot, { backgroundColor: tone }]} />
      ) : null}
    </View>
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

/** The cell is held at one size so the first reading moves nothing. */
function HeartRateTrace({ values }: { values: readonly number[] }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const points = useMemo(
    () => values.map((value, i) => ({ value, label: String(i + 1) })),
    [values]
  );
  return (
    <View testID="strength-header-hr-trace-cell" style={styles.trace}>
      {points.length >= 2 ? (
        <Sparkline
          testID="strength-header-hr-trace"
          name={t('strength.recorder.heartRateTrace')}
          points={points}
          format={formatBpm}
          width={TRACE_WIDTH}
          height={TRACE_HEIGHT}
          color={palette.textSecondary}
        />
      ) : null}
    </View>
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
  heartRateTrace,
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
        <FitText
          testID="strength-header-clock"
          maxFontSizeMultiplier={DENSE_TEXT_SCALE}
          style={[styles.clock, { color: palette.textPrimary }]}
        >
          {elapsed}
        </FitText>
        {watch ? <WatchBadge mark={watch} onPress={onWatchPress} /> : null}
        {holdsBpm ? <HeartRateTrace values={heartRateTrace ?? []} /> : null}
      </Stack>
      <FitText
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
      </FitText>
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

/** The ⋯ menu and Finish, on the right of the live workout's header. */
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
    ...(setsDone > 0
      ? [
          {
            key: 'discard',
            testID: 'strength-menu-discard',
            label: t('strength.recorder.discard'),
            destructive: true,
            onPress: onDiscard,
          },
        ]
      : [
          {
            key: 'change-workout',
            testID: 'strength-menu-change-workout',
            label: t('strength.recorder.changeWorkout'),
            destructive: true,
            onPress: onChangeWorkout,
          },
        ]),
  ];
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
  title: { alignItems: 'flex-start', flexShrink: 1 },
  dot: { width: DOT, height: DOT, borderRadius: layout.borderRadiusFull },
  watchDot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: spacing.xs,
    height: spacing.xs,
    borderRadius: layout.borderRadiusFull,
  },
  clock: { ...typography.statsValue, fontVariant: ['tabular-nums'] },
  caption: { ...typography.caption },
  bpm: { ...typography.bodyCompactBold, fontVariant: ['tabular-nums'] },
  trace: { width: TRACE_WIDTH, height: TRACE_HEIGHT },
  actions: { gap: COMPACT_ICON_BUTTON_GAP },
});
