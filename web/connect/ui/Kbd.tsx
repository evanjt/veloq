// A key cap drawn by the component kit, for a key a shortcut names.

import { Kbd as KitKbd } from '@mantine/core';
import type { ReactNode } from 'react';

export function Kbd(props: { children: ReactNode }) {
  return <KitKbd>{props.children}</KitKbd>;
}
