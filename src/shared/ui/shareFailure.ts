/**
 * What the athlete is told when a share they started does not open. Both
 * platforms resolve the share promise when the sheet closes, whether a target
 * was chosen or not, so a rejection is a real failure and never a cancel.
 */

import type { TFunction } from 'i18next';

import { inform } from '@/shared/ui/dialog';

/** The device offers no share sheet at all, which is not the same as one that failed. */
export class SharingUnavailableError extends Error {
  constructor() {
    super('Sharing is not available on this device');
    this.name = 'SharingUnavailableError';
  }
}

/** The privacy trim leaves too little of the track for the file to be worth sending. */
export class NothingToShareError extends Error {
  constructor() {
    super('The export privacy trim leaves too little of the track');
    this.name = 'NothingToShareError';
  }
}

export function informShareFailed(error: unknown, t: TFunction): void {
  inform({
    title: t('export.shareFailedTitle'),
    message: t(messageKeyFor(error)),
  });
}

function messageKeyFor(
  error: unknown
): 'export.shareUnavailable' | 'export.gpxTrimmedAway' | 'export.shareFailed' {
  if (error instanceof SharingUnavailableError) return 'export.shareUnavailable';
  if (error instanceof NothingToShareError) return 'export.gpxTrimmedAway';
  return 'export.shareFailed';
}
