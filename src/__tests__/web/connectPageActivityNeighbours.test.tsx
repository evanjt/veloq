/**
 * Scenario: the activity page is open for a ride that has a newer and an older activity in the
 * feed, then for the newest and the oldest, and before the engine has answered.
 *
 * Expected behaviour: the header carries an Older and a Newer link to those activities; at an end
 * of the feed the link there is drawn without an address; before the answer neither is drawn. `j`
 * opens the older activity and `k` the newer one only while the page is mounted and nothing has
 * focus, arrows are left to scroll the page, and the keys sheet lists both.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ActivityPage } from '../../../web/connect/pages/ActivityPage';
import { driveNeighbourKey } from '../../../web/connect/listHandle';
import { keyAction } from '../../../web/connect/router';
import { listShortcuts } from '../../../web/connect/shortcuts';
import type { FfiActivityRecord } from '../../../web/connect/schema';
import { createWithKit as create } from '../__shared__/connectKit';
import { installHashWindow } from '../__shared__/connectHashWindow';

/** The address the page steps through; `go` writes it to the global `location`. */
let hash = '';
beforeEach(() => {
  hash = '#/activity/ride-3';
  (globalThis as { location?: unknown }).location = {
    get hash() {
      return hash;
    },
    set hash(next: string) {
      hash = next;
    },
  };
});
afterEach(() => {
  delete (globalThis as { location?: unknown }).location;
});

jest.mock('../../../web/connect/map/ActivityMap', () => ({ ActivityMap: () => null }));

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
  movingTime: 3_600,
  distance: 24_900,
  elevationGain: 420,
} as unknown as FfiActivityRecord;

type Neighbours = { newer: string | null; older: string | null };

const mounted: ReactTestRenderer[] = [];
// Registered before the stand-in window, so the pages unmount while it still stands.
afterEach(async () => {
  for (const root of mounted.splice(0)) await act(async () => root.unmount());
});
installHashWindow();

async function mount(neighbours: Neighbours | undefined) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <ActivityPage
        id="ride-3"
        record={RECORD}
        detail={undefined}
        data={null}
        neighbours={neighbours}
      />
    );
  });
  mounted.push(root);
  return root;
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const steps = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'nav' && node.props['data-kit'] === 'detail-steps');

const link = (root: ReactTestRenderer, name: RegExp) =>
  root.root.findAll((node) => node.type === 'a' && name.test(textOf(node)))[0]?.props;

/** What the shell does with a key pressed while the page has no focus. */
function press(key: string, target: { tagName?: string } = { tagName: 'BODY' }) {
  const action = keyAction({ key, target });
  return action ? driveNeighbourKey(key, action, target) : false;
}

describe('the activity page steps through the feed', () => {
  it('links to the older and newer activities', async () => {
    const root = await mount({ newer: 'ride-4', older: 'ride-2' });
    expect(link(root, /activity\.older/)?.href).toBe('#/activity/ride-2');
    expect(link(root, /activity\.newer/)?.href).toBe('#/activity/ride-4');
  });

  vaultIt('draws the link at an end of the feed without an address', async () => {
    const root = await mount({ newer: null, older: 'ride-2' });
    expect(link(root, /activity\.newer/)?.href).toBeUndefined();
    expect(link(root, /activity\.newer/)?.['aria-disabled']).toBe(true);
    expect(link(root, /activity\.older/)?.href).toBe('#/activity/ride-2');
  });

  vaultIt('draws neither before the engine has answered', async () => {
    const root = await mount(undefined);
    expect(steps(root)).toHaveLength(0);
  });

  it('opens the older activity on j and the newer one on k', async () => {
    await mount({ newer: 'ride-4', older: 'ride-2' });
    expect(press('j')).toBe(true);
    expect(hash).toBe('#/activity/ride-2');
    hash = '#/activity/ride-3';
    expect(press('k')).toBe(true);
    expect(hash).toBe('#/activity/ride-4');
  });

  vaultIt(
    'does nothing at an end, for an arrow, with a control focused or once the page is gone',
    async () => {
      const root = await mount({ newer: null, older: 'ride-2' });
      expect(press('k')).toBe(false);
      expect(press('ArrowDown')).toBe(false);
      expect(press('j', { tagName: 'BUTTON' })).toBe(false);
      expect(hash).toBe('#/activity/ride-3');
      await act(async () => root.unmount());
      expect(press('j')).toBe(false);
      expect(hash).toBe('#/activity/ride-3');
    }
  );

  vaultIt('lists both keys on the keys sheet while the page is mounted', async () => {
    const root = await mount({ newer: 'ride-4', older: 'ride-2' });
    const keys = listShortcuts().map((shortcut) => `${shortcut.keys.join(' ')}|${shortcut.label}`);
    expect(keys).toEqual(
      expect.arrayContaining(['j|connectPage.keys.older', 'k|connectPage.keys.newer'])
    );
    await act(async () => root.unmount());
    expect(listShortcuts()).toHaveLength(0);
  });
});
