import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { CrashLogSheet, type CrashLogState } from '@/features/settings/components/CrashLogSheet';
import { goBack } from '@/shared/app/navigation';
import { shareCrashLog } from '@/shared/app/supportLinks';
import { getCrashLog } from '@/shared/debug/crashLog';
import type { ShareAnchor } from '@/shared/native/shareFile';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/**
 * The on-device crash log, read when the sheet opens and shared from its header. A sheet route
 * with no input.
 */
function CrashLogSheetContent() {
  const { t } = useTranslation();
  const [state, setState] = useState<CrashLogState | null>(null);

  useEffect(() => {
    let live = true;
    getCrashLog().then(
      (entries) => {
        if (live) setState({ status: 'ready', entries });
      },
      () => {
        if (live) setState({ status: 'unreadable' });
      }
    );
    return () => {
      live = false;
    };
  }, []);

  if (!state) return null;

  return (
    <CrashLogSheet
      state={state}
      onShare={(anchor: ShareAnchor) => void shareCrashLog(t, { anchor })}
      onClose={() => goBack()}
    />
  );
}

export default withScreenBoundary(CrashLogSheetContent, 'Crash log');
