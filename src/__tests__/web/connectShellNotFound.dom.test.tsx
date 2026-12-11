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

import { act, screen } from '@testing-library/react';

import { App } from '../../../web/connect/App';
import type { Session, Snapshot } from '../../../web/connect/session';
import { QueryProvider } from '../../../web/connect/useRead';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';

// The page modules reach the native theme, which the dom project cannot load; only the page under test is real.
jest.mock('../../../web/connect/pages/index', () => ({
  PAGES: {
    notfound: {
      Component: jest.requireActual('../../../web/connect/pages/NotFound').NotFoundPage,
    },
    feed: { Component: () => null },
  },
  preloadPagesWhenIdle: () => undefined,
}));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { address?: string }) =>
      options?.address ? `${key} ${options.address}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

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
