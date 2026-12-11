/**
 * @jest-environment jsdom
 *
 * Scenario: the connect page's write toasts are Mantine notifications, with the kit's own
 * lifetimes, a hold while the pointer is over a toast or keyboard focus is inside it, and an undo
 * that runs once. The page mounts one host for them, and a refused batch is drawn as a failure.
 *
 * Expected behaviour: a notice shows a toast with its message; undo runs once however often it is
 * pressed and removes the toast; a toast without undo lasts 6 s and one with undo 10 s; a toast
 * the pointer rests on, or that has focus inside it, stays past its lifetime, and when the hold
 * ends the time left runs on. In the production composition a write notice shows one toast, not
 * one per host. A confirmation is a status toast with a check mark, a failure an alert toast with
 * a cross, and a partly refused batch is one alert toast. Ctrl+Z or Cmd+Z runs the newest live
 * undo, and a text field keeps its own undo.
 */

import { notifications } from '@mantine/notifications';
import { act, fireEvent, screen } from '@testing-library/react';
import { useEffect } from 'react';

import { App } from '../../../web/connect/App';
import type { QueryClient } from '../../../web/connect/query';
import type { Session } from '../../../web/connect/session';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { listShortcuts } from '../../../web/connect/shortcuts';
import { ToastProvider, useToast } from '../../../web/connect/ui';
import { useBatch, type Batch, type Write } from '../../../web/connect/useBatch';
import { QueryProvider } from '../../../web/connect/useRead';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';

const raised: { current: ReturnType<typeof useToast> } = { current: () => {} };
const NO_COPY = { holder: true, running: false, owed: 0, fill: null, asOf: null, bytes: null };

function Probe() {
  const notify = useToast();
  useEffect(() => {
    raised.current = notify;
  }, [notify]);
  return null;
}
const notify: ReturnType<typeof useToast> = (message, undo, tone) =>
  raised.current(message, undo, tone);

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

const toastsShown = () => Array.from(document.querySelectorAll<HTMLElement>('[data-kit="toast"]'));

/** A phone that answers every write, except the one at `refuseAt` (counting writes from zero), which it refuses. */
function phoneRefusing(refuseAt: number | null) {
  let seen = 0;
  return fakePhone((method) => {
    if (!method.startsWith('route.')) return {};
    const at = seen;
    seen += 1;
    if (at === refuseAt) throw new Error('phone locked');
    return { ok: true };
  });
}

/** The session the shell reads: a link that has not paired yet, so no page is drawn under the toasts. */
function unpairedSession(queries: QueryClient): Session {
  const snapshot = {
    state: { name: 'unpaired' },
    code: null,
    upload: null,
    libraryExport: null,
    writeNotice: null,
    libraryChanges: 0,
    failed: false,
    connectedSince: null,
    held: false,
    started: true,
    woken: null,
  };
  return {
    subscribe: () => () => {},
    get: () => snapshot,
    dispatch: () => {},
    start: async () => {},
    unlink: () => {},
    retry: () => {},
    sync: {
      subscribe: () => () => {},
      get: () => NO_COPY,
    },
    queries,
    connectionFacts: async () => null,
    importArchive: async () => {},
    exportLibrary: async () => {},
    keepsCopy: async () => true,
    setKeepsCopy: async () => {},
  } as unknown as Session;
}

const writes: Write[] = ['a', 'b', 'c'].map(
  (id) => ({ method: 'route.excludeActivity', params: { id } }) as Write
);
const inverses: Write[] = ['a', 'b', 'c'].map(
  (id) => ({ method: 'route.includeActivity', params: { id } }) as Write
);

/** The page's own composition: the write host over the shell, with a probe for each hook under test. */
function mountComposition(phone: ReturnType<typeof phoneRefusing>) {
  const handles: { notify?: ReturnType<typeof useToast>; batch?: Batch } = {};
  function Handles() {
    const notify = useToast();
    const batch = useBatch(phone.queries, 'failed');
    useEffect(() => {
      handles.notify = notify;
      handles.batch = batch;
    });
    return null;
  }
  renderConnect(
    <QueryProvider client={phone.queries}>
      <WriteToasts>
        <Handles />
        <App session={unpairedSession(phone.queries)} onLanguage={() => {}} />
      </WriteToasts>
    </QueryProvider>
  );
  return handles as { notify: NonNullable<typeof handles.notify>; batch: Batch };
}

// The shell draws no page here: the page modules reach the native theme, which the dom project cannot load.
jest.mock('../../../web/connect/pages/index', () => ({ PAGES: {} }));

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

  vaultIt('keeps a plain toast for 6 s and an undo toast for 10 s', () => {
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

  vaultIt('holds a toast while the pointer is over it', () => {
    mount();
    act(() => notify('Saved'));
    const toast = screen.getByText('Saved').closest('[data-kit="toast"]') as HTMLElement;
    fireEvent.mouseEnter(toast);
    pass(20_000);
    expect(screen.queryByText('Saved')).toBeTruthy();
    fireEvent.mouseLeave(toast);
    pass(7000);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  vaultIt('holds an undo toast while keyboard focus is on it, then resumes the remainder', () => {
    mount();
    act(() => notify('Moved', { label: 'Undo', run: () => {} }));
    pass(4000);
    const button = screen.getByRole('button', { name: 'Undo' });
    act(() => button.focus());
    pass(20_000);
    expect(screen.queryByText('Moved')).toBeTruthy();
    act(() => button.blur());
    pass(5900);
    expect(screen.queryByText('Moved')).toBeTruthy();
    pass(1000);
    expect(screen.queryByText('Moved')).toBeNull();
  });

  vaultIt('keeps a toast held while the pointer is over it and focus is inside it', () => {
    mount();
    act(() => notify('Saved', { label: 'Undo', run: () => {} }));
    const toast = screen.getByText('Saved').closest('[data-kit="toast"]') as HTMLElement;
    fireEvent.mouseEnter(toast);
    act(() => screen.getByRole('button', { name: 'Undo' }).focus());
    fireEvent.mouseLeave(toast);
    pass(20_000);
    expect(screen.queryByText('Saved')).toBeTruthy();
    act(() => screen.getByRole('button', { name: 'Undo' }).blur());
    pass(9900);
    expect(screen.queryByText('Saved')).toBeTruthy();
    pass(1000);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  vaultIt('holds a plain toast while focus is on its close button', () => {
    mount();
    act(() => notify('Saved'));
    const close = screen.getByRole('button', { name: 'Dismiss' });
    act(() => close.focus());
    pass(20_000);
    expect(screen.queryByText('Saved')).toBeTruthy();
    act(() => close.blur());
    pass(5900);
    expect(screen.queryByText('Saved')).toBeTruthy();
    pass(1000);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  vaultIt('dismisses a toast from its close button', () => {
    mount();
    act(() => notify('Saved'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    pass(1000);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  vaultIt(
    'marks a confirmation as a status with a check mark, and a failure as an alert with a cross',
    () => {
      mount();
      act(() => notify('Saved'));
      const confirmed = screen.getByText('Saved').closest('[data-kit="toast"]') as HTMLElement;
      expect(confirmed.getAttribute('role')).toBe('status');
      expect(confirmed.textContent).toContain('✓');
      act(() => notify('Could not move', undefined, 'error'));
      const failed = screen
        .getByText('Could not move')
        .closest('[data-kit="toast"]') as HTMLElement;
      expect(failed.getAttribute('role')).toBe('alert');
      expect(failed.textContent).toContain('✕');
      expect(failed.textContent).not.toContain('✓');
    }
  );
});

describe('undo on the keyboard', () => {
  const undoKey = (init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true, ...init });
  const undoListed = () =>
    listShortcuts().some((shortcut) => shortcut.label === 'connectPage.keys.undo');

  it('runs the newest undo once on Ctrl+Z and removes its toast', () => {
    mount();
    const run = jest.fn();
    act(() => notify('Moved', { label: 'Undo', run }));
    undoKey();
    expect(run).toHaveBeenCalledTimes(1);
    pass(1000);
    expect(screen.queryByText('Moved')).toBeNull();
    undoKey();
    expect(run).toHaveBeenCalledTimes(1);
  });

  vaultIt('runs the newer undo first, then the older one', () => {
    mount();
    const older = jest.fn();
    const newer = jest.fn();
    act(() => notify('First', { label: 'Undo', run: older }));
    act(() => notify('Second', { label: 'Undo', run: newer }));
    undoKey();
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
    undoKey();
    expect(older).toHaveBeenCalledTimes(1);
  });

  vaultIt('takes Cmd+Z as undo, and leaves Ctrl+Shift+Z alone', () => {
    mount();
    const run = jest.fn();
    act(() => notify('Moved', { label: 'Undo', run }));
    undoKey({ shiftKey: true });
    expect(run).not.toHaveBeenCalled();
    undoKey({ ctrlKey: false, metaKey: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  vaultIt('leaves Ctrl+Z to a text field that has focus', () => {
    mount();
    const run = jest.fn();
    act(() => notify('Moved', { label: 'Undo', run }));
    const field = document.createElement('input');
    document.body.appendChild(field);
    act(() => field.focus());
    fireEvent.keyDown(field, { key: 'z', ctrlKey: true });
    expect(run).not.toHaveBeenCalled();
    field.remove();
    undoKey();
    expect(run).toHaveBeenCalledTimes(1);
  });

  vaultIt('runs no undo once its toast has expired', () => {
    mount();
    const expired = jest.fn();
    const live = jest.fn();
    act(() => notify('Moved', { label: 'Undo', run: expired }));
    pass(11_000);
    act(() => notify('Moved again', { label: 'Undo', run: live }));
    undoKey();
    expect(live).toHaveBeenCalledTimes(1);
    undoKey();
    expect(expired).not.toHaveBeenCalled();
  });

  vaultIt('passes Ctrl+Z over a plain toast to the undo toast beneath it', () => {
    mount();
    const run = jest.fn();
    act(() => notify('Moved', { label: 'Undo', run }));
    act(() => notify('Saved'));
    undoKey();
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Saved')).toBeTruthy();
  });

  vaultIt('lists the undo key only while an undo toast is live, and names it on the button', () => {
    mount();
    act(() => notify('Moved', { label: 'Undo', run: () => {} }));
    expect(undoListed()).toBe(true);
    expect(screen.getByRole('button', { name: 'Undo' }).getAttribute('aria-keyshortcuts')).toBe(
      'Control+Z Meta+Z'
    );
    pass(11_000);
    expect(undoListed()).toBe(false);
  });
});

describe('write toasts in the page composition', () => {
  vaultIt('shows one toast for a write notice, not one per toast host', async () => {
    const phone = phoneRefusing(null);
    mountComposition(phone);
    await act(async () => {
      await phone.queries.write(
        'route.excludeActivity',
        { id: 'a' },
        {
          notice: 'connectPage.settings.toast.saved',
          undo: () => ({ method: 'route.includeActivity', params: { id: 'a' } }),
        }
      );
    });
    expect(toastsShown()).toHaveLength(1);
  });

  it('shows a fully accepted batch as one status toast', async () => {
    const phone = phoneRefusing(null);
    const { batch } = mountComposition(phone);
    await act(async () => {
      await batch.run(writes, 'done', inverses, 'undo');
    });
    const shown = toastsShown();
    expect(shown).toHaveLength(1);
    expect(shown[0].getAttribute('role')).toBe('status');
  });

  it('shows a partly refused batch as one alert toast', async () => {
    const phone = phoneRefusing(1);
    const { batch } = mountComposition(phone);
    let outcome: boolean | undefined;
    await act(async () => {
      outcome = await batch.run(writes, 'done', inverses, 'undo');
    });
    expect(outcome).toBe(false);
    const shown = toastsShown();
    expect(shown).toHaveLength(1);
    expect(shown[0].getAttribute('role')).toBe('alert');
  });
});
