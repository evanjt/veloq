// A stand-in for `@mantine/notifications` in the connect page's react-test-renderer suites, which
// run in the node environment. The real host measures DOM nodes the renderer lacks. This one keeps
// the shown toasts in a list and draws each as a `toast` kit part with its message and a close
// button, so a suite reads a toast from the tree. A suite installs it with
// `jest.mock('@mantine/notifications', () => require('../__shared__/connectNotificationsStandIn'))`.

import { useEffect, useSyncExternalStore, type ReactNode } from 'react';

type Shown = {
  id: string;
  message: ReactNode;
  closeButtonProps?: { 'aria-label'?: string };
};

let shown: Shown[] = [];
const listeners = new Set<() => void>();
const publish = (next: Shown[]) => {
  shown = next;
  listeners.forEach((listener) => listener());
};

export const notifications = {
  show: (entry: Shown) => publish([...shown.filter((held) => held.id !== entry.id), entry]),
  hide: (id: string) => publish(shown.filter((held) => held.id !== id)),
};

export function Notifications() {
  useEffect(() => publish([]), []);
  const list = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => shown
  );
  return (
    <>
      {list.map((entry) => (
        <div key={entry.id} data-kit="toast">
          {entry.message}
          <button
            type="button"
            aria-label={entry.closeButtonProps?.['aria-label']}
            onClick={() => notifications.hide(entry.id)}
          />
        </div>
      ))}
    </>
  );
}

/** Empties the list between tests. */
export const clearToasts = () => publish([]);
