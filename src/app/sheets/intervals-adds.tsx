import React from 'react';

import { IntervalsAddsSheet } from '@/features/activity/components/stats/IntervalsAddsSheet';
import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** What intervals.icu would add, a sheet route opened from a figure only it supplies, with no input. */

function IntervalsAddsSheetContent() {
  const { isDark } = useTheme();
  return <IntervalsAddsSheet isDark={isDark} onClose={() => goBack()} />;
}

export default withScreenBoundary(IntervalsAddsSheetContent, 'Intervals adds');
