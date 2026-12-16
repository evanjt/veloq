import type { FfiActivityDetailData } from 'veloqrs';

/**
 * Whether Veloq worked out a ride's figures on this phone, so its tiles say so.
 * The detail read answers it per ride; before it answers, nothing is claimed.
 */
export function figuresWorkedOutHere(
  detail: Pick<FfiActivityDetailData, 'figuresComputedHere'> | null | undefined
): boolean {
  return detail?.figuresComputedHere === true;
}
