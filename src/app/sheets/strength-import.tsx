import React from 'react';

import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { StrengthImportSheet } from '@/features/recording';

/** The sheet a picked strength file opens, from the start screen and from the collection import. */
function StrengthImportSheetContent() {
  return <StrengthImportSheet />;
}

export default withScreenBoundary(StrengthImportSheetContent, 'Import session');
