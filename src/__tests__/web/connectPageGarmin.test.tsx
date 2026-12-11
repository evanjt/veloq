/**
 * Scenario: the athlete opens the Garmin pane in the browser, pastes the key
 * from Garmin's site and presses Connect; the phone asks its owner to allow it.
 *
 * Expected behaviour: the key is sent once in `garmin.connectKey` and then held
 * nowhere on the page; the pane shows the connected state the phone answers;
 * a refusal or a Garmin rejection says why at the field and shows nothing as
 * connected; Disconnect is `garmin.disconnect`.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LibraryPage } from '../../../web/connect/pages/Library';
import { GARMIN_KEY_PAGE } from '../../shared/net/garminKeyPage';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

const KEY = 'tkn-0123456789-abcdef';

const session = { importArchive: async () => undefined } as never;
const snapshot = { upload: null, libraryExport: null, writeNotice: null } as never;

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function phoneThat(onKey: (key: string) => { status: string; account: string | null }) {
  let standing = { status: 'off', account: null as string | null };
  return fakePhone((method, params) => {
    if (method === 'garmin.state') return standing;
    if (method === 'garmin.connectKey') {
      const answer = onKey((params as { key: string }).key);
      if (answer.status === 'connected') standing = answer;
      return answer;
    }
    if (method === 'garmin.disconnect') {
      standing = { status: 'off', account: null };
      return standing;
    }
    return {};
  });
}

async function open(phone: ReturnType<typeof fakePhone>) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <LibraryPage
          session={session}
          snapshot={snapshot}
          route={{ id: 'sources', query: [['selected', 'garmin']] } as never}
        />
      )
    );
  });
  await settle();
  return root;
}

async function paste(root: ReactTestRenderer, text: string) {
  await act(async () => {
    root.root.findByProps({ id: 'garmin-key' }).props.onChange(text);
  });
}

async function connect(root: ReactTestRenderer) {
  await act(async () => {
    root.root.findByProps({ id: 'garmin-connect' }).props.onClick();
  });
  await settle();
}

const shown = (root: ReactTestRenderer) => JSON.stringify(root.toJSON());

describe('the Garmin pane', () => {
  it('sends a pasted key once, clears the field and shows the connected account', async () => {
    const phone = phoneThat(() => ({ status: 'connected', account: 'Sam R' }));
    const root = await open(phone);
    await paste(root, ` ${KEY} `);
    await connect(root);
    expect(phone.callsOf('garmin.connectKey')).toEqual([
      { method: 'garmin.connectKey', params: { key: ` ${KEY} ` } },
    ]);
    expect(root.root.findAllByProps({ id: 'garmin-key' })).toHaveLength(0);
    await act(async () => {
      root.root.findByProps({ id: 'garmin-replace' }).props.onClick();
    });
    expect(root.root.findByProps({ id: 'garmin-key' }).props.value).toBe('');
    expect(shown(root)).toContain('connectPage.settings.garmin.connectedAs');
    expect(shown(root)).not.toContain(KEY);
    expect(
      phone.calls
        .filter((call) => call.method !== 'garmin.connectKey')
        .map((call) => JSON.stringify(call))
    ).not.toContain(expect.stringContaining(KEY));
    root.unmount();
  });

  it('keeps nothing shown as connected when the phone refuses, and says so at the field', async () => {
    const phone = phoneThat(() => ({ status: 'refused', account: null }));
    const root = await open(phone);
    await paste(root, KEY);
    await connect(root);
    expect(shown(root)).toContain('connectPage.settings.garmin.result.refused');
    expect(shown(root)).toContain('connectPage.settings.garmin.off');
    expect(shown(root)).not.toContain('connectedAs');
    expect(root.root.findAllByProps({ id: 'garmin-disconnect' })).toHaveLength(0);
    expect(shown(root)).not.toContain(KEY);
    root.unmount();
  });

  vaultIt("shows Garmin's rejection at the field", async () => {
    const phone = phoneThat(() => ({ status: 'rejected', account: null }));
    const root = await open(phone);
    await paste(root, KEY);
    await connect(root);
    expect(shown(root)).toContain('connectPage.settings.garmin.result.rejected');
    root.unmount();
  });

  vaultIt('sends nothing for a blank paste', async () => {
    const phone = phoneThat(() => ({ status: 'connected', account: null }));
    const root = await open(phone);
    await paste(root, '   ');
    expect(root.root.findByProps({ id: 'garmin-connect' }).props.disabled).toBe(true);
    await connect(root);
    expect(phone.callsOf('garmin.connectKey')).toEqual([]);
    root.unmount();
  });

  it('disconnects through garmin.disconnect and reads the state again', async () => {
    const phone = phoneThat(() => ({ status: 'connected', account: 'Sam R' }));
    const root = await open(phone);
    await paste(root, KEY);
    await connect(root);
    await act(async () => {
      root.root.findByProps({ id: 'garmin-disconnect' }).props.onClick();
    });
    await settle();
    expect(phone.callsOf('garmin.disconnect')).toHaveLength(0);
    await act(async () => {
      root.root
        .findAll(
          (n) =>
            n.type === 'button' &&
            n.findAll((c) => c.children.includes('connectPage.settings.garmin.disconnectConfirm'))
              .length > 0
        )[0]!
        .props.onClick({});
    });
    await settle();
    expect(phone.callsOf('garmin.disconnect')).toHaveLength(1);
    expect(shown(root)).toContain('connectPage.settings.garmin.off');
    root.unmount();
  });

  vaultIt("shows the pull's phase and counts from the phone's state answer", async () => {
    const phone = fakePhone((method) => {
      if (method === 'garmin.state') {
        return {
          status: 'connected',
          account: 'Sam R',
          pull: {
            phase: 'running',
            stored: 12,
            reachedMonth: '2025-03',
            backfillDone: false,
            givenUp: 2,
          },
        };
      }
      return {};
    });
    const root = await open(phone);
    expect(shown(root)).toContain('garmin.pullRunning');
    expect(shown(root)).toContain('garmin.pullStored');
    expect(shown(root)).toContain('garmin.pullGivenUp');
    root.unmount();
  });

  vaultIt('shows no pull line when the phone answers the state without one', async () => {
    const root = await open(phoneThat(() => ({ status: 'off', account: null })));
    expect(shown(root)).not.toContain('garmin.pull');
    root.unmount();
  });

  vaultIt('leads with the connected state and keeps the key field behind Replace key', async () => {
    const root = await open(
      fakePhone((method) =>
        method === 'garmin.state' ? { status: 'connected', account: 'Sam R' } : {}
      )
    );
    const pane = root.root.findByProps({ id: 'garmin-pane' });
    expect(pane.children[0]).toMatchObject({ props: { id: 'garmin-state' } });
    expect(root.root.findAllByProps({ id: 'garmin-disconnect' }).length).toBeGreaterThan(0);
    expect(root.root.findAllByProps({ id: 'garmin-key' })).toHaveLength(0);
    expect(root.root.findAllByProps({ id: 'garmin-connect' })).toHaveLength(0);
    await act(async () => {
      root.root.findByProps({ id: 'garmin-replace' }).props.onClick();
    });
    expect(root.root.findAllByProps({ id: 'garmin-key' }).length).toBeGreaterThan(0);
    expect(root.root.findAllByProps({ id: 'garmin-connect' }).length).toBeGreaterThan(0);
    root.unmount();
  });

  vaultIt('shows the key field at once when no key is held', async () => {
    const root = await open(
      fakePhone((method) =>
        method === 'garmin.state' ? { status: 'keyNeeded', account: null } : {}
      )
    );
    expect(root.root.findAllByProps({ id: 'garmin-key' }).length).toBeGreaterThan(0);
    expect(root.root.findAllByProps({ id: 'garmin-replace' })).toHaveLength(0);
    root.unmount();
  });

  it("opens Garmin's key page from a link", async () => {
    const root = await open(phoneThat(() => ({ status: 'off', account: null })));
    const link = root.root.findAll(
      (node) => node.type === 'a' && node.props.href === GARMIN_KEY_PAGE
    );
    expect(link.length).toBeGreaterThan(0);
    root.unmount();
  });
});
