// A bordered surface with an optional header: title on the left, actions on the
// right. The surface is the component kit's.

import { Group, Paper } from '@mantine/core';
import type { ReactNode } from 'react';

/** The raised surface a card, a manage panel and a stat tile share, as Paper props. */
export const CARD_SURFACE = {
  p: 'var(--web-space-md)',
  radius: 'lg',
  bg: 'var(--colour-surface-raised)',
  c: 'var(--colour-text-primary)',
  bd: 'var(--stroke-1) solid var(--colour-card-edge)',
} as const;

export function Card(props: {
  children: ReactNode;
  label?: string;
  id?: string;
  /** The element the surface is: a section by default, an article for a card that stands alone. */
  as?: 'section' | 'article';
  /** Data attributes a page style or script reads, written without the `data-` prefix. */
  data?: Record<string, string | true | undefined>;
  /** A class the page names for its own layout rules. */
  className?: string;
}) {
  const data = Object.fromEntries(
    Object.entries(props.data ?? {}).map(([name, value]) => [`data-${name}`, value])
  );
  return (
    <Paper
      {...CARD_SURFACE}
      {...data}
      component={props.as ?? 'section'}
      id={props.id}
      className={props.className}
      data-kit="card"
      aria-label={props.label}
    >
      {props.children}
    </Paper>
  );
}

export function CardHeader(props: {
  title: string;
  actions?: ReactNode;
  /** A class the page names for its own layout rules. */
  className?: string;
}) {
  return (
    <Group
      component="header"
      className={props.className}
      data-kit="card-header"
      justify="space-between"
      wrap="nowrap"
      gap="var(--web-space-sm)"
      mb="var(--web-space-sm-plus)"
    >
      <h2>{props.title}</h2>
      {props.actions ? <div>{props.actions}</div> : null}
    </Group>
  );
}
