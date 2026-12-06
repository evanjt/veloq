// What a preview asks the phone: the standing of a route or a section over the whole record.

import type { FfiLinkSectionStandingAsk } from './schema';

/** The window a standing is read over, longer than any library. */
export const STANDING_DAYS = 36_500;

export type PreviewKind = 'activity' | 'route' | 'section';

/** How many of the newest attempts the standing reads list: the last attempt and the chart's line. */
export const STANDING_ATTEMPTS = 12;

/** The ask of `route.standing` and `section.standing`: the newest attempts are the ones listed. */
export function standingAsk(id: string): FfiLinkSectionStandingAsk {
  return {
    id,
    timeRangeDays: STANDING_DAYS,
    sportFilter: null,
    timeRangeEnd: null,
    recentLimit: STANDING_ATTEMPTS,
  };
}
