/**
 * The one notice the preview summary shows.
 *
 * Several states can hold at once: the live catalogue failed to read, the run
 * failed, the pool is unusable, a start was refused, the library is migrating,
 * the catalogue lags the library. Stacked they push the decision off the sheet,
 * so the most urgent one is shown and the rest wait until it clears.
 */

import type { previewRefusalKey } from './previewRefusal';

type PreviewNoticeTone = 'danger' | 'secondary';

export interface PreviewNoticeState {
  currentFailed: boolean;
  status: string;
  /** The line a refused start shows, from `previewRefusalKey`. */
  refusalKey: ReturnType<typeof previewRefusalKey>;
  migrating: boolean;
  hasResult: boolean;
  /** Activities the live catalogue has never seen; null when the read failed. */
  awaitingDetection: number | null;
}

type PreviewNoticeKey =
  | NonNullable<ReturnType<typeof previewRefusalKey>>
  | 'settings.previewCurrentFailed'
  | 'settings.previewFailed'
  | 'settings.previewPoolUnusable'
  | 'settings.previewKeepAfterUpgrade'
  | 'settings.previewMigrating'
  | 'settings.previewStaleCatalogue';

export interface PreviewNotice {
  testID: string;
  key: PreviewNoticeKey;
  tone: PreviewNoticeTone;
  count?: number;
}

/** In priority order, most urgent first. */
export function previewNotice(state: PreviewNoticeState): PreviewNotice | null {
  if (state.currentFailed) {
    return {
      testID: 'preview-current-failed',
      key: 'settings.previewCurrentFailed',
      tone: 'danger',
    };
  }
  if (state.status === 'error') {
    return { testID: 'preview-failed', key: 'settings.previewFailed', tone: 'danger' };
  }
  if (state.status === 'pool_unusable') {
    return {
      testID: 'preview-pool-unusable',
      key: 'settings.previewPoolUnusable',
      tone: 'danger',
    };
  }
  if (state.refusalKey) {
    return { testID: 'preview-refusal', key: state.refusalKey, tone: 'secondary' };
  }
  if (state.migrating) {
    // With a result on screen what the athlete needs is that Keep waits; without one, that the
    // numbers will shift.
    return {
      testID: 'preview-migrating',
      key: state.hasResult ? 'settings.previewKeepAfterUpgrade' : 'settings.previewMigrating',
      tone: 'secondary',
    };
  }
  if (state.awaitingDetection !== null && state.awaitingDetection > 0) {
    return {
      testID: 'preview-stale-catalogue',
      key: 'settings.previewStaleCatalogue',
      tone: 'secondary',
      count: state.awaitingDetection,
    };
  }
  return null;
}
