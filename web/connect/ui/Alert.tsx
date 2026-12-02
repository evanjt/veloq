// A line the page says about something that went wrong, needs care or is worth knowing. The tone
// never rests on colour alone: each has a mark, and the words carry the meaning. An error is
// announced at once (`role="alert"`); a warning or an info line waits its turn (`role="status"`).

import type { ReactNode } from 'react';

export type AlertTone = 'error' | 'warning' | 'info';

const MARK = { error: '✕', warning: '!', info: 'i' } as const satisfies Record<AlertTone, string>;

/** The mark that stands for a tone, for a surface that draws its own frame. */
export function ToneMark(props: { tone: AlertTone }) {
  return <span aria-hidden="true">{MARK[props.tone]}</span>;
}

export function Alert(props: { tone: AlertTone; id?: string; children: ReactNode }) {
  return (
    <p
      {...(props.id === undefined ? {} : { id: props.id })}
      data-kit="alert"
      data-tone={props.tone}
      role={props.tone === 'error' ? 'alert' : 'status'}
    >
      <ToneMark tone={props.tone} />
      {props.children}
    </p>
  );
}
