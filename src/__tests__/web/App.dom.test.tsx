import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { App } from '../../../web/connect/App';
import { ConnectionChip } from '../../../web/connect/ConnectionChip';
import type { State } from '../../../web/connect/link';
import type { Session, Snapshot } from '../../../web/connect/session';
import type { SyncView } from '../../../web/connect/sync';
import { ReadError, type QueryClient } from '../../../web/connect/query';
import { PhoneInFront, QueryProvider, useWrite } from '../../../web/connect/useRead';
import { ReadNotice } from '../../../web/connect/shell/StatePanes';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';
import { useBatch, type Batch, type Write } from '../../../web/connect/useBatch';
import { GarminPane } from '../../../web/connect/GarminPane';
import { notifications } from '@mantine/notifications';
import { useEffect, type ReactNode } from 'react';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { listShortcuts } from '../../../web/connect/shortcuts';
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

const connected = {
  name: 'connected',
  phone: 'demo',
  attempt: 0,
  methods: null,
  version: null,
} as unknown as State;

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
  queries: Session['queries']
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
    queries,
    connectionFacts: async () => null,
  } as unknown as Session;
}

async function mount(state: State, held: boolean, view: SyncView) {
  location.hash = '#/no-such-page';
  const phone = fakePhone(() => ({}));
  await act(async () =>
    renderConnect(
      <QueryProvider client={phone.queries}>
        <App session={session(state, held, view, phone.queries)} onLanguage={() => {}} />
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
  beforeAll(() => {
    useVariant('../../../web/connect/pages/index', 0);
    useVariant('../../../web/connect/syncLabelChunk', 0);
    useVariant('react-i18next', 0);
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

    vaultIt('draws the waiting banner when nothing is held', async () => {
      await mount(waiting, false, sync({}));
      expect(document.getElementById('link-banner')).not.toBeNull();
      expect(document.getElementById('needs-phone')).toBeNull();
    });

    vaultIt('holds the page frame in skeletons while nothing is held', async () => {
      await mount(waiting, false, sync({}));
      const frame = document.getElementById('shell-loading');
      expect(frame?.querySelectorAll('[data-kit="skeleton"]').length).toBeGreaterThan(1);
      expect(frame?.getAttribute('aria-hidden')).toBe('true');
    });

    vaultIt('draws no skeleton frame over a held copy or a connected page', async () => {
      await mount(waiting, true, sync({ asOf: Date.now() - 60_000 }));
      await waitFor(() => expect(document.getElementById('not-found')).not.toBeNull());
      expect(document.getElementById('shell-loading')).toBeNull();
    });

    vaultIt(
      'draws the needs-phone line, empty, from the first connected frame, before any pass has settled',
      async () => {
        await mount(connected, true, sync({}));
        expect(document.getElementById('needs-phone')?.textContent).toBe('');
      }
    );

    vaultIt(
      'keeps the needs-phone line in place, empty, while the phone is connected',
      async () => {
        await mount(connected, true, sync({ asOf: Date.now() }));
        expect(document.getElementById('needs-phone')?.textContent).toBe('');
      }
    );
  });

  describe('the connection chip', () => {
    const chip = (state: State, view: SyncView) =>
      renderConnect(
        <ConnectionChip
          session={
            {
              connectionFacts: async () => null,
              linkSettings: async () => ({ direct: true, directOnly: false, address: null }),
            } as unknown as Session
          }
          state={state}
          failed={false}
          phoneLacks={false}
          since={null}
          copy={view}
          woken={null}
        />
      );

    vaultIt('reads as of the time for a held copy and no phone', async () => {
      chip(waiting, sync({ asOf: Date.now() - 5 * 60_000 }));
      await waitFor(() =>
        expect(document.getElementById('status')?.textContent).toMatch(/^connectPage\.sync\.asOf /)
      );
    });

    vaultIt('reads up to date after a finished pass', async () => {
      chip(connected, sync({ asOf: Date.now() }));
      await waitFor(() =>
        expect(document.getElementById('status')?.textContent).toBe('connectPage.sync.current')
      );
    });

    vaultIt(
      'opens a popover for a held copy with no phone, listing its size and last sync',
      async () => {
        chip(waiting, sync({ asOf: Date.now() - 5 * 60_000, bytes: 2_500_000 }));
        const button = await screen.findByRole('button');
        await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
        fireEvent.click(button);
        await waitFor(() => expect(document.getElementById('held-copy-size')).not.toBeNull());
        expect(document.getElementById('held-copy-size')?.textContent).toContain('2.5');
        expect(document.getElementById('held-copy-as-of')?.textContent).toMatch(
          /connectPage\.sync\.asOf /
        );
      }
    );

    vaultIt('stays closed when nothing is held and no phone is connected', () => {
      chip(waiting, sync({}));
      expect(document.querySelector('button')?.hasAttribute('disabled')).toBe(true);
    });

    vaultIt('keeps the link word when nothing is held', () => {
      chip(waiting, sync({}));
      expect(document.getElementById('status')?.textContent).toBe('connectPage.status.waiting');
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

    vaultIt('shows the Garmin disconnect disabled with the reason', async () => {
      const phone = fakePhone((method) =>
        method === 'garmin.state' ? { status: 'connected', pull: null } : {}
      );
      await act(async () =>
        renderConnect(
          <QueryProvider client={phone.queries}>
            <PhoneInFront.Provider value={false}>
              <GarminPane />
            </PhoneInFront.Provider>
          </QueryProvider>
        )
      );
      const button = await waitFor(() => {
        const found = document.getElementById('garmin-disconnect');
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(document.querySelector('[data-kit="button-reason"]')?.textContent).toBe(
        'connectPage.sync.needsPhoneWrite'
      );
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

describe('connectShellNotFound', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/pages/index', 1);
    useVariant('../../../web/connect/syncLabelChunk', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * @jest-environment jsdom
   *
   * Scenario: the athlete opens the connect page on an address no page is built for, with the phone
   * connected.
   *
   * Expected behaviour: the shell draws the not-found page in its content pane, with a link to the
   * activities page and no activities table; the sidebar marks no entry, and the top bar names the
   * not-found page.
   */

  // The page modules reach the native theme, which the dom project cannot load; only the page under test is real.

  vaultDescribe('the shell on an unknown address', () => {
    vaultIt('draws the not-found page, a way back to activities and no table', async () => {
      await act(async () => mountAt('#/no-such-page'));
      const region = document.getElementById('not-found');
      expect(region).not.toBeNull();
      expect(region?.textContent).toContain('#/no-such-page');
      expect(
        screen.getAllByRole('link').some((link) => link.getAttribute('href') === '#/activities')
      ).toBe(true);
      expect(document.querySelector('table')).toBeNull();
      expect(document.querySelector('[data-kit="data-table"]')).toBeNull();
    });

    vaultIt('marks no sidebar entry and names the page in the top bar', async () => {
      await act(async () => mountAt('#/no-such-page'));
      const nav = document.querySelector('nav');
      expect(nav).not.toBeNull();
      expect(nav?.querySelectorAll('[aria-current]')).toHaveLength(0);
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
        'connectPage.notFound.title'
      );
    });

    vaultIt('marks one sidebar entry on a known address', async () => {
      await act(async () => mountAt('#/activities'));
      expect(document.querySelectorAll('nav [aria-current="page"]')).toHaveLength(1);
      expect(document.getElementById('not-found')).toBeNull();
    });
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

    vaultIt('keeps a plain toast for 6 s and an undo toast for 10 s', () => {
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
      act(() => notify('Saved'));
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      pass(1000);
      expect(screen.queryByText('Saved')).toBeNull();
    });

    vaultIt(
      'marks a confirmation as a status with a check mark, and a failure as an alert with a cross',
      () => {
        mountConnectToastNotifications();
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

    vaultIt('runs the newer undo first, then the older one', () => {
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
      const run = jest.fn();
      act(() => notify('Moved', { label: 'Undo', run }));
      undoKey({ shiftKey: true });
      expect(run).not.toHaveBeenCalled();
      undoKey({ ctrlKey: false, metaKey: true });
      expect(run).toHaveBeenCalledTimes(1);
    });

    vaultIt('leaves Ctrl+Z to a text field that has focus', () => {
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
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
      mountConnectToastNotifications();
      const run = jest.fn();
      act(() => notify('Moved', { label: 'Undo', run }));
      act(() => notify('Saved'));
      undoKey();
      expect(run).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Saved')).toBeTruthy();
    });

    vaultIt(
      'lists the undo key only while an undo toast is live, and names it on the button',
      () => {
        mountConnectToastNotifications();
        act(() => notify('Moved', { label: 'Undo', run: () => {} }));
        expect(undoListed()).toBe(true);
        expect(screen.getByRole('button', { name: 'Undo' }).getAttribute('aria-keyshortcuts')).toBe(
          'Control+Z Meta+Z'
        );
        pass(11_000);
        expect(undoListed()).toBe(false);
      }
    );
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
});
