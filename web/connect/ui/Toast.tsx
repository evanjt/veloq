// Toasts with an optional undo action, drawn as Mantine notifications. A toast stays until
// dismissed or its lifetime ends, the lifetime pauses while the pointer is over it, and undo is a
// real button that runs once.

import { Group } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { createContext, useCallback, useContext, useRef, type ReactNode } from 'react';

import { toastLifetime, type ToastEntry } from './behaviour';
import { Button } from './Button';

type Notify = (message: string, undo?: ToastEntry['undo']) => void;
const ToastContext = createContext<Notify>(() => {});

/** Marks the toast's root so a test or a page script can find it; the notification's data type names no data attribute. */
const TOAST_PART = { 'data-kit': 'toast' } as object;

export const useToast = () => useContext(ToastContext);

function ToastBody(props: { message: string; undo?: ToastEntry['undo']; onUndo: () => void }) {
  return (
    <Group wrap="nowrap" gap="var(--space-sm)" c="var(--colour-text-primary)">
      <span>{props.message}</span>
      {props.undo ? (
        <Button size="sm" variant="ghost" onClick={props.onUndo}>
          {props.undo.label}
        </Button>
      ) : null}
    </Group>
  );
}

export function ToastProvider({
  dismissLabel,
  children,
}: {
  dismissLabel: string;
  children: ReactNode;
}) {
  const next = useRef(1);
  const notify = useCallback<Notify>(
    (message, undo) => {
      const id = `toast-${next.current++}`;
      let used = false;
      const onUndo = () => {
        if (used) return;
        used = true;
        notifications.hide(id);
        undo?.run();
      };
      notifications.show({
        id,
        message: <ToastBody message={message} undo={undo} onUndo={onUndo} />,
        autoClose: toastLifetime(undo ? { id: 0, message, undo } : { id: 0, message }),
        ...TOAST_PART,
        withCloseButton: true,
        closeButtonProps: { 'aria-label': dismissLabel },
      });
    },
    [dismissLabel]
  );
  return (
    <ToastContext.Provider value={notify}>
      {children}
      <Notifications position="bottom-right" limit={5} />
    </ToastContext.Provider>
  );
}
