/**
 * Scenario: a route's page draws the attempts chosen in its table along the route, one series at
 * a time, from `route.series`.
 *
 * Expected behaviour: choosing two attempts and pressing the overlay key asks `route.series` once
 * with those two attempts, each the lap at start index 0 of its activity, and draws one line for
 * each; a phone that does not list the read keeps the three views and asks nothing.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { RoutePage } from '../../../web/connect/pages/RouteDetail';
import { parse, type Route } from '../../../web/connect/router';
import { ToastProvider } from '../../../web/connect/ui';
import { demoScript } from '../__shared__/connectDemoLibrary';
import { answerAsk } from '../__shared__/connectPhoneShim';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create, withKit } from '../__shared__/connectKit';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));

const SCRIPT = demoScript({ browserFingerprint: 'a', phoneProof: 'b', phoneFingerprint: 'c' });

function demoPhone(methods?: readonly string[]) {
  return fakePhone((method, params) => {
    const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
    if (answer.error !== undefined) throw new Error(answer.error);
    return answer.result;
  }, methods);
}

type Press = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  target: null;
  preventDefault: () => void;
};

let heard: ((event: Press) => void)[] = [];

beforeEach(() => {
  heard = [];
  const address = { hash: '#/route/route-0', assign: () => undefined };
  (globalThis as { window?: unknown }).window = {
    location: address,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { location?: unknown }).location = address;
  (globalThis as { document?: unknown }).document = {
    activeElement: null,
    addEventListener: (type: string, listener: (event: Press) => void) => {
      if (type === 'keydown') heard.push(listener);
    },
    removeEventListener: (_type: string, listener: (event: Press) => void) => {
      heard = heard.filter((held) => held !== listener);
    },
  };
});

afterEach(() => {
  delete (globalThis as { location?: unknown }).location;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const page = (phone: ReturnType<typeof demoPhone>, route: Route) => (
  <ToastProvider dismissLabel="dismiss">{phone.wrap(<RoutePage route={route} />)}</ToastProvider>
);

async function mount(phone: ReturnType<typeof demoPhone>) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(page(phone, { screen: 'route', id: 'route-0', query: [] }));
  });
  await settle();
  return root;
}

/** The page again at the address the last key or click moved to, as the router would draw it. */
async function follow(root: ReactTestRenderer, phone: ReturnType<typeof demoPhone>) {
  const hash = String((globalThis as { location?: { hash?: string } }).location?.hash ?? '');
  await act(async () => {
    root.update(withKit(page(phone, parse(hash))));
  });
  await settle();
}

async function press(key: string) {
  await act(async () => {
    for (const listener of [...heard]) {
      listener({
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        defaultPrevented: false,
        target: null,
        preventDefault: () => undefined,
      });
    }
  });
  await settle();
}

const rows = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined);

const click = async (node: ReactTestInstance, keys = {}) => {
  await act(async () => {
    node.props.onClick({ shiftKey: false, ctrlKey: false, metaKey: false, ...keys });
  });
};

const lines = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'path' && node.props['data-series'] !== undefined);

it('asks route.series once with the two chosen attempts and draws a line for each', async () => {
  const phone = demoPhone();
  const root = await mount(phone);
  await click(rows(root)[0]!);
  await click(rows(root)[1]!, { ctrlKey: true });
  const chosen = rows(root)
    .slice(0, 2)
    .map((row) => String(row.props['data-row']));

  await press('o');
  await follow(root, phone);

  const asks = phone.callsOf('route.series');
  expect(asks).toHaveLength(1);
  const params = asks[0]!.params as { id: string; laps: unknown[] };
  expect(params.id).toBe('route-0');
  expect(params.laps).toEqual(chosen.map((activityId) => ({ activityId, startIndex: 0 })));
  expect(lines(root)).toHaveLength(2);
  root.unmount();
});

vaultIt(
  'keeps the three views and asks nothing where the phone does not list the read',
  async () => {
    const phone = demoPhone({
      includes: (method: string) => method !== 'route.series',
    } as unknown as readonly string[]);
    const root = await mount(phone);
    const views = root.root.findAll(
      (node) => node.props.id === 'route-views' && Array.isArray(node.props.options)
    )[0]!;
    expect((views.props.options as { value: string }[]).map((option) => option.value)).toEqual([
      'time',
      'spread',
      'delta',
    ]);
    await click(rows(root)[0]!);
    await press('o');
    await follow(root, phone);
    expect(phone.callsOf('route.series')).toHaveLength(0);
    root.unmount();
  }
);
