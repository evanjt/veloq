// Toasts with an optional undo action, drawn as Mantine notifications. A toast stays until
// dismissed or its lifetime ends, the lifetime pauses while the pointer is over it or keyboard
// focus is inside it, and undo is a real button that runs once. A confirmation is a status with a
// check mark; a failure is an alert with a cross, so it is told apart by more than its words.

import { Box, Group } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import { createContext, useCallback, useContext, useRef, type ReactNode } from 'react';

import { toastLifetime, type ToastEntry } from './behaviour';
import { Button } from './Button';

type Tone = 'success' | 'error';

type Notify = (message: string, undo?: ToastEntry['undo'], tone?: Tone) => void;
const ToastContext = createContext<Notify>(() => {});

/** Marks the toast's root so a test or a page script can find it; the notification's data type names no data attribute. */
const TOAST_PART = { 'data-kit': 'toast' } as object;

type Hold = 'pointer' | 'focus';

/**
 * The one clock of a toast. It runs its lifetime once, and each hold stops it: the pointer over
 * the toast, or keyboard focus inside it. A stopped clock keeps the time left, so the toast lasts
 * as long after the hold as it had before.
 */
function toastClock(lifetimeMs: number, onEnd: () => void) {
  const holds = new Set<Hold>();
  let left = lifetimeMs;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (timer !== undefined || holds.size > 0) return;
    since = Date.now();
    timer = setTimeout(() => {
      timer = undefined;
      onEnd();
    }, left);
  };
  const stop = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    left -= Date.now() - since;
  };
  return {
    start: run,
    hold(by: Hold) {
      holds.add(by);
      stop();
    },
    release(by: Hold) {
      holds.delete(by);
      run();
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

export const useToast = () => useContext(ToastContext);

const MARK: Record<Tone, { glyph: string; colour: string }> = {
  success: { glyph: '✓', colour: 'var(--colour-success-text)' },
  error: { glyph: '✕', colour: 'var(--colour-error-text)' },
};

function ToastBody(props: {
  message: string;
  tone: Tone;
  undo?: ToastEntry['undo'];
  onUndo: () => void;
}) {
  const mark = MARK[props.tone];
  return (
    <Group wrap="nowrap" gap="var(--space-sm)" c="var(--colour-text-primary)">
      <Box component="span" aria-hidden="true" c={mark.colour}>
        {mark.glyph}
      </Box>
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
    (message, undo, tone = 'success') => {
      const id = `toast-${next.current++}`;
      let used = false;
      const onUndo = () => {
        if (used) return;
        used = true;
        notifications.hide(id);
        undo?.run();
      };
      const clock = toastClock(
        toastLifetime(undo ? { id: 0, message, undo } : { id: 0, message }),
        () => notifications.hide(id)
      );
      notifications.show({
        id,
        role: tone === 'error' ? 'alert' : 'status',
        message: <ToastBody message={message} tone={tone} undo={undo} onUndo={onUndo} />,
        autoClose: false,
        onClose: () => clock.cancel(),
        ...TOAST_PART,
        onMouseEnter: () => clock.hold('pointer'),
        onMouseLeave: () => clock.release('pointer'),
        onFocus: () => clock.hold('focus'),
        onBlur: (event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            clock.release('focus');
        },
        withCloseButton: true,
        closeButtonProps: { 'aria-label': dismissLabel },
      });
      clock.start();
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
