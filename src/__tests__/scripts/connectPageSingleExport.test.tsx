/**
 * Scenario: a press of Export GPX in an activity's preview while the phone is slow to answer, then
 * refuses.
 *
 * Expected behaviour: the pressed button is busy while the read is pending; when the read fails the
 * page shows one toast with a Try again button, the button is no longer busy, and Try again asks
 * the phone again; a track the privacy trim removed ends in a toast too, not in silence.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Preview } from '../../../web/connect/ObjectPreview';
import { ToastProvider } from '../../../web/connect/ui';
import { fakePhone } from '../__shared__/connectPhone';
import { clearToasts } from '../__shared__/connectNotificationsStandIn';

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

const ACTIVITY = {
  id: 'act-1',
  name: 'Lake loop',
  sportType: 'Ride',
  date: 1_700_000_000,
  distanceMeters: 42_100,
  movingTimeSecs: 5_400,
  elevationGainM: 640,
  avgHr: 141,
  avgPower: 188,
  trainingLoad: 72,
  track: '',
  profile: [],
  sections: [],
  route: null,
};

beforeEach(() => {
  const location = { hash: '#/activities', assign: () => undefined };
  (globalThis as { location?: unknown }).location = location;
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1280,
    location,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { document?: unknown }).document = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  clearToasts();
});
afterEach(async () => {
  await new Promise((done) => setTimeout(done, 50));
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { location?: unknown }).location;
});

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const hostsWhere = (root: ReactTestInstance, test: (node: ReactTestInstance) => boolean) =>
  root.findAll((node) => typeof node.type === 'string' && test(node));

const exportButton = (root: ReactTestRenderer) =>
  hostsWhere(
    root.root,
    (node) =>
      node.type === 'button' &&
      node.findAll((n) => n.children.includes('connectPage.routes.exportGpx')).length > 0
  )[0]!;

const toasts = (root: ReactTestRenderer) =>
  hostsWhere(root.root, (node) => node.props['data-kit'] === 'toast');

async function mount(exportAnswer: () => Promise<unknown>) {
  const stand = fakePhone((method) => {
    if (method === 'activity.preview') return ACTIVITY;
    if (method === 'export.activityGpx') return exportAnswer();
    return undefined;
  });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <ToastProvider dismissLabel="dismiss">
          <Preview kind="activity" id="act-1" />
        </ToastProvider>
      )
    );
  });
  await settle();
  return { root, stand };
}

describe('a single export pressed in the preview', () => {
  it('is busy while pending, then toasts the failure with Try again, which asks again', async () => {
    let reject!: (error: Error) => void;
    let attempt = 0;
    const { root, stand } = await mount(() => {
      attempt += 1;
      return attempt === 1
        ? new Promise((_, fail) => {
            reject = fail;
          })
        : Promise.resolve({ outcome: 'ready', file: { filename: 'a.gpx', content: '<gpx/>' } });
    });
    await act(async () => {
      exportButton(root).props.onClick();
    });
    expect(exportButton(root).props['aria-busy']).toBe(true);
    await act(async () => {
      reject(new Error('timed out'));
    });
    await settle();
    expect(exportButton(root).props['aria-busy']).toBeUndefined();
    expect(toasts(root)).toHaveLength(1);
    const retry = hostsWhere(
      toasts(root)[0]!,
      (node) =>
        node.type === 'button' &&
        node.findAll((n) => n.children.includes('connectPage.singleExport.tryAgain')).length > 0
    )[0]!;
    await act(async () => {
      retry.props.onClick();
    });
    await settle();
    expect(stand.callsOf('export.activityGpx')).toHaveLength(2);
    root.unmount();
  });

  it('toasts when the trim removed the track instead of saving nothing in silence', async () => {
    const { root } = await mount(async () => ({ outcome: 'trimmedAway', file: null }));
    await act(async () => {
      exportButton(root).props.onClick();
    });
    await settle();
    expect(toasts(root)).toHaveLength(1);
    expect(exportButton(root).props['aria-busy']).toBeUndefined();
    root.unmount();
  });
});
