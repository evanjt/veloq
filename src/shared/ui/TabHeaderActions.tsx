import React from 'react';

import { BackgroundJobsHeaderItem } from '@/features/settings/components/BackgroundJobsHeaderItem';
import { Stack } from './Stack';

/**
 * The trailing actions of a tab's title bar. The jobs mark is always the last,
 * at the far right, so it sits in the same place on every tab as the action
 * pressed least; the tab's own actions come before it.
 */
export function TabHeaderActions({ children }: { children?: React.ReactNode }) {
  return (
    <Stack row gap="xs">
      {children}
      <BackgroundJobsHeaderItem />
    </Stack>
  );
}
