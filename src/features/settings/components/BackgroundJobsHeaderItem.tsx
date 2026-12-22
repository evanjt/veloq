import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useOfflineIndicator } from '@/shared/app/NetworkContext';
import { navigateTo } from '@/shared/app/navigation';
import { useStoppedJobs } from '@/shared/app/stoppedJobs';
import { IconButton } from '@/shared/ui';
import { Badge } from '@/shared/ui/Badge';
import { ProgressRing } from '@/shared/ui/ProgressRing';
import { SpinningRing } from '@/shared/ui/SpinningRing';
import { usePausedSync, useSignInRefused } from '@/shared/ui/StatusPills';
import { useSyncNotice } from '@/shared/ui/SyncPill';
import { useJobsBar, type JobsBarState } from '@/shared/ui/useJobsBar';
import { useNoticeAnchorPublisher } from '@/shared/ui/useNoticeAnchorPublisher';
import { useSyncIndicator } from '@/shared/ui/useSyncIndicator';
import { useSyncStatus } from '@/shared/native/useSyncStatus';
import { colors, darkColors, iconSize, layout, spacing } from '@/theme';
import { formatClockOrDate } from '@/shared/format/format';
import { syncErrorLine } from '@/shared/format/syncErrorReason';
import { BackgroundJobsBar } from './BackgroundJobsBar';
import { useJobsList } from '../hooks/useBackgroundJobs';
import {
  jobsMarkRing,
  markProgress,
  summariseBackgroundJobs,
  type BackgroundJobsSummary,
  type JobsMarkRing,
  type MarkRingTone,
} from '../lib/backgroundJobsSummary';

/** The ring's diameter: it clears the glyph by one small step on each side. */
const RING_SIZE = iconSize.md + spacing.sm;

/** The share of the circle a held ring shows: work in hand, no count moving. */
const STILL_FRACTION = 0.25;

/** How long after a count moved the ring still turns. */
const MOVING_WINDOW_MS = 5000;

/**
 * Whether `signature` changed within the last window. The jobs read and the
 * sync status notify only on a changed read, so a new signature is a count
 * that moved; the flag falls back once the window passes without another.
 */
function useRecentlyChanged(signature: string): boolean {
  const last = useRef(signature);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    if (last.current === signature) return undefined;
    last.current = signature;
    setMoving(true);
    const timer = setTimeout(() => setMoving(false), MOVING_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [signature]);
  return moving;
}

interface BackgroundJobsMark {
  summary: BackgroundJobsSummary;
  /** What a screen reader says for the mark. */
  label: string;
  /** The ring around the glyph. */
  ring: JobsMarkRing;
  /** The one short line the bar holds. */
  line: string;
  /** The bar a tap on the mark grows. */
  bar: JobsBarState;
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
  const syncStatus = useSyncStatus();
  const refused = useSignInRefused();
  const { rows: jobs } = useJobsList();
  const syncNotice = useSyncNotice();
  const bar = useJobsBar();
  const summary = summariseBackgroundJobs(jobs, {
    offline: offlineIndicator !== 'none',
    paused,
    refreshing: indicator !== 'none',
  });
  const stoppedCount = summary.kind === 'failed' ? summary.count : 0;
  useEffect(() => {
    useStoppedJobs.getState().publish(stoppedCount);
  }, [stoppedCount]);
  const moving = useRecentlyChanged(
    JSON.stringify([
      jobs.map((row) => [row.job, row.state, row.done, row.total]),
      syncStatus?.completed ?? null,
      syncStatus?.total ?? null,
    ])
  );
  const ring = jobsMarkRing({
    kind: summary.kind,
    indicator,
    progress: markProgress(jobs, syncStatus),
    signInRefused: refused !== null,
    moving,
  });
  const label = (() => {
    if (refused !== null && summary.kind !== 'offline') {
      return syncErrorLine(t, refused.kind, refused.reason);
    }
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
  // A sync past the notice threshold says its step and counts; otherwise the
  // mark's own label is the line.
  const line =
    syncNotice === null ? label : [syncNotice.title, syncNotice.detail].filter(Boolean).join(' ');
  return { summary, label, ring, line, bar };
}

type Glyph = 'cloud-off-outline' | 'progress-clock' | 'sync' | 'check-circle-outline';

function glyphFor(kind: BackgroundJobsSummary['kind']): Glyph {
  switch (kind) {
    case 'offline':
      return 'cloud-off-outline';
    case 'running':
      return 'sync';
    case 'failed':
    case 'paused':
    case 'waiting':
      return 'progress-clock';
    default:
      return 'check-circle-outline';
  }
}

/** The colour each tone of the ring draws in. */
function ringColour(
  tone: MarkRingTone,
  palette: Record<'warningFill' | 'dangerFill' | 'controlOn', string>
): string {
  switch (tone) {
    case 'warning':
      return palette.warningFill;
    case 'error':
      return palette.dangerFill;
    default:
      return palette.controlOn;
  }
}

/** Opens the jobs screen, from any place the mark is drawn. */
function openBackgroundJobs() {
  navigateTo('/background-jobs');
}

/**
 * The mark inside its button: the glyph, the ring, the dot of a wait the
 * engine resumes by itself, and the running count. The button around it is
 * the caller's.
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

  return (
    <View style={styles.glyph}>
      {ring.shape === 'spin' ? (
        <SpinningRing size={RING_SIZE} style={styles.ring} testID={`${testIDPrefix}-ring`} />
      ) : null}
      {ring.shape === 'still' ? (
        <ProgressRing
          size={RING_SIZE}
          fraction={STILL_FRACTION}
          color={ringColour(ring.tone, palette)}
          style={styles.ring}
          testID={`${testIDPrefix}-ring`}
        />
      ) : null}
      {ring.shape === 'fill' ? (
        <ProgressRing
          size={RING_SIZE}
          fraction={ring.fraction}
          color={ringColour(ring.tone, palette)}
          style={styles.ring}
          testID={`${testIDPrefix}-ring`}
        />
      ) : null}
      <IconButton.Glyph name={mark.bar.out ? 'close' : glyphFor(summary.kind)} size={iconSize.md} />
      {mark.bar.out ? null : summary.kind === 'waiting' || summary.kind === 'paused' ? (
        <View
          testID={`${testIDPrefix}-${summary.kind}`}
          style={[styles.dot, { backgroundColor: palette.warningText }]}
        />
      ) : null}
      {summary.kind === 'running' && !mark.bar.out ? (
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
  const anchor = useNoticeAnchorPublisher();
  return {
    anchor,
    label: mark.label,
    glyph: <BackgroundJobsMarkGlyph mark={mark} testIDPrefix="map-jobs" />,
    open: mark.bar.toggle,
    bar: (
      <BackgroundJobsBar
        bar={mark.bar}
        line={mark.line}
        onOpen={() => {
          mark.bar.close();
          openBackgroundJobs();
        }}
        testIDPrefix="map-jobs"
      />
    ),
  };
}

/**
 * The jobs mark in a tab's title bar: an icon that carries the state of every
 * background job in its ring, so the athlete can see whether anything runs
 * without opening a list. It opens the jobs screen, and while its tab is in
 * front status notices branch out of it.
 */
export function BackgroundJobsHeaderItem() {
  const mark = useBackgroundJobsMark();
  const { attach, onLayout } = useNoticeAnchorPublisher();

  return (
    <View ref={attach} onLayout={onLayout} collapsable={false}>
      <IconButton
        testID="background-jobs-header-item"
        accessibilityLabel={mark.label}
        onPress={mark.bar.toggle}
        ripple="none"
        style={styles.unclipped}
      >
        <BackgroundJobsMarkGlyph mark={mark} testIDPrefix="background-jobs-header" />
      </IconButton>
      <BackgroundJobsBar
        bar={mark.bar}
        line={mark.line}
        onOpen={() => {
          mark.bar.close();
          openBackgroundJobs();
        }}
        testIDPrefix="background-jobs-header"
      />
    </View>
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
  // The count badge overhangs the glyph's corner, past the button's box, and the button clips
  // to that box by default. This mark draws no ripple, so nothing else relies on the clip.
  unclipped: { overflow: 'visible' },
});
