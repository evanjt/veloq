import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useActivityBoundsCache } from '@/features/activity';
import { openHistoryRange } from '@/shared/app/historyRange';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';

import { activityHistorySummary } from '../lib/historySummary';
import { ActivitySyncRow } from './ActivitySyncRow';
import { NavRow } from '@/shared/ui';

/**
 * The Settings entry for the activity history: the window held, opening the history sheet, with
 * the running sync's row beneath it.
 */
export function ActivityHistoryRow() {
  const { t } = useTranslation();
  const oldest = useSyncDateRange((s) => s.oldest);
  // Still called: its effect reads the engine's stats on this screen, which the row no longer draws.
  useActivityBoundsCache();
  const subtitle = useMemo(() => activityHistorySummary(oldest, new Date(), t), [oldest, t]);

  return (
    <>
      <NavRow
        icon="history"
        title={t('settings.activityHistory')}
        subtitle={subtitle}
        onPress={openHistoryRange}
        testID="settings-nav-sync"
      />
      <ActivitySyncRow />
    </>
  );
}
