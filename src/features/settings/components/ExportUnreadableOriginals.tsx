import React from 'react';
import { useTranslation } from 'react-i18next';
import { StatusLine, Txt } from '@/shared/ui';
import {
  unreadableOriginalNames,
  type UnreadableOriginal,
} from '@/features/settings/lib/unreadableOriginals';

/**
 * What a finished library export left out: how many kept originals failed their check, and the
 * rides they belong to. The archive still carries each ride's rows and the FIT built from them.
 * Nothing when every original was read.
 */
export function ExportUnreadableOriginals({
  unreadable,
}: {
  unreadable: readonly UnreadableOriginal[];
}) {
  const { t } = useTranslation();
  if (unreadable.length === 0) return null;
  const message = t('backup.exportUnreadable', {
    count: unreadable.length,
    activities: unreadableOriginalNames(unreadable),
  });
  return (
    <StatusLine tone="error" message={message}>
      <Txt testID="backup-export-unreadable" role="caption" tone="secondary">
        {message}
      </Txt>
    </StatusLine>
  );
}
