import React from 'react';

import { Stack } from './Stack';
import { WatchCableHeaderItem } from './WatchCableHeaderItem';

/**
 * The trailing actions of a tab's title bar. `trailing` is always the last, at the far right, so
 * the item the caller puts there (the background jobs mark) sits in the same place on every tab
 * as the action pressed least; the tab's own actions come before it. The watch mark comes before
 * `trailing` on every tab, and draws nothing unless a watch is on the cable.
 */
export function TabHeaderActions({
  children,
  trailing,
}: {
  children?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  return (
    <Stack row gap="xs">
      {children}
      <WatchCableHeaderItem />
      {trailing}
    </Stack>
  );
}
