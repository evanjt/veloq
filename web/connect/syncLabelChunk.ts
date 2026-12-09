// The chip's sync label, fetched the first time a copy or a pass gives the chip something to say.

import { lazy } from 'react';

export const SyncLabel = lazy(() => import('./SyncLabel'));

/** The popover a held copy opens with no phone connected, fetched with the label. */
export const HeldCopyDetails = lazy(() =>
  import('./SyncLabel').then((chunk) => ({ default: chunk.HeldCopyDetails }))
);
