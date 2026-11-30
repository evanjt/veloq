/**
 * @jest-environment jsdom
 *
 * Scenario: the connect page's write toasts are Mantine notifications, with the kit's own
 * lifetimes, a hold while the pointer is over a toast, and an undo that runs once.
 *
 * Expected behaviour: a notice shows a toast with its message; undo runs once however often it is
 * pressed and removes the toast; a toast without undo lasts 6 s and one with undo 10 s; a toast
 * the pointer rests on stays past its lifetime.
 */

import { notifications } from '@mantine/notifications';
import { act, fireEvent, screen } from '@testing-library/react';
import { useEffect } from 'react';

import { ToastProvider, useToast } from '../../../web/connect/ui';
import { renderConnect } from '../__shared__/connectMantine';

const raised: { current: ReturnType<typeof useToast> } = { current: () => {} };
function Probe() {
  const notify = useToast();
  useEffect(() => {
    raised.current = notify;
  }, [notify]);
  return null;
}
const notify: ReturnType<typeof useToast> = (message, undo) => raised.current(message, undo);

function mount() {
  renderConnect(
    <ToastProvider dismissLabel="Dismiss">
      <Probe />
    </ToastProvider>
  );
}

// A toast's close is a chain of timers with a render between each, so time moves in small steps.
const pass = (ms: number) => {
  for (let spent = 0; spent < ms; spent += 100) act(() => void jest.advanceTimersByTime(100));
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => notifications.clean());
  jest.useRealTimers();
});

describe('write toasts on Mantine notifications', () => {
  it('shows the message and runs undo once when pressed twice', () => {
    mount();
    const run = jest.fn();
    act(() => notify('Moved', { label: 'Undo', run }));
    expect(screen.getByText('Moved')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Undo' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    pass(1000);
    expect(screen.queryByText('Moved')).toBeNull();
  });

  it('keeps a plain toast for 6 s and an undo toast for 10 s', () => {
    mount();
    act(() => notify('Saved'));
    act(() => notify('Moved', { label: 'Undo', run: () => {} }));
    pass(5900);
    expect(screen.queryByText('Saved')).toBeTruthy();
    pass(1200);
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.queryByText('Moved')).toBeTruthy();
    pass(4000);
    expect(screen.queryByText('Moved')).toBeNull();
  });

  it('holds a toast while the pointer is over it', () => {
    mount();
    act(() => notify('Saved'));
    const toast = screen.getByText('Saved').closest('[role="alert"]') as HTMLElement;
    fireEvent.mouseEnter(toast);
    pass(20_000);
    expect(screen.queryByText('Saved')).toBeTruthy();
    fireEvent.mouseLeave(toast);
    pass(7000);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('dismisses a toast from its close button', () => {
    mount();
    act(() => notify('Saved'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    pass(1000);
    expect(screen.queryByText('Saved')).toBeNull();
  });
});
