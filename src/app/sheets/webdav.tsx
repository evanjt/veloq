import React from 'react';

import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { WebdavSheet } from '@/features/settings';

/** The WebDAV server sheet, opened from the backup destinations page. The page reads the stored server when it closes. */
function WebdavSheetContent() {
  const { input } = useSheetRequest<'sheets/webdav'>();
  if (input === undefined) return null;
  return <WebdavSheet onClose={() => goBack()} />;
}

export default withScreenBoundary(WebdavSheetContent, 'WebDAV');
