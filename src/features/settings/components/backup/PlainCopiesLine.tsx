import React from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Button } from '@/shared/ui';

/**
 * Says that a destination also lists plain copies beside its sealed one, and
 * opens the history at that destination, where each can be deleted. Shown only
 * for a count above zero.
 */
export function PlainCopiesLine({ carrier, count }: { carrier: string; count: number }) {
  const { t } = useTranslation();
  if (count <= 0) return null;
  return (
    <Button
      testID={`backup-plain-copies-${carrier}`}
      label={t('backup.plainCopiesHere', { count })}
      variant="secondary"
      size="sm"
      onPress={() => router.push({ pathname: '/backup-history', params: { carrier } })}
    />
  );
}
