/**
 * @jest-environment jsdom
 *
 * Scenario: the phone is away while the page holds a copy of the library, and while it holds none.
 *
 * Expected behaviour: a held copy is drawn with no link banner over it, so nothing shifts when the
 * phone connects, and the page says in one line that changes need the phone. With nothing held the
 * waiting banner is drawn over the page frame in skeletons, which no drawn page keeps. The chip reads as of the copy's time, and up to date after a finished pass.
 */

import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

import { App } from '../../../web/connect/App';
import { ConnectionChip } from '../../../web/connect/ConnectionChip';
import type { State } from '../../../web/connect/link';
import type { Session, Snapshot } from '../../../web/connect/session';
import type { SyncView } from '../../../web/connect/sync';
import { ReadError } from '../../../web/connect/query';
import { PhoneInFront, QueryProvider, useWrite } from '../../../web/connect/useRead';
import { ReadNotice } from '../../../web/connect/shell/StatePanes';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';
import { useBatch } from '../../../web/connect/useBatch';
import { GarminPane } from '../../../web/connect/GarminPane';

jest.mock('../../../web/connect/pages/index', () => ({
  PAGES: {
    notfound: {
      Component: jest.requireActual('../../../web/connect/pages/NotFound').NotFoundPage,
    },
  },
  preloadPagesWhenIdle: () => undefined,
}));

jest.mock('../../../web/connect/syncLabelChunk', () => ({
  SyncLabel: jest.requireActual('../../../web/connect/SyncLabel').default,
  HeldCopyDetails: jest.requireActual('../../../web/connect/SyncLabel').HeldCopyDetails,
}));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { time?: string }) =>
      options?.time ? `${key} ${options.time}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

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

  vaultIt('keeps the needs-phone line in place, empty, while the phone is connected', async () => {
    await mount(connected, true, sync({ asOf: Date.now() }));
    expect(document.getElementById('needs-phone')?.textContent).toBe('');
  });
});

describe('the connection chip', () => {
  const chip = (state: State, view: SyncView) =>
    renderConnect(
      <ConnectionChip
        session={{ connectionFacts: async () => null } as unknown as Session}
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
