import { RangeCoverage } from 'veloqrs';

/** Whether any range a page draws has activities the device has not fetched. Empty is not partial. */
export function calendarPartlyDownloaded(coverages: readonly RangeCoverage[]): boolean {
  return coverages.some((coverage) => coverage === RangeCoverage.NotFetched);
}
