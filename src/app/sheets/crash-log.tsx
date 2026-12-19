import React from 'react';
import { useTranslation } from 'react-i18next';

import { CrashLogSheet, useCrashLog } from '@/features/settings';
import { goBack } from '@/shared/app/navigation';
import { shareCrashLog } from '@/shared/app/supportLinks';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The on-device crash log, shared from its header. A sheet route with no input. */
function CrashLogSheetContent() {
  const { t } = useTranslation();
  const state = useCrashLog();
  if (!state) return null;
  return (
    <CrashLogSheet
      state={state}
      onShare={(anchor) => void shareCrashLog(t, { anchor })}
      onClose={() => goBack()}
    />
  );
}

export default withScreenBoundary(CrashLogSheetContent, 'Crash log');
