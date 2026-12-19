/**
 * The one place a running sync reports its step, as a status pill in the
 * floating stack, so it shows on every route.
 *
 * A routine check stays quiet: before the notice threshold the jobs mark's
 * ring is the only sign of a sync, and the pill shows once the sync has run
 * past it. Once the metadata sync has settled, the GPS download the engine
 * carries on with shows here too, counted, on the same threshold.
 *
 * It is the status pill like any other, on the raised surface, and its one
 * blue is the ring's turning arc in the on colour over the track. The ring
 * turns slowly, the title is the word beside the counts, the step's name sits
 * whole on its own line, and each step stays on screen for a minimum time and
 * cross-fades into the next, so a burst of quick steps reads as a few calm
 * changes. A screen that shows the sync's progress itself, the feed's
 * first-sync view, puts it aside while it is in front, so one indicator counts
 * the steps and not two.
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SyncState } from 'veloqrs';

import { FloatingPill, type StatusNotice } from './FloatingPill';
import { formatSyncProgressParts, formatTrackProgressParts } from '@/shared/format/syncProgress';
import { useSyncStatus, useTrackStage } from '@/shared/native/useSyncStatus';
import { useSyncPillYielded } from './syncPillYield';
import { SYNC_NOTICE_THRESHOLD_MS } from './syncPillVisible';
import { useSyncIndicator } from './useSyncIndicator';
import { duration, iconSize } from '@/theme';
import { SpinningRing } from './SpinningRing';

/** The least time one step's line stays on screen before the next replaces it. */
export const SYNC_MESSAGE_HOLD_MS = duration.hold;

interface SyncLine {
  label: string;
  counts: string | null;
}

/**
 * The line to draw, held for `SYNC_MESSAGE_HOLD_MS` before a new step, or the
 * end of the sync, replaces it. Steps that arrive inside the hold are skipped
 * for the latest one. A new count inside the same step follows at once, since
 * it moves the same line on rather than replacing it.
 */
function useHeldLine(latest: SyncLine | null): SyncLine | null {
  const [shown, setShown] = useState<SyncLine | null>(null);
  // Whether the shown step has had its time, so the next one may replace it.
  const [free, setFree] = useState(true);

  const label = latest?.label ?? null;
  const shownLabel = shown?.label ?? null;

  if (label !== shownLabel && (free || shownLabel === null)) {
    setShown(latest);
    setFree(latest === null);
  }

  useEffect(() => {
    if (free) return undefined;
    const timer = setTimeout(() => setFree(true), SYNC_MESSAGE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [shownLabel, free]);

  return label === shownLabel ? latest : shown;
}

function SyncMark() {
  return <SpinningRing size={iconSize.xs} testID="sync-progress-mark" />;
}

/**
 * Whether a stretch of work has run past `afterMs`, the notice threshold unless
 * another is given. One timer starts with `active` and wakes at the end of that
 * period, so a stretch that ends sooner never raises the pill or the ring.
 */
function useGraceElapsed(active: boolean, afterMs = SYNC_NOTICE_THRESHOLD_MS): boolean {
  const [graced, setGraced] = useState(false);

  useEffect(() => {
    if (!active) return undefined;
    const timer = setTimeout(() => setGraced(true), afterMs);
    return () => {
      clearTimeout(timer);
      setGraced(false);
    };
  }, [active, afterMs]);

  return graced;
}

/**
 * The sync's notice: the step that runs once the sync is past the notice
 * threshold, or the GPS download that carries on after it, and nothing while a
 * screen that counts the steps itself is in front.
 */
export function useSyncNotice(): StatusNotice | null {
  const { t } = useTranslation();
  const status = useSyncStatus();
  const stage = useTrackStage();

  const shown = useSyncIndicator() === 'notice';
  // The GPS download carries on after the metadata sync settles, so its line
  // takes the pill then. While a metadata step runs, that step keeps the pill.
  const trackParts = formatTrackProgressParts(stage, t);
  const trackGraced = useGraceElapsed(trackParts !== null);
  const trackLine = trackGraced && status?.state !== SyncState.Syncing ? trackParts : null;
  const line = useHeldLine(shown ? formatSyncProgressParts(status, t) : trackLine);
  const yielded = useSyncPillYielded();

  if (!line || yielded) return null;

  // The drawn word is the same for every step, with the step's count after it;
  // the step's name is spoken with it.
  const updating = t('notice.updating') as string;
  return {
    lead: <SyncMark />,
    title: line.counts === null ? updating : `${updating} ${line.counts}`,
    titleKey: line.label,
    detail: line.label,
    numericTitle: true,
    announcement: t('settings.syncActivities') as string,
    testID: 'sync-progress-pill',
  };
}

export function SyncPill() {
  const notice = useSyncNotice();
  return notice === null ? null : <FloatingPill {...notice} />;
}
