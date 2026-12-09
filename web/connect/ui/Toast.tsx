// Toasts with an optional undo action, drawn as Mantine notifications. A toast stays until
// dismissed or its lifetime ends, the lifetime pauses while the pointer is over it or keyboard
// focus is inside it, and undo is a real button that runs once. A confirmation is a status with a
// check mark; a failure is an alert with a cross, so it is told apart by more than its words.

import { Box, Group } from '@mantine/core';
import { Notifications, notifications } from '@mantine/notifications';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';

import { controlKeyLabel } from '../keySheet';
import { inField } from '../router';
import { registerShortcut } from '../shortcuts';
import { toastLifetime, type ToastEntry } from './behaviour';
import { ActionLink, Button } from './Button';

type Tone = 'success' | 'error';

/** A link a toast offers beside its message, to what the action made. */
export type ToastOpen = { label: string; href: string };

type Notify = (message: string, undo?: ToastEntry['undo'], tone?: Tone, open?: ToastOpen) => void;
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
  open?: ToastOpen | undefined;
  onUndo: () => void;
}) {
  const mark = MARK[props.tone];
  return (
    <Group wrap="nowrap" gap="var(--web-space-sm)" c="var(--colour-text-primary)">
      <Box component="span" aria-hidden="true" c={mark.colour}>
        {mark.glyph}
      </Box>
      <span>{props.message}</span>
      {props.open ? (
        <ActionLink size="sm" variant="ghost" href={props.open.href}>
          {props.open.label}
        </ActionLink>
      ) : null}
      {props.undo ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={props.onUndo}
          aria-keyshortcuts={UNDO_KEYSHORTCUTS}
        >
          {props.undo.label}
        </Button>
      ) : null}
    </Group>
  );
}

const UNDO_KEYSHORTCUTS = 'Control+Z Meta+Z';

/** Ctrl+Z or Cmd+Z without Shift or Alt, the platform's undo, as the palette takes its key. */
function isUndoKey(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'z'
  );
}

type LiveUndo = { id: string; run: () => void };

export function ToastProvider({
  dismissLabel,
  children,
}: {
  dismissLabel: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const next = useRef(1);
  // Undo toasts still on screen or queued behind the limit, oldest first. The undo key runs the newest.
  const liveUndos = useRef<LiveUndo[]>([]);
  const [undoLive, setUndoLive] = useState(false);

  const forget = useCallback((id: string) => {
    liveUndos.current = liveUndos.current.filter((entry) => entry.id !== id);
    setUndoLive(liveUndos.current.length > 0);
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!isUndoKey(event) || inField(event.target as HTMLElement | null)) return;
      const newest = liveUndos.current[liveUndos.current.length - 1];
      if (!newest) return;
      event.preventDefault();
      newest.run();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!undoLive) return undefined;
    return registerShortcut({
      keys: [controlKeyLabel(navigator.platform, t('connectPage.keys.control')), 'Z'],
      label: 'connectPage.keys.undo',
      group: 'shell',
    });
  }, [undoLive, t]);

  const notify = useCallback<Notify>(
    (message, undo, tone = 'success', open) => {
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
        message: (
          <ToastBody message={message} tone={tone} undo={undo} open={open} onUndo={onUndo} />
        ),
        autoClose: false,
        onClose: () => {
          clock.cancel();
          forget(id);
        },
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
      if (undo) {
        liveUndos.current = [...liveUndos.current, { id, run: onUndo }];
        setUndoLive(true);
      }
      clock.start();
    },
    [dismissLabel, forget]
  );
  return (
    <ToastContext.Provider value={notify}>
      {children}
      <Notifications position="bottom-right" limit={5} />
    </ToastContext.Provider>
  );
}
