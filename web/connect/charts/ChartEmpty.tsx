// The empty state a chart shows in place of its plot: the title, the cause and,
// where the data's owner can fill it, one action.

import { Button, EmptyState } from '../ui';

/** Why a chart is empty, and the action that would fill it, such as a longer range. */
export type EmptyNote = {
  detail?: string;
  action?: { label: string; onSelect: () => void };
};

export function ChartEmpty(props: { title: string; note?: EmptyNote }) {
  const { note } = props;
  return (
    <EmptyState
      title={props.title}
      {...(note?.detail ? { detail: note.detail } : {})}
      {...(note?.action
        ? {
            action: (
              <Button variant="secondary" onClick={note.action.onSelect}>
                {note.action.label}
              </Button>
            ),
          }
        : {})}
    />
  );
}
