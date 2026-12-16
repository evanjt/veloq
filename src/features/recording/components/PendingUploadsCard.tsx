import React, { useState, useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { useCanWriteBack } from '@/shared/app/source/writeBack';
import { InlineNotice } from '@/shared/ui/InlineNotice';
import { getUnuploadedCount } from '@/features/recording/lib/storage/recordingLibrary';

/**
 * Home banner shown while locally saved recordings are not yet on intervals.icu.
 * A library that cannot write back leaves every recording local, so the banner
 * would never clear and is not drawn.
 */
function PendingUploadsCardInner() {
  const { t } = useTranslation();
  const canUpload = useCanWriteBack();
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
