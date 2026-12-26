import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { readPlannedWorkout } from '@/features/recording/lib/plannedWorkout';
import { toPlanStep } from '@/features/recording/lib/planFollow';
import { useWorkoutOnReturn } from '@/features/recording/hooks/useWorkoutOnReturn';
import {
  useStrengthPausedWatch,
  useStrengthStartWatch,
  useWatchSheet,
} from '@/features/recording/hooks/useStrengthWatch';
import { useLiveStrengthSession } from '@/features/recording/hooks/useLiveStrengthSession';
import {
  getStrengthWatchView,
  subscribeStrengthWatch,
} from '@/features/recording/lib/strengthWatch';
import { manualPrefill } from '@/features/recording/lib/strengthFinishAsk';
import type { ActivityType } from '@/types';
import { fitness, type FfiLiveStrengthSession } from 'veloqrs';
import { formatLocalDate } from '@/shared/time/localDay';
import { lineStrengthStart } from '@/features/recording/lib/recordEntry';

import { ManualEntry } from './ManualEntry';
import { WatchBadge } from './StrengthLiveHeader';
import type { ManualPrefill } from './ManualEntryForm';
import { StrengthLiveSession } from './StrengthLiveSession';
import { StrengthReview } from './StrengthReview';
import { StrengthStart } from './StrengthStart';
import { StrengthWatchPaused } from './StrengthWatchPaused';

/**
 * The strength recorder: the start screen with no session, the session screen while one is live
 * and the review once it is stopped. Which of the three shows is the engine's answer to whether
 * a session is live and whether it has ended, so a restarted app opens where it was.
 */
export function StrengthRecorder({
  activityType,
  pairedEventId,
  lineId,
}: {
  activityType: ActivityType;
  pairedEventId?: number | undefined;
  lineId?: string | undefined;
}) {
  const { t } = useTranslation();
  const live = useLiveStrengthSession();
  useStrengthStartWatch(live);
  useStrengthPausedWatch(live);
  // The live screen sets its own header title and actions, and options set by one screen outlive
  // it, so the start screen and the review set them back to the sport's title with no actions.
  const watchMark = useSyncExternalStore(subscribeStrengthWatch, getStrengthWatchView).mark;
  const openWatchSheet = useWatchSheet(false);
  const startHeader = (
    <Stack.Screen
      options={{
        headerTitle: t(`activityTypes.${activityType}`, activityType),
        headerRight: () =>
          watchMark ? (
            <WatchBadge mark={watchMark} onPress={openWatchSheet} testID="strength-start-watch" />
          ) : null,
      }}
    />
  );
  const plainHeader = (
    <Stack.Screen
      options={{
        headerTitle: t(`activityTypes.${activityType}`, activityType),
        headerRight: () => null,
      }}
    />
  );
  // Read once on arrival: the plan the athlete starts from must not move when a sync lands.
  const [plan] = useState(() => {
    const read = pairedEventId == null ? null : readPlannedWorkout(pairedEventId);
    return read ? { name: read.name, lines: read.lines.map(toPlanStep) } : null;
  });
  // The athlete's own line, read once like the plan: its own workout or a copied session
  // starts from its sets. A line of text alone leaves the start screen as it is.
  const [lineStart] = useState(() => {
    if (!lineId) return null;
    const line = fitness
      .getWeekPlan(formatLocalDate(new Date()))
      .find((candidate) => candidate.id === lineId);
    return line ? lineStrengthStart(line) : null;
  });
  const lineStarted = useRef(false);
  useEffect(() => {
    if (!lineStart || lineStarted.current || live.session) return;
    lineStarted.current = true;
    live.start(lineStart);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The line starts the session once, on arrival.
  }, []);
  // The manual form, opened from the start screen or in place of a workout with no set done.
  const [manual, setManual] = useState<{
    prefill?: ManualPrefill;
    pairedEventId?: number | undefined;
  } | null>(null);
  const logManually = (session: FfiLiveStrengthSession, finishedAt: number) => {
    setManual({
      prefill: manualPrefill(session, finishedAt, t('strength.recorder.reviewName')),
      pairedEventId: session.pairedEventId ?? undefined,
    });
    live.discard();
  };
  useWorkoutOnReturn(live);
  const [finishingPause, setFinishingPause] = useState(false);
  // The ended lift whose review went to the start screen. A start there saves it through the engine.
  const [startingFrom, setStartingFrom] = useState<string | null>(null);

  if (live.session && live.session.endedAt != null && live.session.watchPausedAt != null) {
    if (!finishingPause) {
      return (
        <>
          {plainHeader}
          <StrengthWatchPaused
            session={live.session}
            offered={live.session.watchFinishOffered}
            onFinish={() => setFinishingPause(true)}
            onResume={() => live.edit({ kind: 'Resume' })}
            onReread={live.refresh}
          />
        </>
      );
    }
  }

  if (live.session && live.session.endedAt != null && startingFrom === live.session.id) {
    return (
      <>
        {startHeader}
        <StrengthStart
          start={live.start}
          refused={live.refused}
          plan={
            plan
              ? { ...plan, start: (lines) => live.startFromPlan(lines, pairedEventId, lineId) }
              : null
          }
        />
      </>
    );
  }

  if (live.session && live.session.endedAt != null) {
    return (
      <>
        {plainHeader}
        <StrengthReview
          session={live.session}
          finishedAt={live.session.endedAt}
          activityType={activityType}
          lineId={lineId}
          onStartAnother={() => setStartingFrom(live.session?.id ?? null)}
          onBack={() => {
            setFinishingPause(false);
            live.edit({ kind: 'Resume' });
          }}
        />
      </>
    );
  }
  if (!live.session && manual) {
    return (
      <>
        {plainHeader}
        <ManualEntry
          activityType={activityType}
          pairedEventId={manual.pairedEventId ?? pairedEventId}
          lineId={lineId}
          prefill={manual.prefill}
          unsaved={manual.prefill != null}
        />
      </>
    );
  }
  if (!live.session) {
    return (
      <>
        {startHeader}
        <StrengthStart
          onLogPast={() => setManual({})}
          onLogUnticked={(prefill) => setManual({ prefill })}
          start={live.start}
          refused={live.refused}
          plan={
            plan
              ? { ...plan, start: (lines) => live.startFromPlan(lines, pairedEventId, lineId) }
              : null
          }
        />
      </>
    );
  }
  return <StrengthLiveSession live={live} onLogManual={logManually} />;
}
