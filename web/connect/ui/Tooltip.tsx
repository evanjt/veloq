// A tooltip drawn by the component kit, shown on hover and on keyboard focus after a short delay,
// hidden by Escape, and tied to its control through `aria-describedby`.

import { Tooltip as KitTooltip } from '@mantine/core';
import type { ReactElement } from 'react';

import { TOOLTIP_DELAY_MS } from './behaviour';

export function Tooltip(props: { text: string; children: ReactElement<Record<string, unknown>> }) {
  return (
    <KitTooltip
      label={props.text}
      openDelay={TOOLTIP_DELAY_MS}
      events={{ hover: true, focus: true, touch: false }}
      withinPortal={false}
      position="bottom-start"
    >
      {props.children}
    </KitTooltip>
  );
}
