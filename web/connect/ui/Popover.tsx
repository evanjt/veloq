// A panel opened from a control, drawn by the component kit. Focus moves into the panel when it
// opens and stays inside it, Escape closes it and returns focus to the control without reaching
// the page behind, a press outside closes it, and the control reports whether the panel is open.

import { Popover as KitPopover } from '@mantine/core';
import { useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';

import { Button, type ButtonSize } from './Button';

/** The panel around a control the caller draws, which must pass on a `ref`. */
export function PopoverFrame(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  /** The id of the control, for a caller whose page finds it by id; the panel's is derived. */
  id?: string;
  align?: 'start' | 'end';
  className?: string;
  trigger: ReactElement;
  children: ReactNode;
}) {
  // The page's own Escape closes the activity behind, which a panel's Escape must not do too.
  const keep = (event: KeyboardEvent) => event.key === 'Escape' && event.stopPropagation();
  return (
    <KitPopover
      opened={props.open}
      onChange={props.onOpenChange}
      trapFocus
      returnFocus
      withRoles
      withinPortal={false}
      {...(props.id === undefined ? {} : { id: props.id })}
      position={props.align === 'end' ? 'bottom-end' : 'bottom-start'}
    >
      <KitPopover.Target>{props.trigger}</KitPopover.Target>
      <KitPopover.Dropdown
        className={props.className}
        data-kit={props.className === undefined ? 'popover' : undefined}
        aria-label={props.label}
        onKeyDown={keep}
      >
        {props.children}
      </KitPopover.Dropdown>
    </KitPopover>
  );
}

export function Popover(props: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  size?: ButtonSize;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverFrame
      open={open}
      onOpenChange={setOpen}
      label={props.label}
      trigger={
        <Button size={props.size ?? 'md'} aria-expanded={open} onClick={() => setOpen(!open)}>
          {props.trigger}
        </Button>
      }
    >
      {props.children}
    </PopoverFrame>
  );
}
