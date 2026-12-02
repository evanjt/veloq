// The head of a detail page, under the top bar that holds the page's name. It
// has two forms. `facts` is a dotted line of facts with a provenance note, for
// pages without a sport. `meta` adds the sport's glyph, a note on where the
// data came from and an id for the line, for the activity page; its actions are
// at most two primary ones kept in view and one menu for the rest. A setting of
// the item is not an action: it sits in the item's Manage panel.

import { Group } from '@mantine/core';
import type { ReactNode } from 'react';

import { ActionLink } from './Button';
import { Menu, type MenuItem } from './Menu';

type Facts = {
  /** The facts in reading order, each shown when present, joined by a dot. */
  facts: (string | null | undefined)[];
  provenance?: string;
  actions?: ReactNode;
};

/** A link to the item before or after this one; without an address it is drawn disabled, and the hint says why. */
export type Step = { text: string; href: string | null; hint?: string };

type Meta = {
  id?: string;
  glyph: ReactNode;
  /** The id of the line saying when and what, for a test or a link to read. */
  metaId?: string;
  meta: ReactNode;
  note?: ReactNode;
  /** A one-line notice beside the facts, such as what the item lacks. */
  notice?: { id: string; text: string } | undefined;
  /** Links to the items either side of this one in its list. */
  steps?: { label: string; older: Step; newer: Step };
  /** The actions kept in view; a missing one is left out. */
  primary?: readonly [ReactNode?, ReactNode?];
  /** The rest of the actions, behind one button; no items draws no button. */
  menu?: { label: string; trigger: string; items: readonly MenuItem[] };
  actionsLabel?: string;
};

export function DetailHeader(props: Facts | Meta) {
  if ('facts' in props) {
    const facts = props.facts.filter((fact): fact is string => Boolean(fact));
    return (
      <header className="detail-head">
        <p className="detail-facts">
          {facts.join(' · ')}
          {props.provenance ? <span className="detail-provenance">{props.provenance}</span> : null}
        </p>
        {props.actions ? <div className="detail-actions">{props.actions}</div> : null}
      </header>
    );
  }
  const primary = (props.primary ?? []).filter(Boolean);
  const menu = props.menu && props.menu.items.length > 0 ? props.menu : null;
  return (
    <header id={props.id} data-kit="detail-header">
      <span data-kit="detail-glyph">{props.glyph}</span>
      <div data-kit="detail-meta">
        <p id={props.metaId}>{props.meta}</p>
        {props.note ? <p data-kit="detail-note">{props.note}</p> : null}
        {props.notice ? (
          <p id={props.notice.id} data-kit="detail-note" role="status">
            {props.notice.text}
          </p>
        ) : null}
      </div>
      {props.steps ? (
        <nav aria-label={props.steps.label} data-kit="detail-steps">
          {[props.steps.older, props.steps.newer].map((step) => (
            <ActionLink
              key={step.text}
              variant="ghost"
              size="sm"
              href={step.href}
              {...(step.hint === undefined ? {} : { hint: step.hint })}
            >
              {step.text}
            </ActionLink>
          ))}
        </nav>
      ) : null}
      {primary.length > 0 || menu ? (
        <Group
          role="group"
          aria-label={props.actionsLabel}
          data-kit="detail-actions"
          gap="var(--space-sm)"
          wrap="nowrap"
        >
          {primary}
          {menu ? (
            <Menu label={menu.label} trigger={menu.trigger} items={menu.items} size="sm" />
          ) : null}
        </Group>
      ) : null}
    </header>
  );
}
