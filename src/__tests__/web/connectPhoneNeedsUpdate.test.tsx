/**
 * Scenario: the phone lacks a method the page reads, or a read of a panel fails.
 *
 * Expected behaviour: the first unsupported read is recorded once by the query
 * layer, the chip turns to its warning tone, a panel names its subject and
 * carries a retry that asks the phone again, and panel failures are status
 * regions so that several failed panels announce no alert.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { chipOf } from '../../../web/connect/connection';
import { ComparePage } from '../../../web/connect/pages/ComparePage';
import { parse } from '../../../web/connect/router';
import { QueryClient, ReadError } from '../../../web/connect/query';
import { PhoneUpdateBanner, ReadNotice } from '../../../web/connect/shell/StatePanes';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { subject?: string }) =>
      options?.subject ? `${key}|${options.subject}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

jest.mock('../../../web/connect/map/CompareMap', () => ({ CompareMap: () => null }));

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return root;
}

const withRole = (root: ReactTestRenderer, role: string) =>
  root.root.findAll((node) => typeof node.type === 'string' && node.props.role === role);
const errors = (root: ReactTestRenderer) =>
  root.root.findAll(
    (node) => typeof node.type === 'string' && node.props['data-read-error'] !== undefined
  );
const buttons = (root: ReactTestRenderer) => root.root.findAllByType('button');

describe('the connection chip', () => {
  const connected = { name: 'connected', methods: [] } as never;

  it('is live while the phone lists every method the page reads', () => {
    expect(chipOf(connected, false, false).tone).toBe('live');
  });

  it('warns while a read has found the phone lacking a method', () => {
    const chip = chipOf(connected, false, true);
    expect(chip.tone).toBe('warning');
    expect(chip.label).toBe('connectPage.status.phoneNeedsUpdate');
  });

  it('does not say the phone needs an update when the link is not connected', () => {
    expect(chipOf({ name: 'waiting' } as never, false, true).tone).toBe('waiting');
  });
});

describe('the query layer', () => {
  vaultIt('names each method the phone lacks once, however often it is asked', async () => {
    const lacking: string[] = [];
    const client = new QueryClient({
      methods: () => ['link.hello'],
      ask: async () => null,
    });
    client.onUnsupported((method) => lacking.push(method));
    await client.ask('feed.page', {}).catch(() => undefined);
    await client.ask('feed.page', {}).catch(() => undefined);
    await client.ask('insights.data', {}).catch(() => undefined);
    expect(lacking).toEqual(['feed.page', 'insights.data']);
  });
});

describe('a panel that could not read', () => {
  vaultIt(
    'names its subject, keeps the reason as detail and is a status, not an alert',
    async () => {
      const retry = jest.fn();
      const root = await mount(
        <ReadNotice error={new ReadError('timeout', 'x')} subject="Fitness" onRetry={retry} />
      );
      const text = JSON.stringify(root.toJSON());
      expect(text).toContain('connectPage.read.failedSubject|Fitness');
      expect(text).toContain('connectPage.read.timeout');
      expect(withRole(root, 'alert')).toHaveLength(0);
      act(() => buttons(root)[0]!.props.onClick());
      expect(retry).toHaveBeenCalledTimes(1);
    }
  );

  vaultIt(
    'is one short line when the phone lacks the method, with no paragraph or retry',
    async () => {
      const root = await mount(
        <ReadNotice error={new ReadError('unsupported', 'x')} subject="Fitness" onRetry={() => 0} />
      );
      const text = JSON.stringify(root.toJSON());
      expect(text).toContain('connectPage.read.unsupported');
      expect(text).not.toContain('connectPage.update.body');
      expect(text).not.toContain('connectPage.update.heading');
      expect(buttons(root)).toHaveLength(0);
    }
  );
});

describe('the page banner for a phone that needs an update', () => {
  vaultIt('is the one alert on the page and goes away when dismissed', async () => {
    const root = await mount(<PhoneUpdateBanner />);
    expect(withRole(root, 'alert')).toHaveLength(1);
    await act(async () => {
      buttons(root)[0]!.props.onClick();
    });
    expect(withRole(root, 'alert')).toHaveLength(0);
  });
});

describe('the compare page against a phone that answers nothing', () => {
  const host = globalThis as { window?: unknown };
  beforeEach(() => {
    host.window = {
      location: { hash: '#/compare?ids=a1,a2', assign: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  });
  afterEach(() => {
    delete host.window;
  });

  it('asks again from the retry in its failed read and raises no alert', async () => {
    const phone = fakePhone(() => {
      throw new Error('refused');
    });
    const root = await mount(
      phone.wrap(
        <ComparePage
          session={{} as never}
          snapshot={{ libraryChanges: 0, state: { name: 'connected', methods: [] } } as never}
          route={parse('#/compare?ids=a1,a2')}
        />
      )
    );
    const failed = errors(root);
    expect(failed.length).toBeGreaterThan(0);
    expect(withRole(root, 'alert')).toHaveLength(0);
    const before = phone.callsOf('activity.record').length;
    const retry = failed[0]!.findAllByType('button')[0];
    expect(retry).toBeDefined();
    await act(async () => {
      retry!.props.onClick();
    });
    expect(phone.callsOf('activity.record').length).toBeGreaterThan(before);
  });
});
