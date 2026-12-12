import { strength } from 'veloqrs';

/**
 * Ask the engine to download and read one activity's FIT file, for whatever
 * its sport takes from it: a strength session's sets, a pool swim's lengths.
 * The read lands in the engine and announces `fitParsed`; nothing is returned.
 */
export function requestFitFile(activityId: string): void {
  strength.fetchAndParseExerciseSets(activityId);
}
