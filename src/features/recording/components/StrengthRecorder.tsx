import { useEffect, useRef, useState } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { readPlannedWorkout } from '@/features/recording/lib/plannedWorkout';
import { engineLineText } from '@/features/recording/lib/planFollow';
import { useForgottenWorkout } from '@/features/recording/hooks/useForgottenWorkout';
import { useStrengthStartWatch } from '@/features/recording/hooks/useStrengthWatch';
import { useLiveStrengthSession } from '@/features/recording/hooks/useLiveStrengthSession';
import { manualPrefill } from '@/features/recording/lib/strengthFinishAsk';
import type { ActivityType } from '@/types';
import { fitness, type FfiLiveStrengthSession } from 'veloqrs';
import { formatLocalDate } from '@/shared/time/localDay';
import { lineStrengthStart } from '@/features/recording/lib/recordEntry';

import { ManualEntry } from './ManualEntry';
import type { ManualPrefill } from './ManualEntryForm';
import { StrengthLiveSession } from './StrengthLiveSession';
import { StrengthReview } from './StrengthReview';
import { StrengthStart } from './StrengthStart';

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
  // The live screen sets its own header title and actions, and options set by one screen outlive
  // it, so the start screen and the review set them back to the sport's title with no actions.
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
    return read ? { name: read.name, lines: read.lines.map(engineLineText) } : null;
  });
  // The athlete's own line, read once like the plan: a saved workout or a copied session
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
  const [manual, setManual] = useState<{ prefill?: ManualPrefill } | null>(null);
  const logManually = (session: FfiLiveStrengthSession, finishedAt: number) => {
    setManual({
      prefill: manualPrefill(session, finishedAt, t('strength.recorder.reviewName')),
    });
    live.discard();
  };
  useForgottenWorkout(live, logManually);

  if (live.session && live.session.endedAt != null) {
    return (
      <>
        {plainHeader}
        <StrengthReview
          session={live.session}
          finishedAt={live.session.endedAt}
          activityType={activityType}
          pairedEventId={pairedEventId}
          lineId={lineId}
          onBack={() => live.edit({ kind: 'Resume' })}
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
          pairedEventId={pairedEventId}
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
        {plainHeader}
        <StrengthStart
          onLogPast={() => setManual({})}
          start={live.start}
          refused={live.refused}
          plan={plan ? { ...plan, start: live.startFromPlan } : null}
        />
      </>
    );
  }
  return <StrengthLiveSession live={live} onLogManual={logManually} />;
}
