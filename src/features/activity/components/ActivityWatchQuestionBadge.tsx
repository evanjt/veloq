import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { clearWatchQuestionNotice, postWatchQuestionNotice } from '@/features/settings/light';
import { useTheme } from '@/shared/app';
import { Badge } from '@/shared/ui/Badge';

interface Props {
  activityId: string;
  name: string;
  open: boolean;
}

/** The mark a lift's card carries while a watch's file holds sets the athlete has not answered for. */
export function ActivityWatchQuestionBadge({ activityId, name, open }: Props) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  useEffect(() => {
    if (open) void postWatchQuestionNotice(activityId, name);
    else void clearWatchQuestionNotice(activityId);
  }, [open, activityId, name]);
  if (!open) return null;
  return (
    <Badge
      tone="warning"
      text={t('strength.watchQuestion.badge')}
      isDark={isDark}
      testID={`activity-card-${activityId}-watch-question`}
    />
  );
}
