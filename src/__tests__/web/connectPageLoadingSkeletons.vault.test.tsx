/**
 * Scenario: a page's first read is still on its way.
 *
 * Expected behaviour: every page draws a busy skeleton in the place of its data, never a bare
 * line of waiting text, and drops the busy marker once the phone has answered.
 */

import type { ReactElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { FitnessPage, InsightsPage } from '../../../web/connect/pages/Dashboard';
import { LivePage } from '../../../web/connect/pages/LivePage';
import { SettingsPage } from '../../../web/connect/pages/Settings';
import { StrengthPage } from '../../../web/connect/pages/Strength';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

const NEVER = () => new Promise<never>(() => undefined);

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

async function settle() {
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const props = (hash: string) => ({
  route: parse(hash),
  session: {} as Session,
  snapshot: { libraryChanges: 0, libraryExport: null, upload: null } as unknown as Snapshot,
});

const PAGES: [string, string, (hash: string) => ReactElement][] = [
  ['fitness', '#/fitness', (hash) => <FitnessPage {...props(hash)} />],
  ['insights', '#/insights', (hash) => <InsightsPage {...props(hash)} />],
  ['strength', '#/strength', (hash) => <StrengthPage {...props(hash)} />],
  ['workouts', '#/workouts', (hash) => <WorkoutsPage route={parse(hash)} />],
  ['live', '#/live', () => <LivePage />],
  ['settings', '#/settings', (hash) => <SettingsPage {...props(hash)} />],
];

const busy = (root: ReactTestRenderer) =>
  root.root.findAll((node: ReactTestInstance) => node.props['aria-busy'] === 'true');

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
