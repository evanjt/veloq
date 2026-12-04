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

export function Badge(props: {
  tone?: BadgeTone;
  /** A CSS colour drawn as a dot before the text, for a category the tones do not name. */
  swatch?: string;
  children: string;
}) {
  const tone = props.tone ?? 'neutral';
  const mark = props.swatch ? (
    <span aria-hidden="true" data-part="swatch" style={{ backgroundColor: props.swatch }} />
  ) : MARKS[tone] === '' ? undefined : (
    <span aria-hidden="true">{MARKS[tone]}</span>
  );
  return (
    <KitBadge
      data-kit="badge"
      data-tone={tone}
      variant="light"
      color={COLOURS[tone]}
      radius="sm"
      leftSection={mark}
    >
      {props.children}
    </KitBadge>
  );
}
