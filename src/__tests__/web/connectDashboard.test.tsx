import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { FitnessPage, InsightsPage } from '../../../web/connect/pages/Dashboard';
import { ActivityRoute } from '../../../web/connect/pages/ActivityPage';
import { LivePage } from '../../../web/connect/pages/LivePage';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import { StrengthPage } from '../../../web/connect/pages/Strength';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { fakePhone } from '../__shared__/connectPhone';
import type { ReactElement } from 'react';
import { SettingsPage } from '../../../web/connect/pages/Settings';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

const FEED_ONLY = ['link.hello', 'feed.page', 'feed.summary', 'feed.sparklines'];

const phone = () =>
  fakePhone(() => {
    throw new Error('a method the phone lacks was asked');
  }, FEED_ONLY);

const snapshot = {
  libraryChanges: 0,
  state: { name: 'connected', methods: FEED_ONLY },
} as Snapshot;

const props = (address: string) => ({
  session: {} as Session,
  snapshot,
  route: parse(address),
});

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return root;
}

const unsupported = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.props['data-read-error'] === 'unsupported');

const wording = (root: ReactTestRenderer) => JSON.stringify(root.toJSON());

const FAILURE_WORDING = [
  'connectPage.routes.listFailed',
  'connectPage.routes.routeFailed',
  'connectPage.routes.sectionFailed',
  'connectPage.routes.performanceFailed',
  'connectPage.workouts.failed',
  'connectPage.live.failed',
  'connectPage.fitness.failed',
  'connectPage.read.failed',
  'connectPage.read.timeout',
  'connectPage.activity.noSeries',
];

const NEVER = () => new Promise<never>(() => undefined);

async function settle() {
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const propsConnectPageLoadingSkeletons = (hash: string) => ({
  route: parse(hash),
  session: {} as Session,
  snapshot: { libraryChanges: 0, libraryExport: null, upload: null } as unknown as Snapshot,
});

const PAGES: [string, string, (hash: string) => ReactElement][] = [
  ['fitness', '#/fitness', (hash) => <FitnessPage {...propsConnectPageLoadingSkeletons(hash)} />],
  [
    'insights',
    '#/insights',
    (hash) => <InsightsPage {...propsConnectPageLoadingSkeletons(hash)} />,
  ],
  ['workouts', '#/workouts', (hash) => <WorkoutsPage route={parse(hash)} />],
  ['live', '#/live', () => <LivePage />],
  [
    'settings',
    '#/settings',
    (hash) => <SettingsPage {...propsConnectPageLoadingSkeletons(hash)} />,
  ],
];

const busy = (root: ReactTestRenderer) =>
  root.root.findAll((node: ReactTestInstance) => node.props['aria-busy'] === 'true');

/**
 * Scenario: the phone is one app version behind the browser and lists only the
 * feed reads. Pages that need other methods are opened.
 *
 * Expected behaviour: each panel says in place that the phone has to be
 * updated, sends nothing for the method it lacks, and never shows the
 * 'did not answer' wording or an empty count a failed read would give.
 */

describe('a phone that lists only the feed reads', () => {
  // The tabs of a panel read the address from the browser, which this node environment lacks.
  const host = globalThis as { window?: unknown };
  const hostWindow = host.window;
  beforeEach(() => {
    host.window = {
      location: { hash: '', assign: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  });
  afterEach(() => {
    host.window = hostWindow;
  });

  it.each([
    [
      'the activity page',
      (address: string) => <ActivityRoute {...props(address)} />,
      '#/activity/a1',
    ],
    ['a fitness panel', (address: string) => <FitnessPage {...props(address)} />, '#/fitness'],
    ['the routes list', (address: string) => <RoutesPage route={parse(address)} />, '#/routes'],
    ['a section', (address: string) => <RoutesPage route={parse(address)} />, '#/section/s1'],
    [
      'the strength page',
      (address: string) => <StrengthPage {...props(address)} />,
      '#/insights?type=strength',
    ],
    [
      'the workout builder',
      (address: string) => <WorkoutsPage route={parse(address)} />,
      '#/workouts',
    ],
    ['the live page', () => <LivePage />, '#/live'],
  ])('shows the update notice in %s and no failure wording', async (_name, page, address) => {
    const stand = phone();
    const root = await mount(stand.wrap(page(address)));
    expect(unsupported(root).length).toBeGreaterThan(0);
    for (const word of FAILURE_WORDING) expect(wording(root)).not.toContain(word);
    const sent = stand.calls.map((call) => call.method);
    expect(sent.filter((method) => !FEED_ONLY.includes(method))).toEqual([]);
    root.unmount();
  });
});

vaultDescribe('connectPageLoadingSkeletons', () => {
  /**
   * Scenario: a page's first read is still on its way.
   *
   * Expected behaviour: every page draws a busy skeleton in the place of its data, never a bare
   * line of waiting text, and drops the busy marker once the phone has answered. Strength instead
   * draws its own empty figures inside the box the answer will fill.
   */

  beforeEach(() => {
    (globalThis as { window?: unknown }).window = {
      innerWidth: 1280,
      location: { hash: '#/', assign: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { document?: unknown }).document = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { document?: unknown }).document;
  });

  describe('a page whose first read is on its way', () => {
    it.each(PAGES)('%s draws a busy skeleton and no waiting line', async (_name, hash, page) => {
      const stand = fakePhone(() => NEVER());
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(stand.wrap(page(hash)));
      });
      await settle();

      expect(busy(root).length).toBeGreaterThan(0);
      expect(root.root.findAll((node) => node.props.id === 'insights-waiting').length).toBe(0);
      root.unmount();
    });
  });

  describe('the strength page whose first read is on its way', () => {
    it('draws empty figures inside the reading box, with no skeleton and no waiting line', async () => {
      const stand = fakePhone(() => NEVER());
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          stand.wrap(<StrengthPage {...propsConnectPageLoadingSkeletons('#/strength')} />)
        );
      });
      await settle();

      expect(
        root.root.findAll((node) => node.props.className === 'reading').length
      ).toBeGreaterThan(0);
      expect(busy(root).length).toBe(0);
      expect(root.root.findAll((node) => node.props.id === 'insights-waiting').length).toBe(0);
      root.unmount();
    });
  });
});
