import React from 'react';

import { InsightDebugPanel } from '@/features/insights';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The last insight pipeline run, a developer-only sheet route opened by a long press on the insights list. */

function InsightDebugSheetContent() {
  // Held so the request settles when the sheet leaves.
  useSheetRequest<'sheets/insight-debug'>();
  return <InsightDebugPanel />;
}

export default withScreenBoundary(InsightDebugSheetContent, 'Insight Debug');
