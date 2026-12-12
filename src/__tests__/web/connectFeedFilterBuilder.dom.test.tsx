/**
 * @jest-environment jsdom
 *
 * Scenario: the activities page's Add filter popover holds a builder for the stored figures, the
 * sport and device lists and the flags.
 *
 * Expected behaviour: a load bound typed into the builder is written to the address and sent to
 * `feed.page` as a figure filter; it shows as a chip that removes it; choosing a sport adds an exact
 * sport; Clear all drops every filter and leaves the period.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';

import { FeedPage } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { FILTER_PAUSE_MS } from '../../../web/connect/useFilterDraft';
import { QueryProvider } from '../../../web/connect/useRead';
import { card, newestFirst } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { renderConnect } from '../__shared__/connectMantine';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const results = demoResults() as unknown as Record<string, unknown>;

const handler = (method: string) => {
  if (method === 'feed.page') {
    return {
      cards: newestFirst.slice(0, 6).map(card),
      previews: [],
      hasMore: false,
      matchedCount: 6,
      familyCounts: [],
    };
  }
  if (method === 'feed.filterBounds') {
    return {
      oldestTs: 1,
      newestTs: 2,
      minDistance: 1,
      maxDistance: 2,
      minMovingTime: 1,
      maxMovingTime: 2,
      figures: [{ figure: 'load', min: 10, max: 300 }],
      sports: [{ value: 'Gravel ride', count: 4 }],
      devices: [{ value: 'Edge 840', count: 3 }],
    };
  }
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

function Harness() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const follow = () => setHash(window.location.hash);
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return (
    <FeedPage
      route={parse(hash)}
      session={{} as Session}
      snapshot={{ libraryChanges: 0 } as Snapshot}
    />
  );
}

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function openBuilder() {
  fireEvent.click(screen.getByRole('button', { name: 'connectPage.library.addFilter' }));
  await settle();
}

async function mount(hash = '#/activities') {
  window.location.hash = hash;
  const stand = fakePhone(handler);
  renderConnect(
    <QueryProvider client={stand.queries}>
      <Harness />
    </QueryProvider>
  );
  await settle();
  return stand;
}

const lastAsk = (stand: ReturnType<typeof fakePhone>) =>
  stand.callsOf('feed.page').at(-1)!.params as { filters: unknown };

async function typeLoadBound(stand: ReturnType<typeof fakePhone>) {
  await openBuilder();
  fireEvent.change(screen.getByLabelText('connectPage.builder.field'), {
    target: { value: 'figure:load' },
  });
  await settle();
  const [min] = screen.getAllByLabelText(/connectPage\.builder\.min/);
  fireEvent.change(min!, { target: { value: '80' } });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, FILTER_PAUSE_MS + 50));
  });
  await settle();
  return stand;
}

describe('the activities filter builder', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it('sends a typed load bound to the feed and shows a chip that removes it', async () => {
    const stand = await mount();
    await typeLoadBound(stand);
    expect(lastAsk(stand).filters).toEqual({
      figures: [{ figure: 'load', min: 80, max: null }],
      sports: [],
      devices: [],
      flags: [],
      labels: [],
      importRun: null,
    });
    expect(window.location.hash).toContain('figures=load%3A80%3A');
    const remove = screen.getByRole('button', { name: /connectPage\.builder\.remove/ });
    fireEvent.click(remove);
    await settle();
    expect(window.location.hash).not.toContain('figures');
    expect(screen.queryByRole('button', { name: /connectPage\.builder\.remove/ })).toBeNull();
  });

  it('adds an exact sport from the library list and a flag state', async () => {
    const stand = await mount();
    await openBuilder();
    fireEvent.change(screen.getByLabelText('connectPage.builder.field'), {
      target: { value: 'sports' },
    });
    await settle();
    fireEvent.change(screen.getByLabelText('connectPage.builder.sport'), {
      target: { value: 'Gravel ride' },
    });
    await settle();
    expect(lastAsk(stand).filters).toMatchObject({ sports: ['Gravel ride'] });
    fireEvent.change(screen.getByLabelText('connectPage.builder.field'), {
      target: { value: 'flag:indoor' },
    });
    await settle();
    fireEvent.change(screen.getByLabelText(/connectPage\.builder\.state/), {
      target: { value: '1' },
    });
    await settle();
    expect(lastAsk(stand).filters).toMatchObject({
      sports: ['Gravel ride'],
      flags: [{ flag: 'indoor', wanted: true }],
    });
  });

  it('clears every filter and leaves the period', async () => {
    await mount('#/activities?range=thisYear&sports=Ride&flags=indoor%3A1');
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.builder.clearAll' }));
    await settle();
    expect(window.location.hash).toContain('range=thisYear');
    expect(window.location.hash).not.toContain('sports');
  });
});
