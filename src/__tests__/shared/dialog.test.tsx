/**
 * Scenario: the athlete's own tap asks for a confirmation, such as delete or sign out, and
 * something raises a notice or a question while the lock screen covers Veloq.
 *
 * Expected behaviour: the dialog is drawn by the app, never by `Alert.alert`, with the title,
 * message and buttons the caller gave. Back and a scrim tap resolve it as the cancel unless the
 * decision is required, and a destructive accept fires one medium impact before its handler.
 * While the lock screen covers the app a dialog is held, then raised in order once it goes. The
 * recorder is never covered, so a dialog there shows at once.
 */
import React from 'react';
import { Alert, Dimensions, Modal, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { uninstallDialogPresenter } from '../__shared__/dialogPresenter';
import { layout } from '@/theme';
import * as haptics from '@/shared/ui/haptics';
import { DialogHost } from '@/shared/ui/DialogHost';
import * as dialog from '@/shared/ui/dialog';
import { useDialogs } from '@/shared/ui/dialog';
import {
  initialLockState,
  reportRecorderInFront,
  reportSignedIn,
  useAppLock,
} from '@/shared/app/appLock';

jest.mock('@/shared/ui/haptics', () => ({ medium: jest.fn() }));
jest.mock('react-native-screens', () => ({
  ...jest.requireActual('react-native-screens'),
  FullWindowOverlay: ({ children }: { children: React.ReactNode }) => children,
}));

const confirmAction = (args: Parameters<typeof dialog.confirmAction>[0]) =>
  act(() => dialog.confirmAction(args));
const chooseAction = (args: Parameters<typeof dialog.chooseAction>[0]) =>
  act(() => dialog.chooseAction(args));
const inform = (args: Parameters<typeof dialog.inform>[0]) => act(() => dialog.inform(args));

const settled = () => new Promise((resolve) => setImmediate(resolve));

function press(label: string) {
  fireEvent.press(screen.getByText(label));
}

function requestClose() {
  fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
}

beforeEach(() => {
  // A modal is the Android window. iOS draws through an overlay, covered at the end of the file.
  jest.replaceProperty(Platform, 'OS', 'android');
  uninstallDialogPresenter();
  useDialogs.setState({ current: null, pending: [] });
  jest.mocked(haptics.medium).mockClear();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(<DialogHost />);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('a confirmation', () => {
  it('draws its title, message and buttons in the app, with no system alert', () => {
    confirmAction({
      title: 'Delete this activity?',
      message: 'It cannot be brought back.',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      onConfirm: () => {},
    });

    expect(screen.getByText('Delete this activity?')).toBeTruthy();
    expect(screen.getByText('It cannot be brought back.')).toBeTruthy();
    expect(screen.getByText('Delete')).toBeTruthy();
    expect(screen.getByText('Keep')).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('gives the accept and the cancel ids a flow can tap in any language', () => {
    const onConfirm = jest.fn();
    confirmAction({ title: 'Sign out?', confirmLabel: 'Sign out', cancelLabel: 'Stay', onConfirm });
    expect(within(screen.getByTestId('dialog-cancel')).getByText('Stay')).toBeTruthy();
    fireEvent.press(screen.getByTestId('dialog-accept'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('runs the confirm once and closes', () => {
    const onConfirm = jest.fn();
    confirmAction({ title: 'Sign out?', confirmLabel: 'Sign out', cancelLabel: 'Stay', onConfirm });
    press('Sign out');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Sign out?')).toBeNull();
  });

  it('takes back and a scrim tap as the cancel', () => {
    const onCancel = jest.fn();
    confirmAction({
      title: 'First',
      confirmLabel: 'Go',
      cancelLabel: 'Stay',
      onConfirm: () => {},
      onCancel,
    });
    requestClose();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('First')).toBeNull();

    confirmAction({
      title: 'Second',
      confirmLabel: 'Go',
      cancelLabel: 'Stay',
      onConfirm: () => {},
      onCancel,
    });
    fireEvent.press(screen.getByTestId('dialog-scrim', { includeHiddenElements: true }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Second')).toBeNull();
  });

  it('ignores back and the scrim when the decision is required', () => {
    const onCancel = jest.fn();
    confirmAction({
      title: 'Choose',
      confirmLabel: 'Go',
      cancelLabel: 'Stay',
      onConfirm: () => {},
      onCancel,
      required: true,
    });
    requestClose();
    fireEvent.press(screen.getByTestId('dialog-scrim', { includeHiddenElements: true }));
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByText('Choose')).toBeTruthy();
  });

  it('feels one medium impact for a destructive accept, none for the cancel', () => {
    confirmAction({
      title: 'Delete?',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      destructive: true,
      onConfirm: () => {},
    });
    press('Keep');
    expect(haptics.medium).not.toHaveBeenCalled();

    confirmAction({
      title: 'Delete again?',
      confirmLabel: 'Delete',
      cancelLabel: 'Keep',
      destructive: true,
      onConfirm: () => {},
    });
    press('Delete');
    expect(haptics.medium).toHaveBeenCalledTimes(1);
  });
});

describe('a choice and a notice', () => {
  it('draws each action of a choice and runs the one pressed', () => {
    const first = jest.fn();
    const second = jest.fn();
    chooseAction({
      title: 'Which?',
      actions: [
        { label: 'Replace', onPress: first },
        { label: 'Merge', onPress: second },
      ],
      cancelLabel: 'Cancel',
    });
    press('Merge');
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('closes a notice by back, and runs its dismiss handler', () => {
    const onDismiss = jest.fn();
    inform({ title: 'Backup not restored', dismissLabel: 'Got it', onDismiss });
    expect(screen.getByText('Got it')).toBeTruthy();
    requestClose();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Backup not restored')).toBeNull();
  });
});

describe('while the lock screen covers', () => {
  beforeEach(() => {
    useAppLock.setState(initialLockState({ on: true, askAfterMs: 0 }), true);
    reportSignedIn(true);
    reportRecorderInFront(false);
  });

  afterEach(() => {
    useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);
  });

  it('holds every dialog until the cover goes, then shows each once in order', async () => {
    inform({ title: 'First' });
    confirmAction({ title: 'Second', confirmLabel: 'Go', cancelLabel: 'No', onConfirm: () => {} });
    await act(settled);
    expect(screen.queryByText('First')).toBeNull();

    await act(async () => {
      useAppLock.setState({ locked: false });
      await settled();
    });
    expect(screen.getByText('First')).toBeTruthy();
    expect(screen.queryByText('Second')).toBeNull();

    requestClose();
    expect(screen.getByText('Second')).toBeTruthy();
  });

  it('shows a dialog at once on the recorder', () => {
    reportRecorderInFront(true);
    inform({ title: 'Sensor lost' });
    expect(screen.getByText('Sensor lost')).toBeTruthy();
  });

  it('shows a dialog at once with nobody signed in', () => {
    reportSignedIn(false);
    inform({ title: 'Not signed in' });
    expect(screen.getByText('Not signed in')).toBeTruthy();
  });
});

describe('the queue when a dialog is never drawn', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('releases a dialog nothing reported as shown, so the next one is raised', () => {
    jest.useFakeTimers();
    useDialogs.setState({ current: null, pending: [] });
    act(() => dialog.inform({ title: 'First notice' }));
    act(() => dialog.inform({ title: 'Second notice' }));
    expect(useDialogs.getState().current?.title).toBe('First notice');

    act(() => {
      jest.advanceTimersByTime(dialog.DIALOG_SHOWN_DEADLINE_MS);
    });

    expect(useDialogs.getState().current?.title).toBe('Second notice');
  });

  it('keeps a dialog the host reported as shown', () => {
    jest.useFakeTimers();
    act(() => dialog.inform({ title: 'Shown notice' }));
    const spec = useDialogs.getState().current!;
    act(() => dialog.reportDialogShown(spec));

    act(() => {
      jest.advanceTimersByTime(dialog.DIALOG_SHOWN_DEADLINE_MS * 5);
    });

    expect(useDialogs.getState().current).toBe(spec);
  });
});

describe('on iOS', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'ios');
  });

  it('draws in a window overlay, not a modal, and reports itself shown', () => {
    jest.useFakeTimers();
    act(() => dialog.inform({ title: 'Over a sheet' }));
    expect(screen.getByText('Over a sheet')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(Modal)).toBeNull();

    act(() => {
      jest.advanceTimersByTime(dialog.DIALOG_SHOWN_DEADLINE_MS * 2);
    });

    expect(screen.getByText('Over a sheet')).toBeTruthy();
    jest.useRealTimers();
  });
});

describe('a message taller than the window', () => {
  const tall = Array.from({ length: 60 }, (_, index) => `Line ${index + 1}`).join('\n');

  it('scrolls the title and message, and keeps the buttons below the scroll', () => {
    inform({ title: 'Long notice', message: tall, dismissLabel: 'Got it' });

    const scroll = screen.getByTestId('dialog-scroll');
    expect(within(scroll).getByText('Long notice')).toBeTruthy();
    expect(within(scroll).getByText(tall)).toBeTruthy();
    expect(within(scroll).queryByText('Got it')).toBeNull();
    expect(screen.getByText('Got it')).toBeTruthy();
  });

  it('caps the card under the window height', () => {
    inform({ title: 'Long notice', message: tall, dismissLabel: 'Got it' });

    const card = StyleSheet.flatten(screen.getByTestId('dialog-card').props.style);
    expect(card.maxHeight).toBeGreaterThan(0);
    expect(card.maxHeight).toBeLessThan(Dimensions.get('window').height);
  });

  it('does not stretch the card across a wide window', () => {
    inform({ title: 'Short notice', dismissLabel: 'Got it' });

    const card = StyleSheet.flatten(screen.getByTestId('dialog-card').props.style);
    expect(card.alignSelf).not.toBe('stretch');
    expect(card.width).toBe('100%');
    expect(card.maxWidth).toBe(layout.maxContentWidth);
  });
});
