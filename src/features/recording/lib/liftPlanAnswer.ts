import { FfiPlanAnswer, FfiPlanAnswer_Tags, FfiPlanOwner } from 'veloqrs';

import type { PlanAnswer } from './planAnswer';

/**
 * The plan entry the engine keeps on a live lift, as the review holds it. Undefined until the
 * athlete chooses, when the lift answers the entry it was started from.
 */
export function readLiftPlanAnswer(answer: FfiPlanAnswer | undefined): PlanAnswer | undefined {
  if (answer === undefined) return undefined;
  if (answer.tag === FfiPlanAnswer_Tags.None) return { kind: 'none' };
  return {
    kind: 'entry',
    owner: answer.inner.owner === FfiPlanOwner.Source ? 'source' : 'athlete',
    key: answer.inner.key,
  };
}

/** The review's choice as the engine keeps it on the live lift. */
export function liftPlanAnswer(answer: PlanAnswer): FfiPlanAnswer {
  if (answer.kind === 'none') return FfiPlanAnswer.None.new();
  return FfiPlanAnswer.Entry.new({
    owner: answer.owner === 'source' ? FfiPlanOwner.Source : FfiPlanOwner.Athlete,
    key: answer.key,
  });
}
