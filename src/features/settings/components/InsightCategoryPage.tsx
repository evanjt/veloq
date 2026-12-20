import React from 'react';
import { SettingsCard } from './SettingsCard';
import { NotificationKindLink } from './NotificationKindLink';
import { InsightSportFamilies, useInsightSportChoices } from './InsightSportFamilies';
import { notificationKindFor } from '@/features/settings/lib/notifications/notificationPages';

/**
 * The page an Insights category row opens. A category that is also announced after an activity
 * hosts the row that switches its notification kind, and a category that carries a sport hosts
 * the switch for each sport family the library holds.
 */
export function InsightCategoryPage({ category }: { category: string }) {
  const { choices, setFamily } = useInsightSportChoices(category);
  if (!notificationKindFor(category) && choices.length === 0) return null;
  return (
    <SettingsCard>
      {notificationKindFor(category) ? <NotificationKindLink category={category} /> : null}
      <InsightSportFamilies category={category} choices={choices} setFamily={setFamily} />
    </SettingsCard>
  );
}
