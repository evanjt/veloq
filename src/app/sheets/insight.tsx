import React from 'react';

import { InsightDetailSheet } from '@/features/insights';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function InsightSheetContent() {
  const { input } = useSheetRequest<'sheets/insight'>();
  if (!input) return null;

  return <InsightDetailSheet insight={input} onClose={goBack} />;
}

export default withScreenBoundary(InsightSheetContent, 'Insight');
