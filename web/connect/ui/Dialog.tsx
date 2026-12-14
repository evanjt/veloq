// A modal dialog drawn by the component kit: Tab stays inside it, Escape closes it and focus
// returns to the control that opened it. A confirm names what it changes through its
// title and description and offers the change as its action.

import { Group, Modal } from '@mantine/core';
import type { KeyboardEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, type ButtonVariant } from './Button';

export function Dialog(props: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  /** `top` seats the panel near the top of the window, as a palette sits; the default is the centre. */
  anchor?: 'top';
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  // The page's own Escape closes the activity behind, which a dialog's Escape must not do too.
  const keep = (event: KeyboardEvent) => event.key === 'Escape' && event.stopPropagation();
  return (
    <Modal
      opened={props.open}
      onClose={props.onClose}
      title={props.title}
      centered={props.anchor !== 'top'}
      size="var(--web-layout-dialog)"
      yOffset="var(--web-space-xl)"
      trapFocus
      returnFocus
      closeOnEscape
      withCloseButton
      closeButtonProps={{ 'aria-label': t('common.close') }}
      onKeyDown={keep}
      data-anchor={props.anchor}
    >
      {props.description ? <p>{props.description}</p> : null}
      {props.children}
      <Group justify="flex-end" gap="var(--web-space-sm)" mt="var(--web-space-md)">
        {props.actions}
      </Group>
    </Modal>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  variant?: ButtonVariant;
  /** Controls that sit between the description and the actions, such as a choice the confirm carries. */
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      title={props.title}
      description={props.description}
      onClose={props.onClose}
      actions={
        <>
          <Button onClick={props.onClose}>{props.cancelLabel}</Button>
          <Button
            variant={props.variant ?? 'destructive'}
            onClick={() => {
              props.onConfirm();
              props.onClose();
            }}
          >
            {props.confirmLabel}
          </Button>
        </>
      }
    >
      {props.children}
    </Dialog>
  );
}
