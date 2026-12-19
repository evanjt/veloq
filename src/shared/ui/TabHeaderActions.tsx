import React from 'react';

import { BackgroundJobsHeaderItem } from '@/features/settings/components/BackgroundJobsHeaderItem';
import { Stack } from './Stack';

/**
 * The trailing actions of a tab's title bar. The jobs mark is always the
 * leftmost, so it sits in the same place on every tab; the tab's own actions
 * follow it.
 */
export function TabHeaderActions({ children }: { children?: React.ReactNode }) {
  return (
    <Stack row gap="xs">
      <BackgroundJobsHeaderItem />
      {children}
    </Stack>
  );
}
