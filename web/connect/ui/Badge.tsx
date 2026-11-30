// A small status label, drawn by the component kit. The tone is always paired with the text, and
// `mark` adds a glyph so the state does not rest on colour.

import { Badge as KitBadge } from '@mantine/core';

export type BadgeTone = 'neutral' | 'good' | 'warning' | 'bad' | 'record';

const MARKS: Record<BadgeTone, string> = {
  neutral: '',
  good: '✓',
  warning: '!',
  bad: '✕',
  record: '',
};

// The kit colour each tone draws in, and the variant: a tinted ground with the family's text.
const COLOURS: Record<BadgeTone, string> = {
  neutral: 'gray',
  good: 'success',
  warning: 'warning',
  bad: 'danger',
  record: 'achievement',
};

export function Badge(props: { tone?: BadgeTone; children: string }) {
  const tone = props.tone ?? 'neutral';
  return (
    <KitBadge
      data-kit="badge"
      data-tone={tone}
      variant="light"
      color={COLOURS[tone]}
      radius="sm"
      leftSection={MARKS[tone] === '' ? undefined : <span aria-hidden="true">{MARKS[tone]}</span>}
    >
      {props.children}
    </KitBadge>
  );
}
