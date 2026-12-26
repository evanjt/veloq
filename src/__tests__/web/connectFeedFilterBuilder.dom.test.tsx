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

import { setUnitSystem } from '../../../web/connect/format';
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
      figures: [
        { figure: 'load', min: 10, max: 300 },
        { figure: 'averageSpeed', min: 2, max: 15 },
        { figure: 'elapsedTime', min: 600, max: 36000 },
        { figure: 'climb', min: 0, max: 2000 },
        { figure: 'temperature', min: -5, max: 35 },
      ],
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

  describe('a figure stored in another unit than the athlete reads', () => {
    async function typeBound(figure: string, text: string) {
      const stand = await mount();
      await openBuilder();
      fireEvent.change(screen.getByLabelText('connectPage.builder.field'), {
        target: { value: `figure:${figure}` },
      });
      await settle();
      const [min] = screen.getAllByLabelText(/connectPage\.builder\.min/);
      fireEvent.change(min!, { target: { value: text } });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, FILTER_PAUSE_MS + 50));
      });
      await settle();
      return stand;
    }

    afterEach(() => setUnitSystem('metric'));

    it('reads a typed average speed in km/h and asks in metres a second', async () => {
      const stand = await typeBound('averageSpeed', '36');
      expect(lastAsk(stand).filters).toMatchObject({
        figures: [{ figure: 'averageSpeed', min: 10, max: null }],
      });
      expect(
        screen.getByRole('button', { name: /connectPage\.builder\.remove.*36 km\/h/ })
      ).toBeTruthy();
    });

    it('reads elapsed time in minutes and asks in seconds', async () => {
      const stand = await typeBound('elapsedTime', '90');
      expect(lastAsk(stand).filters).toMatchObject({
        figures: [{ figure: 'elapsedTime', min: 5400, max: null }],
      });
    });

    it('reads an imperial temperature in degrees Fahrenheit and asks in Celsius', async () => {
      setUnitSystem('imperial');
      const stand = await typeBound('temperature', '212');
      expect(lastAsk(stand).filters).toMatchObject({
        figures: [{ figure: 'temperature', min: 100, max: null }],
      });
    });

    it('reads an imperial climb in feet and asks in metres', async () => {
      setUnitSystem('imperial');
      const stand = await typeBound('climb', '1000');
      expect(lastAsk(stand).filters).toMatchObject({
        figures: [{ figure: 'climb', min: 304.8, max: null }],
      });
    });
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

  describe('the chips for the distance and duration bounds', () => {
    const chipNamed = (name: string) =>
      screen.getByRole('button', { name: new RegExp(`connectPage\\.builder\\.remove.*${name}`) });
    const distanceChip = () => chipNamed('connectPage\\.library\\.distance');
    const durationChip = () => chipNamed('connectPage\\.library\\.duration');
    const clearAll = () => screen.queryByRole('button', { name: 'connectPage.builder.clearAll' });

    it('draws a chip and Clear all for a minimum distance alone, and the chip clears it', async () => {
      await mount('#/activities?minDistance=50000');
      expect(distanceChip()).toBeTruthy();
      expect(clearAll()).not.toBeNull();
      fireEvent.click(distanceChip());
      await settle();
      expect(window.location.hash).not.toContain('minDistance');
      expect(clearAll()).toBeNull();
    });

    it('clears a distance bound from the address with Clear all', async () => {
      await mount('#/activities?maxDistance=100000');
      fireEvent.click(screen.getByRole('button', { name: 'connectPage.builder.clearAll' }));
      await settle();
      expect(window.location.hash).not.toContain('maxDistance');
    });

    it('draws one duration chip for a min and max pair, and the chip clears both bounds', async () => {
      await mount('#/activities?minMovingTime=3600&maxMovingTime=7200');
      expect(screen.getAllByRole('button', { name: /connectPage\.builder\.remove/ })).toHaveLength(
        1
      );
      fireEvent.click(durationChip());
      await settle();
      expect(window.location.hash).not.toContain('minMovingTime');
      expect(window.location.hash).not.toContain('maxMovingTime');
      expect(clearAll()).toBeNull();
    });

    it('draws a chip for an import run, which Clear all also reaches', async () => {
      await mount('#/activities?importRun=7');
      const chip = screen.getByRole('button', { name: /feed\.filter\.importRunUnknown/ });
      expect(chip).toBeTruthy();
      expect(clearAll()).not.toBeNull();
      fireEvent.click(chip);
      await settle();
      expect(window.location.hash).not.toContain('importRun');
    });

    it('shows Clear all for a sport family with no chip of its own, and clears it', async () => {
      await mount('#/activities?sport=ride');
      expect(screen.queryByRole('button', { name: /connectPage\.builder\.remove/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'connectPage.builder.clearAll' }));
      await settle();
      expect(window.location.hash).not.toContain('sport=');
    });

    it('draws neither the row nor Clear all when no bound or filter is set', async () => {
      await mount('#/activities');
      expect(clearAll()).toBeNull();
    });
  });
});
