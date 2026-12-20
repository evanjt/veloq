import React from 'react';
import { SettingsCard } from './SettingsCard';
import { NotificationKindLink } from './NotificationKindLink';
import { notificationKindFor } from '@/features/settings/lib/notifications/notificationPages';

/**
 * The page an Insights category row opens. A category that is also announced after an activity
 * hosts the row that switches its notification kind; the others have nothing to draw yet.
 */
export function InsightCategoryPage({ category }: { category: string }) {
  if (!notificationKindFor(category)) return null;
  return (
    <SettingsCard>
      <NotificationKindLink category={category} />
    </SettingsCard>
  );
}
