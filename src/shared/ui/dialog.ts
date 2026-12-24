/**
 * The one place a dialog is raised. `DialogHost` draws it in the app's own style, over every
 * screen, so a confirmation reads as Veloq on both platforms and never as the system alert. Every
 * dialog can be dismissed unless the decision is `required`: back and a scrim tap count as the
 * cancel, and the cancel is the one a caller names, never a guess by button position.
 *
 * `scripts/run-guards.mjs` refuses a bare "Error" as the title of a failure notice, and ESLint
 * refuses `Alert.alert` anywhere in the app.
 *
 * While the app lock's screen covers the app, a dialog is held rather than shown over it, where
 * anyone holding the phone could read or answer it. The ones held are raised one at a time in the
 * order they came once the cover goes. The recorder is never covered, so a dialog there shows at
 * once.
 */

import { isLockCovered, whenUncovered } from '@/shared/app/appLock';

import * as haptics from './haptics';
import { useDialogs, type DialogButton, type DialogSpec } from './dialogQueue';

export { useDialogs, type DialogButton, type DialogSpec } from './dialogQueue';

/**
 * How long a dialog may sit unshown before the queue moves on. A platform can refuse to present
 * a window, and a dialog nothing reports as drawn would otherwise hold back every later one.
 */
export const DIALOG_SHOWN_DEADLINE_MS = 2000;

let shownSpec: DialogSpec | null = null;
let deadline: ReturnType<typeof setTimeout> | null = null;

function clearDeadline(): void {
  if (deadline !== null) clearTimeout(deadline);
  deadline = null;
}

/** The host calls this once the dialog is on screen, which stops the deadline. */
export function reportDialogShown(spec: DialogSpec): void {
  if (useDialogs.getState().current !== spec) return;
  shownSpec = spec;
  clearDeadline();
}

function armDeadline(spec: DialogSpec): void {
  clearDeadline();
  deadline = setTimeout(() => {
    deadline = null;
    if (useDialogs.getState().current !== spec || shownSpec === spec) return;
    useDialogs.setState({ current: null });
    pump();
  }, DIALOG_SHOWN_DEADLINE_MS);
}

function pump(): void {
  const { current, pending } = useDialogs.getState();
  if (current !== null || pending.length === 0) return;
  // A cover back before the queue ran holds the rest again.
  if (isLockCovered()) {
    void whenUncovered().then(pump);
    return;
  }
  const next = pending[0] as DialogSpec;
  useDialogs.setState({ current: next, pending: pending.slice(1) });
  armDeadline(next);
}

function raise(spec: DialogSpec): void {
  useDialogs.setState((state) => ({ pending: [...state.pending, spec] }));
  pump();
}

/** Closes the dialog shown, then runs what the athlete chose. Returns the handler's result. */
export function settleDialog(spec: DialogSpec, run?: () => unknown): unknown {
  if (useDialogs.getState().current !== spec) return undefined;
  clearDeadline();
  useDialogs.setState({ current: null });
  const result = run?.();
  pump();
  return result;
}

/** Back and a scrim tap: the cancel, unless the decision is required. */
export function dismissDialog(spec: DialogSpec): void {
  if (spec.required) return;
  settleDialog(spec, spec.onDismiss);
}

/**
 * The accept of a destructive action is felt here, ahead of its handler, so a
 * caller never has to remember the impact and cannot forget it.
 */
function accept<Result>(destructive: boolean | undefined, onPress: () => Result): () => Result {
  if (!destructive) return onPress;
  return () => {
    haptics.medium();
    return onPress();
  };
}

export interface ConfirmActionArgs {
  title: string;
  message?: string;
  /** Names the action, never a generic word. */
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  /** Runs on Cancel and on a dismissal by back or a scrim tap. */
  onCancel?: () => void;
  /** A decision the app cannot go on without: back and the scrim do nothing. */
  required?: boolean;
}

/** Ask before one action. */
export function confirmAction(args: ConfirmActionArgs): void {
  raise({
    title: args.title,
    message: args.message,
    buttons: [
      { text: args.cancelLabel, role: 'cancel', onPress: args.onCancel },
      {
        text: args.confirmLabel,
        role: args.destructive ? 'destructive' : 'default',
        onPress: accept(args.destructive, args.onConfirm),
      },
    ],
    required: args.required ?? false,
    onDismiss: args.onCancel,
  });
}

export interface ChoiceAction {
  label: string;
  destructive?: boolean;
  onPress: () => void;
}

export interface ChooseActionArgs {
  title: string;
  message?: string;
  /** One or two actions, the primary last. */
  actions: [ChoiceAction] | [ChoiceAction, ChoiceAction];
  /** A Cancel button, placed just before the primary. */
  cancelLabel?: string;
  /** Runs on Cancel and on a dismissal by back or a scrim tap. */
  onCancel?: () => void;
  required?: boolean;
}

/** Ask between two actions, or one with a way back that is not Cancel's alone. */
export function chooseAction(args: ChooseActionArgs): void {
  const buttons: DialogButton[] = args.actions.map((action) => ({
    text: action.label,
    role: action.destructive ? 'destructive' : 'default',
    onPress: accept(action.destructive, action.onPress),
  }));
  if (args.cancelLabel !== undefined) {
    buttons.splice(buttons.length - 1, 0, {
      text: args.cancelLabel,
      role: 'cancel',
      onPress: args.onCancel,
    });
  }
  raise({
    title: args.title,
    message: args.message,
    buttons,
    required: args.required ?? false,
    onDismiss: args.onCancel,
  });
}

export type InformArgs = {
  /** Names what happened: a failure is "Backup not restored", never a bare "Error". */
  title: string;
  message?: string;
} & (
  | { dismissLabel?: undefined; onDismiss?: undefined }
  /** A handler needs its own button, since the host's default one calls nothing. */
  | { dismissLabel: string; onDismiss?: () => void }
);

/**
 * A notice with one way out, which back and a scrim tap take too. An explanation of how something
 * works opens with `openExplainer` instead.
 */
export function inform(args: InformArgs): void {
  raise({
    title: args.title,
    message: args.message,
    buttons:
      args.dismissLabel === undefined
        ? []
        : [{ text: args.dismissLabel, role: 'default', onPress: args.onDismiss }],
    required: false,
    onDismiss: args.onDismiss,
  });
}
