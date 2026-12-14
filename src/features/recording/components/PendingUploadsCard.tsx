import React, { useState, useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { useCanUpload } from '@/shared/app/source/useSource';
import { InlineNotice } from '@/shared/ui/InlineNotice';
import { getUnuploadedCount } from '@/features/recording/lib/storage/recordingLibrary';

/**
 * Home banner shown while locally saved recordings are not yet on intervals.icu.
 * A source that cannot upload leaves every recording local, so the banner would
 * never clear and is not drawn.
 */
function PendingUploadsCardInner() {
  const { t } = useTranslation();
  const canUpload = useCanUpload();
  const [count, setCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      getUnuploadedCount().then((n) => {
        if (!cancelled) setCount(n);
      });
      return () => {
        cancelled = true;
      };
    }, [])
  );

  if (!canUpload || count === 0) return null;

  return (
    <InlineNotice
      testID="pending-uploads-card"
      tone="info"
      icon="cloud-upload-outline"
      title={t('recording.library.pendingUploads', { count })}
      onPress={() => navigateTo('/recordings')}
      announce={false}
    />
  );
}

export const PendingUploadsCard = React.memo(PendingUploadsCardInner);
