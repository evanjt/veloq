import React from 'react';

import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { ExportFormSheet } from '@/features/settings';

/** The export form sheet, opened from the backup screen's Export row: it hands back the form chosen. */
function ExportFormSheetContent() {
  const { input, resolve } = useSheetRequest<'sheets/export-form'>();
  if (input === undefined) return null;
  return <ExportFormSheet keySaved={input.keySaved} onExport={resolve} onCancel={() => goBack()} />;
}

export default withScreenBoundary(ExportFormSheetContent, 'Export form');
