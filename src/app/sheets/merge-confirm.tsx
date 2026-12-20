import React from 'react';

import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { goBack } from '@/shared/app/navigation';
import { MergeConfirmView, useMergeSections } from '@/features/routes';

/**
 * The merge sheet, a sheet route opened with `openSheet` and answered with the section to keep and
 * the one merged into it. What it draws is `MergeConfirmView`.
 */
function MergeConfirmSheetContent() {
  const { input, resolve } = useSheetRequest<'sheets/merge-confirm'>();
  const { previewDropped } = useMergeSections();
  return (
    <MergeConfirmView
      input={input}
      previewDropped={previewDropped}
      onMerge={resolve}
      onCancel={() => goBack()}
    />
  );
}

export default withScreenBoundary(MergeConfirmSheetContent, 'Merge Sections');
