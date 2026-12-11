/**
 * Scenario: the athlete opens the linked devices pane of a browser linked to a phone.
 *
 * Expected behaviour: each linked device is a row with its kind, rights and last seen, this
 * browser first; a read-only link says so; this browser's connections list newest first with
 * network and end reason; a phone that does not list the connection history still shows the
 * rest.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { SettingsPage } from '../../../web/connect/pages/Settings';
import { connectionRows, deviceRows } from '../../../web/connect/linkedDevices';
import { installWindowStandIn, removeWindowStandIn } from '../__shared__/connectWindowStandIn';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';
import { ConfirmDialog } from '../../../web/connect/ui';

// The dialog's own modal needs a browser window; the test reads the props the pane gives it.
jest.mock('../../../web/connect/ui/Dialog', () => ({
  ...jest.requireActual('../../../web/connect/ui/Dialog'),
  ConfirmDialog: () => null,
}));

beforeEach(installWindowStandIn);
afterEach(removeWindowStandIn);

const device = (id: string, name: string, scope: string[], lastSeenAt: number | null) => ({
  id,
  name,
  createdAt: 1_700_000_000,
  lastSeenAt,
  expiresAt: null,
  connectedSince: null,
  kind: 'browser',
  scope,
});

const connection = (startedAt: number, endReason: string | null, thisNetwork: boolean) => ({
  deviceId: 'b',
  startedAt,
  endedAt: endReason ? startedAt + 60 : null,
  endReason,
  remoteAddress: '192.0.2.7',
  thisNetwork,
  country: thisNetwork ? null : 'CH',
  client: null,
});

const DEVICES = {
  devices: [
    device('a', 'Studio desktop', ['read', 'edit', 'import', 'delete'], 1_700_000_500),
    device('b', 'Garden laptop', ['read'], 1_700_000_900),
  ],
  thisBrowser: 'b',
};

const CONNECTIONS = {
  connections: [
    connection(1_700_000_100, 'closed', true),
    connection(1_700_000_800, null, false),
    { ...connection(1_700_000_300, 'window_closed', true), deviceId: 'a' },
  ],
};

describe('the linked devices table', () => {
  vaultIt('puts this browser first and keeps the order of the rest', () => {
    const rows = deviceRows(DEVICES);
    expect(rows.map((row) => [row.id, row.thisBrowser])).toEqual([
      ['b', true],
      ['a', false],
    ]);
  });

  it('marks a link holding only the read word as read-only', () => {
    const rows = deviceRows(DEVICES);
    expect(rows[0]).toMatchObject({ readOnly: true, rights: ['read'] });
    expect(rows[1]).toMatchObject({
      readOnly: false,
      rights: ['read', 'edit', 'import', 'delete'],
    });
  });

  vaultIt('lists only this browser connections, newest first', () => {
    expect(connectionRows(CONNECTIONS, 'b').map((row) => row.startedAt)).toEqual([
      1_700_000_800, 1_700_000_100,
    ]);
    expect(connectionRows(CONNECTIONS, 'b')[1]).toMatchObject({
      network: 'thisNetwork',
      endReason: 'closed',
    });
    expect(connectionRows(CONNECTIONS, 'b')[0]).toMatchObject({
      network: 'internet',
      country: 'CH',
    });
  });
});

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function open(handler: (method: string) => unknown, unlink = jest.fn()) {
  const phone = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <SettingsPage
          session={{ unlink } as never}
          snapshot={{} as never}
          route={{ id: 'linked-devices', query: [] } as never}
        />
      )
    );
  });
  await settle();
  return { root, unlink, phone };
}

const answerWith = (connections: unknown) => (method: string) => {
  if (method === 'status.linkedDevices') return DEVICES;
  if (method === 'status.connections') {
    if (connections === 'refused') throw new Error('unknown-method');
    return connections;
  }
  return {};
};

describe('the linked devices pane', () => {
  vaultIt(
    'draws a row per device, this browser first, with kind, rights and last seen',
    async () => {
      const { root } = await open(answerWith(CONNECTIONS));
      const rows = root.root.findAll(
        (node) => /^device-row-/.test(String(node.props.id)) && typeof node.type === 'string'
      );
      expect(rows.map((row) => row.props.id)).toEqual(['device-row-b', 'device-row-a']);
      expect(root.root.findAllByProps({ id: 'device-row-b' })[0].props['data-this-browser']).toBe(
        true
      );
      root.unmount();
    }
  );

  vaultIt('says a read-only link is read-only', async () => {
    const { root } = await open(answerWith(CONNECTIONS));
    expect(root.root.findAllByProps({ id: 'device-read-only' }).length).toBeGreaterThan(0);
    root.unmount();
  });

  vaultIt('lists this browser connections newest first', async () => {
    const { root } = await open(answerWith(CONNECTIONS));
    const rows = root.root.findAll(
      (node) => /^connection-row-/.test(String(node.props.id)) && typeof node.type === 'string'
    );
    expect(rows.map((row) => row.props.id)).toEqual([
      'connection-row-1700000800',
      'connection-row-1700000100',
    ]);
    root.unmount();
  });

  vaultIt('draws the panel without the history when the phone does not list it', async () => {
    const { root } = await open(answerWith('refused'));
    expect(root.root.findAllByProps({ id: 'device-panel' }).length).toBeGreaterThan(0);
    expect(root.root.findAllByProps({ id: 'connection-history' }).length).toBe(0);
    root.unmount();
  });

  it('unlinks this browser only after the confirm', async () => {
    const { root, unlink } = await open(answerWith(CONNECTIONS));
    await act(async () => {
      root.root.findByProps({ id: 'device-unlink' }).props.onClick();
    });
    expect(unlink).not.toHaveBeenCalled();
    const dialog = root.root.findByType(ConfirmDialog);
    expect(dialog.props.open).toBe(true);
    await act(async () => {
      dialog.props.onConfirm();
    });
    expect(unlink).toHaveBeenCalledTimes(1);
    root.unmount();
  });
});
