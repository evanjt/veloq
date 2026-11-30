// The one place every setting of an item is changed, shown on the item's own
// page. It is a panel in the page and not a modal, so the toast that offers
// Undo stays in reach while it is open. Focus moves to its first switch when
// it opens and returns to what opened it when it closes; Escape closes it.

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { Group, Paper, Stack } from '@mantine/core';

import { Button } from './Button';
import { CARD_SURFACE } from './Card';
import { Switch, TextField } from './Controls';

export type ManageRow = {
  id: string;
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
};

export type ManageGroup = { id: string; title: string; rows: readonly ManageRow[] };

export function ManagePanel(props: {
  id: string;
  title: string;
  hint?: string;
  closeLabel: string;
  /** Fields above the switches, such as a name. */
  fields?: ReactNode;
  groups: readonly ManageGroup[];
  /** The panel's actions, in a row under the switches: a change that is not a setting. */
  actions?: ReactNode;
  /** The engine's refusal of the last change, shown until a change is accepted. */
  refusal?: string | null;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  useEffect(() => {
    const opener = (globalThis as { document?: Document }).document?.activeElement as
      HTMLElement | null | undefined;
    panel.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
    return () => opener?.focus();
  }, []);
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    props.onClose();
  }
  return (
    <Paper
      {...CARD_SURFACE}
      component="section"
      ref={panel}
      id={props.id}
      data-kit="manage"
      role="region"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
    >
      <Stack gap="var(--space-sm)">
        <Group component="header" justify="space-between" wrap="nowrap" gap="var(--space-sm)">
          <h2 id={titleId} data-kit="manage-title">
            {props.title}
          </h2>
          <Button size="sm" variant="ghost" onClick={props.onClose}>
            {props.closeLabel}
          </Button>
        </Group>
        {props.hint ? <p data-kit="manage-hint">{props.hint}</p> : null}
        {props.fields}
        {props.groups.map((group) => (
          <ManageGroupRows key={group.id} group={group} />
        ))}
        {props.actions ? (
          <Group align="flex-end" gap="var(--space-sm)">
            {props.actions}
          </Group>
        ) : null}
        {props.refusal ? (
          <p data-kit="manage-refusal" role="alert">
            {props.refusal}
          </p>
        ) : null}
      </Stack>
    </Paper>
  );
}

function ManageGroupRows({ group }: { group: ManageGroup }) {
  const titleId = useId();
  if (group.rows.length === 0) return null;
  return (
    <Stack role="group" aria-labelledby={titleId} gap="var(--space-xs)">
      <h3 id={titleId} data-kit="manage-group-title">
        {group.title}
      </h3>
      {group.rows.map((row) => (
        <Switch
          key={row.id}
          label={row.label}
          checked={row.on}
          disabled={row.disabled}
          onChange={row.onChange}
        />
      ))}
    </Stack>
  );
}

/**
 * A name as a field with its own save. The draft starts from `value`; a page that wants it reset
 * when the saved name changes gives the field that name as its `key`.
 */
export function NameField(props: {
  label: string;
  saveLabel: string;
  value: string;
  placeholder?: string;
  onSave: (name: string) => void;
}) {
  const [text, setText] = useState(props.value);
  const next = text.trim();
  const save = () => {
    if (next !== '' && next !== props.value) props.onSave(next);
  };
  return (
    <form
      className="rename"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <TextField
        label={props.label}
        value={text}
        {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
        onChange={setText}
      />
      <Button type="submit" disabled={next === '' || next === props.value}>
        {props.saveLabel}
      </Button>
    </form>
  );
}
