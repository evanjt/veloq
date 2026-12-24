import React from 'react';

import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { StrengthWatchSheet } from '@/features/recording';

/** The sheet the watch mark opens, in the lift's header and on the strength start screen. */
function StrengthWatchSheetContent() {
  return <StrengthWatchSheet />;
}

export default withScreenBoundary(StrengthWatchSheetContent, 'Watch link');
