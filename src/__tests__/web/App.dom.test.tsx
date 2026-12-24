import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { App } from '../../../web/connect/App';
import type { State } from '../../../web/connect/link';
import type { Session, Snapshot } from '../../../web/connect/session';
import type { SyncView } from '../../../web/connect/sync';
import { ReadError, type QueryClient } from '../../../web/connect/query';
import { PhoneInFront, QueryProvider, useWrite } from '../../../web/connect/useRead';
import { PairPane, ReadNotice } from '../../../web/connect/shell/StatePanes';
import { toQR } from '../../../web/connect/qr';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';
import { useBatch, type Batch, type Write } from '../../../web/connect/useBatch';
import { notifications } from '@mantine/notifications';
import { useEffect, type ReactNode } from 'react';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { ToastProvider, useToast } from '../../../web/connect/ui';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('../../../web/connect/pages/index', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/pages/index', [
    () => ({
      PAGES: {
        notfound: {
          Component: jest.requireActual('../../../web/connect/pages/NotFound').NotFoundPage,
        },
      },
      preloadPagesWhenIdle: () => undefined,
    }),
    () => ({
      PAGES: {
        notfound: {
          Component: jest.requireActual('../../../web/connect/pages/NotFound').NotFoundPage,
        },
        feed: { Component: () => null },
      },
      preloadPagesWhenIdle: () => undefined,
    }),
    () => ({ PAGES: {} }),
    () => {
      const { MapPane } = jest.requireActual('../../../web/connect/map/MapPane');
      const { useQueries } = jest.requireActual('../../../web/connect/useRead');
      return {
        PAGES: {
          map: {
            Component: () => (
              <MapPane
                label="map-label"
                queries={useQueries()}
                spec={{ sources: [], layers: [] }}
                camera={{}}
                base="light"
              />
            ),
          },
          routes: { Component: () => <p id="routes-page">routes</p> },
          insights: {
            Component: () => {
              throw new Error('the page cannot draw this answer');
            },
          },
        },
        preloadPagesWhenIdle: () => undefined,
      };
    },
  ])
);

// The basemap styles reach the native theme, which this project cannot load.
jest.mock('../../../web/connect/map/style', () => ({
  TERRAIN_PITCH: 45,
  pageAttribution: () => '',
  pageStyle: () => ({ version: 8, sources: {}, layers: [] }),
}));

jest.mock('../../../web/connect/syncLabelChunk', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/syncLabelChunk', [
    () => ({
      SyncLabel: jest.requireActual('../../../web/connect/SyncLabel').default,
      HeldCopyDetails: jest.requireActual('../../../web/connect/SyncLabel').HeldCopyDetails,
    }),
    () => jest.requireActual('../../../web/connect/syncLabelChunk'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { time?: string }) =>
          options?.time ? `${key} ${options.time}` : key,
        i18n: { language: 'en-GB' },
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { address?: string }) =>
          options?.address ? `${key} ${options.address}` : key,
        i18n: { language: 'en-GB' },
      }),
    }),
    () => jest.requireActual('react-i18next'),
  ])
);

const waiting = { name: 'waiting', attempt: 1, long: false } as unknown as State;

const sync = (over: Partial<SyncView>): SyncView => ({
  holder: true,
  running: false,
  owed: 0,
  fill: null,
  asOf: null,
  bytes: null,
  ...over,
});

function session(
  state: State,
  held: boolean,
  view: SyncView,
  queries: Session['queries'],
  over: Partial<Session> = {}
): Session {
  const snapshot: Snapshot = {
    state,
    code: null,
    upload: null,
    libraryExport: null,
    writeNotice: null,
    libraryChanges: 0,
    missingMethod: null,
    failed: false,
    connectedSince: null,
    held,
    started: true,
    woken: null,
    resting: false,
  };
  return {
    subscribe: () => () => {},
    get: () => snapshot,
    sync: { subscribe: () => () => {}, get: () => view },
    dispatch: () => {},
    start: async () => {},
    unlink: () => {},
    retry: () => {},
    keepsCopy: async () => true,
    linkSettings: async () => ({ direct: true, directOnly: false, address: null }),
    keptAddresses: async () => [],
    setLinkSettings: async () => 'saved',
    queries,
    connectionFacts: async () => null,
    ...over,
  } as unknown as Session;
}

async function mount(state: State, held: boolean, view: SyncView, over: Partial<Session> = {}) {
  location.hash = '#/no-such-page';
  const phone = fakePhone(() => ({}));
  await act(async () =>
    renderConnect(
      <QueryProvider client={phone.queries}>
        <App session={session(state, held, view, phone.queries, over)} onLanguage={() => {}} />
      </QueryProvider>
    )
  );
}

const NO_COPY = { holder: true, running: false, owed: 0, fill: null, asOf: null, bytes: null };

function connectedSession(queries: Session['queries']): Session {
  const snapshot: Snapshot = {
    state: { name: 'connected', phone: 'demo', attempt: 0, methods: null, version: null },
    code: null,
    upload: null,
    libraryExport: null,
    writeNotice: null,
    libraryChanges: 0,
    missingMethod: null,
    failed: false,
    connectedSince: null,
    held: false,
    started: true,
    woken: null,
    resting: false,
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
    keepsCopy: async () => true,
    linkSettings: async () => ({ direct: true, directOnly: false, address: null }),
    importArchive: async () => {},
    exportLibrary: async () => {},
  } as unknown as Session;
}

function mountAt(hash: string) {
  location.hash = hash;
  const phone = fakePhone(() => ({}));
  renderConnect(
    <QueryProvider client={phone.queries}>
      <App session={connectedSession(phone.queries)} onLanguage={() => {}} />
    </QueryProvider>
  );
}

const raised: { current: ReturnType<typeof useToast> } = { current: () => {} };

function Probe() {
  const notify = useToast();
  useEffect(() => {
    raised.current = notify;
  }, [notify]);
  return null;
}

const notify: ReturnType<typeof useToast> = (message, undo, tone) =>
  raised.current(message, undo, tone);

function mountConnectToastNotifications() {
  renderConnect(
    <ToastProvider dismissLabel="Dismiss">
      <Probe />
    </ToastProvider>
  );
}

const pass = (ms: number) => {
  for (let spent = 0; spent < ms; spent += 100) act(() => void jest.advanceTimersByTime(100));
};

const toastsShown = () => Array.from(document.querySelectorAll<HTMLElement>('[data-kit="toast"]'));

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
    resting: false,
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
    linkSettings: async () => ({ direct: true, directOnly: false, address: null }),
    setKeepsCopy: async () => {},
  } as unknown as Session;
}

const writes: Write[] = ['a', 'b', 'c'].map(
  (id) => ({ method: 'route.excludeActivity', params: { id } }) as Write
);

const inverses: Write[] = ['a', 'b', 'c'].map(
  (id) => ({ method: 'route.includeActivity', params: { id } }) as Write
);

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

afterAll(settleVariants);

describe('connectHeldCopy', () => {
  const realFetch = globalThis.fetch;
  beforeAll(() => {
    globalThis.fetch = jest.fn(async () => ({ ok: false })) as unknown as typeof fetch;
    useVariant('../../../web/connect/pages/index', 0);
    useVariant('../../../web/connect/syncLabelChunk', 0);
    useVariant('react-i18next', 0);
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
  });

  /**
   * @jest-environment jsdom
   *
   * Scenario: the phone is away while the page holds a copy of the library, and while it holds none.
   *
   * Expected behaviour: a held copy is drawn with no link banner over it, so nothing shifts when the
   * phone connects, and the page says in one line that changes need the phone. With nothing held the
   * waiting banner is drawn over the page frame in skeletons, which no drawn page keeps. The chip reads as of the copy's time, and up to date after a finished pass.
   */

  describe('the page while the phone is away', () => {
    it('draws a held copy with no link banner and says changes need the phone', async () => {
      await mount(waiting, true, sync({ asOf: Date.now() - 60_000 }));
      await waitFor(() => expect(document.getElementById('not-found')).not.toBeNull());
      expect(document.getElementById('link-banner')).toBeNull();
      expect(document.getElementById('needs-phone')?.textContent).toBe(
        'connectPage.sync.needsPhoneWrite'
      );
    });
  });

  describe('a phone that does not answer', () => {
    const unreachable = {
      name: 'waiting',
      attempt: 3,
      long: false,
      unreachable: true,
    } as unknown as State;

    /**
     * Scenario: the link has tried the phone and it did not answer, with nothing held.
     * Expected behaviour: the banner is followed by the address field the settings hold, so
     * the athlete can type where the phone answers; saving it goes through the pane's one save
     * path and then dials at once instead of waiting out the retry.
     */
    it('offers the phone address field and dials at once when one is saved', async () => {
      const retry = jest.fn();
      const setLinkSettings = jest.fn(async () => 'saved' as const);
      await mount(unreachable, false, NO_COPY, { retry, setLinkSettings } as never);

      const field = await waitFor(() => {
        const found = document.querySelector<HTMLInputElement>('#link-address');
        expect(found).not.toBeNull();
        return found as HTMLInputElement;
      });
      expect(field.closest('details')?.open).toBe(true);

      await act(async () => {
        fireEvent.change(field, { target: { value: '203.0.113.5:29170' } });
      });
      await act(async () => {
        fireEvent.submit(field.closest('form') as HTMLFormElement);
      });

      expect(setLinkSettings).toHaveBeenCalledWith(
        expect.objectContaining({ address: '203.0.113.5:29170' })
      );
      await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
    });

    it('does not dial when the address is refused', async () => {
      const retry = jest.fn();
      const setLinkSettings = jest.fn(async () => 'badAddress' as const);
      await mount(unreachable, false, NO_COPY, { retry, setLinkSettings } as never);
      const field = await waitFor(() => {
        const found = document.querySelector<HTMLInputElement>('#link-address');
        expect(found).not.toBeNull();
        return found as HTMLInputElement;
      });
      await act(async () => {
        fireEvent.change(field, { target: { value: 'nonsense' } });
        fireEvent.submit(field.closest('form') as HTMLFormElement);
      });
      expect(retry).not.toHaveBeenCalled();
    });

    /**
     * Scenario: the athlete is typing an address while the retry timer fires and the link dials the
     * kept address, then falls back to waiting.
     * Expected behaviour: the field stays mounted through the dial and keeps the typed text.
     */
    it('keeps the address field and its text through a direct retry', async () => {
      const phone = fakePhone(() => ({}));
      const base = session(waiting, false, NO_COPY, phone.queries);
      let current = base.get();
      const listeners = new Set<() => void>();
      const move = (state: State) => {
        current = { ...current, state };
        act(() => listeners.forEach((listen) => listen()));
      };
      const stepped = {
        ...base,
        subscribe: (listen: () => void) => {
          listeners.add(listen);
          return () => listeners.delete(listen);
        },
        get: () => current,
      } as Session;
      await act(async () =>
        renderConnect(
          <QueryProvider client={phone.queries}>
            <App session={stepped} onLanguage={() => {}} />
          </QueryProvider>
        )
      );
      const field = await waitFor(() => {
        const found = document.querySelector<HTMLInputElement>('#link-address');
        expect(found).not.toBeNull();
        return found as HTMLInputElement;
      });
      await act(async () => {
        fireEvent.change(field, { target: { value: '203.0.113.5:29170' } });
      });

      move({
        name: 'connecting',
        phone: 'p',
        attempt: 1,
        direct: 'first',
      } as unknown as State);
      expect(document.querySelector('#link-address')).toBe(field);

      move({ ...waiting, attempt: 2, route: 'direct' } as unknown as State);
      expect(document.querySelector<HTMLInputElement>('#link-address')?.value).toBe(
        '203.0.113.5:29170'
      );
    });

    it('draws no address field over a held copy, where there is no banner', async () => {
      await mount(unreachable, true, sync({ asOf: Date.now() - 60_000 }));
      await waitFor(() => expect(document.getElementById('not-found')).not.toBeNull());
      expect(document.getElementById('link-address')).toBeNull();
    });
  });

  describe('a page signed out by the phone with a copy of some age', () => {
    const disconnected = { ...waiting, reason: 'disconnected' } as unknown as State;

    it('draws the link banner when nothing is held, whatever the copy age', async () => {
      await mount(disconnected, false, sync({ asOf: Date.now() - 60_000 }));
      expect(document.getElementById('link-banner')).not.toBeNull();
    });

    it('offers Notify phone, and a press calls wakePhone once', async () => {
      const wakePhone = jest.fn();
      await mount(disconnected, false, NO_COPY, { wakePhone });
      fireEvent.click(document.getElementById('link-notify') as HTMLElement);
      expect(wakePhone).toHaveBeenCalledTimes(1);
    });
  });

  describe('a held page while the phone is away', () => {
    it('keeps the sidebar and the page live, so the athlete can move through the copy', async () => {
      await mount(waiting, true, sync({ asOf: Date.now() - 60_000 }));
      await waitFor(() => expect(document.getElementById('not-found')).not.toBeNull());

      const sidebar = document.querySelector('.sidebar-slot');
      const body = document.querySelector('.page-body');
      expect(sidebar?.hasAttribute('inert')).toBe(false);
      expect(body?.hasAttribute('inert')).toBe(false);

      const link = sidebar?.querySelector<HTMLAnchorElement>('a[href="#/routes"]');
      expect(link).not.toBeNull();
      fireEvent.click(link as HTMLAnchorElement);
      await waitFor(() => expect(location.hash).toBe('#/routes'));
    });

    it('keeps the sidebar inert while a link is made with nothing held', async () => {
      await mount(waiting, false, NO_COPY);
      expect(document.querySelector('.sidebar-slot')?.hasAttribute('inert')).toBe(true);
      expect(document.getElementById('link-banner')).not.toBeNull();
    });
  });

  describe('a write while the phone is not in front', () => {
    const wrapper = (inFront: boolean, write: jest.Mock) =>
      function Wrap({ children }: { children: ReactNode }) {
        return (
          <QueryProvider client={{ write } as never}>
            <PhoneInFront.Provider value={inFront}>{children}</PhoneInFront.Provider>
          </QueryProvider>
        );
      };

    it('is blocked with one reason and never sent', async () => {
      const write = jest.fn();
      const { result } = renderHook(() => useWrite(), { wrapper: wrapper(false, write) });
      expect(result.current.blocked).toBe('connectPage.sync.needsPhoneWrite');
      await expect(result.current.run('settings.set' as never, {} as never)).rejects.toBeInstanceOf(
        ReadError
      );
      expect(write).not.toHaveBeenCalled();
    });

    it('is sent while the phone is in front', async () => {
      const write = jest.fn().mockResolvedValue({ result: {} });
      const { result } = renderHook(() => useWrite(), { wrapper: wrapper(true, write) });
      expect(result.current.blocked).toBeNull();
      await act(async () => {
        await result.current.run('settings.set' as never, {} as never);
      });
      expect(write).toHaveBeenCalledTimes(1);
    });
  });

  describe('a write control while the phone is not in front', () => {
    it('names the reason on a batch', () => {
      const phone = fakePhone(() => ({}));
      const wrap = (inFront: boolean) =>
        function Wrap({ children }: { children: ReactNode }) {
          return <PhoneInFront.Provider value={inFront}>{children}</PhoneInFront.Provider>;
        };
      const away = renderHook(() => useBatch(phone.queries, 'failed'), { wrapper: wrap(false) });
      expect(away.result.current.blocked).toBe('connectPage.sync.needsPhoneWrite');
      const here = renderHook(() => useBatch(phone.queries, 'failed'), { wrapper: wrap(true) });
      expect(here.result.current.blocked).toBeNull();
    });
  });

  describe('a read with no phone', () => {
    it('shows the needs-your-phone box with the state action, not a failure', () => {
      renderConnect(
        <ReadNotice
          error={new ReadError('failed', 'activity.live', 'not-connected')}
          subject="Live"
          onRetry={() => {}}
        />
      );
      expect(document.querySelector('[data-read-error="needsPhone"]')?.textContent).toContain(
        'connectPage.sync.needsPhone'
      );
    });
  });
});

describe('the pairing code on its canvas', () => {
  type Rect = { x: number; y: number; w: number; h: number };
  let filled: Rect[] = [];
  let getContext: jest.SpyInstance;

  beforeEach(() => {
    filled = [];
    getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          fillStyle: '',
          fillRect: (x: number, y: number, w: number, h: number) => filled.push({ x, y, w, h }),
        }) as never
    );
  });
  afterEach(() => getContext.mockRestore());

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const invitationOf = (bytes: number) =>
    Array.from({ length: bytes }, (_, i) => ALPHABET[(i * 7919 + 13) % ALPHABET.length]).join('');

  function drawPairing(bytes: number) {
    const text = invitationOf(bytes);
    renderConnect(<PairPane state={{ name: 'unpaired' }} code={text} view="scan" />);
    const canvas = document.getElementById('code') as HTMLCanvasElement;
    const modules = Math.sqrt(toQR(text).length);
    const rects = filled.filter((rect) => rect.w < canvas.width);
    return { canvas, modules, rects };
  }

  it('draws a 505 byte invitation at 5 pixels a module, inside the canvas', () => {
    const { canvas, modules, rects } = drawPairing(505);
    expect(rects.length).toBeGreaterThan(0);
    for (const rect of rects) {
      expect(rect.w).toBeGreaterThanOrEqual(5);
      expect(rect.h).toBeGreaterThanOrEqual(5);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(canvas.width);
      expect(rect.y + rect.h).toBeLessThanOrEqual(canvas.height);
    }
    expect(canvas.width).toBeGreaterThanOrEqual((modules + 8) * 5);
    expect(canvas.height).toBe(canvas.width);
  });

  it('keeps a 281 byte invitation within the 360 pixel canvas', () => {
    const { canvas, rects } = drawPairing(281);
    expect(canvas.width).toBeLessThanOrEqual(360);
    expect(rects.length).toBeGreaterThan(0);
    for (const rect of rects) expect(rect.w).toBeGreaterThanOrEqual(5);
  });
});

describe('connectPageThatCannotDraw', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/pages/index', 3);
    useVariant('../../../web/connect/syncLabelChunk', 1);
    useVariant('react-i18next', 1);
  });

  let quiet: jest.SpyInstance[] = [];
  beforeEach(() => {
    // React reports a caught render error on the console.
    quiet = [
      jest.spyOn(console, 'error').mockImplementation(() => {}),
      jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null),
    ];
  });
  afterEach(() => {
    quiet.forEach((spy) => spy.mockRestore());
    delete (globalThis as { maplibregl?: unknown }).maplibregl;
  });

  const go = (hash: string) =>
    act(async () => {
      location.hash = hash;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

  const sidebar = () => document.querySelector('nav [aria-current="page"]');

  it('says maps need WebGL 2 where the renderer cannot make one, and keeps the frame', async () => {
    (globalThis as { maplibregl?: unknown }).maplibregl = {
      Map: class {
        constructor() {
          throw new Error('Failed to initialise WebGL');
        }
      },
      addProtocol: () => {},
      removeProtocol: () => {},
    };
    await act(async () => mountAt('#/map'));
    const pane = screen.getByRole('region', { name: 'map-label' });
    expect(pane.textContent).toContain('connectPage.map.noWebgl');
    expect(pane.querySelector('button')).toBeNull();
    expect(sidebar()).not.toBeNull();
    await go('#/routes');
    expect(document.getElementById('routes-page')).not.toBeNull();
  });

  it('shows a page that throws as failed inside the frame, and opens the next one', async () => {
    await act(async () => mountAt('#/insights'));
    expect(document.getElementById('page-failed')).not.toBeNull();
    expect(sidebar()).not.toBeNull();
    await go('#/routes');
    expect(document.getElementById('routes-page')).not.toBeNull();
    expect(document.getElementById('page-failed')).toBeNull();
  });
});

describe('connectToastNotifications', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/pages/index', 2);
    useVariant('../../../web/connect/syncLabelChunk', 1);
    useVariant('react-i18next', 2);
  });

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

  // A toast's close is a chain of timers with a render between each, so time moves in small steps.

  /** A phone that answers every write, except the one at `refuseAt` (counting writes from zero), which it refuses. */

  /** The session the shell reads: a link that has not paired yet, so no page is drawn under the toasts. */

  /** The page's own composition: the write host over the shell, with a probe for each hook under test. */

  // The shell draws no page here: the page modules reach the native theme, which the dom project cannot load.

  beforeEach(() => jest.useFakeTimers());

  afterEach(() => {
    act(() => notifications.clean());
    jest.useRealTimers();
  });

  describe('write toasts on Mantine notifications', () => {
    it('shows the message and runs undo once when pressed twice', () => {
      mountConnectToastNotifications();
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
  });

  describe('undo on the keyboard', () => {
    const undoKey = (init: KeyboardEventInit = {}) =>
      fireEvent.keyDown(document, { key: 'z', ctrlKey: true, ...init });

    it('runs the newest undo once on Ctrl+Z and removes its toast', () => {
      mountConnectToastNotifications();
      const run = jest.fn();
      act(() => notify('Moved', { label: 'Undo', run }));
      undoKey();
      expect(run).toHaveBeenCalledTimes(1);
      pass(1000);
      expect(screen.queryByText('Moved')).toBeNull();
      undoKey();
      expect(run).toHaveBeenCalledTimes(1);
    });
  });

  describe('write toasts in the page composition', () => {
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
});
