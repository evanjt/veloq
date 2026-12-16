import React from 'react';

import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { AddSourceSheet } from '@/features/settings';

/** The add-a-source sheet, opened from the account page and from every offer to connect one. */
function AddSourceSheetContent() {
  return <AddSourceSheet />;
}

export default withScreenBoundary(AddSourceSheetContent, 'Add a source');
