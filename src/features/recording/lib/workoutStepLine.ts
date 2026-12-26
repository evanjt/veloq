import { formatDistance, formatDuration } from '@/shared/format/format';
import { formatTarget } from './planFollow';
import type { WorkoutView } from './recordingClock';

export type StepLineTranslate = (
  key: string,
  fallback: string,
  values?: Record<string, string | number>
) => string;

/**
 * The followed plan's current step as one line for a surface the screen is not on: its place in
 * the plan, its targets and what is left. Null with no plan or a finished one, so the surface
 * leaves no gap. A step set by neither time nor distance says it is waiting for the athlete.
 */
export function workoutStepLine(
  view: WorkoutView | null,
  translate: StepLineTranslate,
  isMetric: boolean
): string | null {
  if (!view || view.follow.finishedAt != null) return null;
  const { lines, index } = view.follow;
  if (index >= lines.length) return null;

  const parts = [
    translate('recording.stepLine.step', 'Step {{n}} of {{total}}', {
      n: index + 1,
      total: lines.length,
    }),
  ];
  if (view.targets.length) parts.push(view.targets.map(formatTarget).join(' · '));
  if (view.remainingSeconds != null) {
    parts.push(
      translate('recording.stepLine.timeLeft', '{{time}} left', {
        time: formatDuration(view.remainingSeconds),
      })
    );
  } else if (view.remainingMetres != null) {
    parts.push(
      translate('recording.stepLine.distanceLeft', '{{distance}} left', {
        distance: formatDistance(view.remainingMetres, isMetric),
      })
    );
  } else {
    parts.push(translate('recording.stepLine.waiting', 'waiting for you'));
  }
  return parts.join(' · ');
}
