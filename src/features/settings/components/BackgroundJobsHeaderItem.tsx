import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useOfflineIndicator } from '@/shared/app/NetworkContext';
import { navigateTo } from '@/shared/app/navigation';
import { IconButton } from '@/shared/ui';
import { Badge } from '@/shared/ui/Badge';
import { SpinningRing } from '@/shared/ui/SpinningRing';
import { usePausedSync } from '@/shared/ui/StatusPills';
import { useSyncIndicator } from '@/shared/ui/useSyncIndicator';
import { colors, darkColors, iconSize, layout, spacing } from '@/theme';
import { formatClockOrDate } from '@/shared/format/format';
import { useBackgroundJobs } from '../hooks/useBackgroundJobs';
import {
  jobsMarkRing,
  summariseBackgroundJobs,
  type BackgroundJobsSummary,
} from '../lib/backgroundJobsSummary';

/** The ring's diameter: it clears the glyph by one small step on each side. */
const RING_SIZE = iconSize.md + spacing.sm;

interface BackgroundJobsMark {
  summary: BackgroundJobsSummary;
  /** What a screen reader says for the mark. */
  label: string;
  /** Whether the ring turns for the running sync. */
  ring: boolean;
}

/**
 * The state the jobs mark carries, for every place it is drawn: the title bar
 * of each tab and the Map tab's control column read the same answer.
 */
function useBackgroundJobsMark(): BackgroundJobsMark {
  const { t } = useTranslation();
  const offlineIndicator = useOfflineIndicator();
  const paused = usePausedSync();
  const indicator = useSyncIndicator();
  const summary = summariseBackgroundJobs(useBackgroundJobs(), {
    offline: offlineIndicator !== 'none',
    paused,
    refreshing: indicator !== 'none',
  });
  const ring = jobsMarkRing(summary.kind, indicator);
  const label = (() => {
    switch (summary.kind) {
      case 'offline':
        return t('backgroundJobs.headerOffline');
      case 'running':
        return t('backgroundJobs.headerRunning', { count: summary.count });
      case 'failed':
        return t('backgroundJobs.headerStopped', { count: summary.count });
      case 'paused':
        return t('backgroundJobs.headerPaused', { time: formatClockOrDate(summary.until) });
      case 'waiting':
        return summary.until === null
          ? t('backgroundJobs.headerWaitingNoTime')
          : t('backgroundJobs.headerWaiting', { time: formatClockOrDate(summary.until) });
      case 'refreshing':
        return t('backgroundJobs.headerRefreshing');
      default:
        return t('backgroundJobs.headerIdle');
    }
  })();
  return { summary, label, ring };
}

type Glyph = 'cloud-off-outline' | 'progress-clock' | 'check-circle-outline';

function glyphFor(kind: BackgroundJobsSummary['kind']): Glyph {
  switch (kind) {
    case 'offline':
      return 'cloud-off-outline';
    case 'failed':
    case 'paused':
    case 'waiting':
      return 'progress-clock';
    default:
      return 'check-circle-outline';
  }
}

/** Opens the jobs screen, from any place the mark is drawn. */
function openBackgroundJobs() {
  navigateTo('/background-jobs');
}

/**
 * The mark inside its button: the glyph or spinner, the state dot, the running
 * count and the ring. The button around it is the caller's.
 */
function BackgroundJobsMarkGlyph({
  mark,
  testIDPrefix,
}: {
  mark: BackgroundJobsMark;
  testIDPrefix: string;
}) {
  const { isDark } = useTheme();
  const { summary, ring } = mark;
  const palette = isDark ? darkColors : colors;
  const ink =
    summary.kind === 'failed'
      ? palette.errorText
      : summary.kind === 'waiting' || summary.kind === 'paused' || summary.kind === 'offline'
        ? palette.warningText
        : palette.iconSecondary;

  return (
    <View style={styles.glyph}>
      {ring ? (
        <SpinningRing size={RING_SIZE} style={styles.ring} testID={`${testIDPrefix}-ring`} />
      ) : null}
      {summary.kind === 'running' ? (
        <IconButton.Spinner testID={`${testIDPrefix}-spinner`} />
      ) : (
        <IconButton.Glyph name={glyphFor(summary.kind)} size={iconSize.md} />
      )}
      {summary.kind === 'failed' ||
      summary.kind === 'waiting' ||
      summary.kind === 'paused' ||
      summary.kind === 'offline' ? (
        <View
          testID={`${testIDPrefix}-${summary.kind}`}
          style={[styles.dot, { backgroundColor: ink }]}
        />
      ) : null}
      {summary.kind === 'running' ? (
        <Badge
          tone="count"
          size="sm"
          text={summary.count}
          isDark={isDark}
          style={styles.badge}
          testID={`${testIDPrefix}-count`}
        />
      ) : null}
    </View>
  );
}

/**
 * The jobs mark as the Map tab's control column draws it, which has no title
 * bar to hold it. The column draws the button, so this gives its label, its
 * glyph and its press.
 */
export function useBackgroundJobsMapMark() {
  const mark = useBackgroundJobsMark();
  return {
    label: mark.label,
    glyph: <BackgroundJobsMarkGlyph mark={mark} testIDPrefix="map-jobs" />,
    open: openBackgroundJobs,
  };
}

/**
 * The jobs mark in a tab's title bar: an icon that carries the state of every
 * background job, and turns a ring while a sync runs past its grace, so the
 * athlete can see whether anything runs without opening a list. It is the last
 * of the bar's actions on every tab, and it opens the jobs screen.
 */
export function BackgroundJobsHeaderItem() {
  const mark = useBackgroundJobsMark();

  return (
    <IconButton
      testID="background-jobs-header-item"
      accessibilityLabel={mark.label}
      onPress={openBackgroundJobs}
    >
      <BackgroundJobsMarkGlyph mark={mark} testIDPrefix="background-jobs-header" />
    </IconButton>
  );
}

const styles = StyleSheet.create({
  glyph: { alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute' },
  dot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: layout.borderRadiusFull,
  },
  badge: { position: 'absolute', top: -spacing.sm, right: -spacing.md },
});
