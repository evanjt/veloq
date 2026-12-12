import {
  pairView,
  chipOf,
  waitingKey,
  endpointText,
  factsOf,
  routeInUse,
  trafficRates,
  trafficWindow,
  type StatRow,
  type Traffic,
} from '../../../web/connect/connection';
import { act, type ReactTestRenderer } from 'react-test-renderer';
import { ComparePage } from '../../../web/connect/pages/ComparePage';
import { parse } from '../../../web/connect/router';
import { QueryClient, ReadError } from '../../../web/connect/query';
import { PhoneUpdateBanner, ReadNotice } from '../../../web/connect/shell/StatePanes';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { createInstance } from 'i18next';
import enGB from '../../i18n/locales/en-GB.json';
import { elapsed, rate } from '../../../web/connect/format';
import { step, type State } from '../../../web/connect/link';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, options?: { subject?: string }) =>
            options?.subject ? `${key}|${options.subject}` : key,
          i18n: { language: 'en-GB' },
        }),
      }),
    ],
    1
  )
);

jest.mock('../../../web/connect/map/CompareMap', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/map/CompareMap',
    [
      () => jest.requireActual('../../../web/connect/map/CompareMap'),
      () => ({ CompareMap: () => null }),
    ],
    1
  )
);

const PHONE = 'sha-256 BB:BB';

const CODE = 'veloq-link:room-0123456789abcdefghij';

const invitation = {
  room: 'room-0123456789abcdefghij',
  secret: new Uint8Array(32).fill(7),
  exp: 2000,
};

const inviting: State = { name: 'inviting', invitation, attempt: 0 };

const proving: State = { name: 'proving', invitation, phone: PHONE };

const confirming: State = { name: 'confirming', invitation, phone: PHONE };

function viewOf(state: State, code: string | null = null, failed = false) {
  return pairView({ state, code, failed });
}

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

const strings = (() => {
  const instance = createInstance();
  void instance.init({
    lng: 'en-GB',
    resources: { 'en-GB': { translation: enGB } },
    initAsync: false,
  });
  return instance;
})();

function shown(state: State, failed = false) {
  const chip = chipOf(state, failed);
  return { tone: chip.tone, label: strings.t(chip.label) };
}

function reportOf(
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
  transport: Record<string, unknown> = {}
): StatRow[] {
  return [
    {
      id: 'T',
      type: 'transport',
      selectedCandidatePairId: 'P',
      bytesSent: 100,
      bytesReceived: 200,
      timestamp: 5000,
      ...transport,
    },
    {
      id: 'P',
      type: 'candidate-pair',
      localCandidateId: 'L',
      remoteCandidateId: 'R',
      currentRoundTripTime: 0.0421,
      state: 'succeeded',
      nominated: true,
    },
    { id: 'L', type: 'local-candidate', ...local },
    { id: 'R', type: 'remote-candidate', ...remote },
  ];
}

const HOST_LOCAL = { candidateType: 'host', address: '192.0.2.20', port: 52000 };

const HOST_REMOTE = { candidateType: 'host', address: '192.0.2.31', port: 41000 };

afterAll(settleVariants);

describe('connection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('../../../web/connect/map/CompareMap', 1);
  });

  describe('connectPairView', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('../../../web/connect/map/CompareMap', 0);
    });

    describe('the view of the pairing page', () => {
      it('shows the failure pane when the browser could not start, with or without a code', () => {
        expect(viewOf({ name: 'unpaired' }, null, true)).toBe('failed');
        expect(viewOf(inviting, CODE, true)).toBe('failed');
      });

      it('draws the code once one exists, and waits for it before that', () => {
        expect(viewOf(inviting, CODE)).toBe('scan');
        expect(viewOf(inviting, null)).toBe('loading');
      });

      vaultIt(
        'keeps loading while unpaired, so a code from an earlier attempt is not drawn',
        () => {
          expect(viewOf({ name: 'unpaired', notice: 'refused' }, CODE)).toBe('loading');
        }
      );

      vaultIt('names the checking step once the phone has scanned the code', () => {
        expect(viewOf(proving, CODE)).toBe('checking');
        expect(viewOf(proving, null)).toBe('checking');
      });

      vaultIt('names the confirm step while the phone waits for Allow', () => {
        expect(viewOf(confirming, CODE)).toBe('confirm');
      });
    });
  });

  describe('connectPhoneNeedsUpdate', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('../../../web/connect/map/CompareMap', 1);
    });

    /**
     * Scenario: the phone lacks a method the page reads, or a read of a panel fails.
     *
     * Expected behaviour: the first unsupported read is recorded once by the query
     * layer, the chip turns to its warning tone, a panel names its subject and
     * carries a retry that asks the phone again, and panel failures are status
     * regions so that several failed panels announce no alert.
     */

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
            <ReadNotice
              error={new ReadError('unsupported', 'x')}
              subject="Fitness"
              onRetry={() => 0}
            />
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
  });
});

vaultDescribe('connectPageConnection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('../../../web/connect/map/CompareMap', 0);
  });

  /**
   * Scenario: the connect page shows its connection as a chip at the top right,
   * and a popover with the path, the round trip and the traffic, read from the
   * browser's own stats.
   *
   * Expected behaviour: the chip's word follows the link's state. The path is
   * read from the selected candidate pair, and a path through a reflexive
   * address is across networks. Traffic is kept for a window and turned into
   * rates, and a counter that runs backwards gives no rate.
   */

  /** The chip as the page shows it in en-GB: its colour and its word. */

  /** A report with one selected pair, its two candidates and the transport. */

  describe('the chip', () => {
    it('shows the word and colour for each link state', () => {
      const states: [State, string, string][] = [
        [{ name: 'unpaired' }, 'Not linked', 'idle'],
        [{ name: 'waiting', phone: PHONE, attempt: 0 }, 'Waiting for your phone', 'waiting'],
        [{ name: 'connecting', phone: PHONE, attempt: 0 }, 'Connecting', 'waiting'],
        [
          { name: 'connected', phone: PHONE, attempt: 0, methods: null, version: null },
          'Connected to your phone',
          'live',
        ],
        [{ name: 'update', phone: PHONE }, 'Update Veloq on your phone', 'warning'],
      ];
      for (const [state, label, tone] of states) {
        expect(shown(state)).toEqual({ tone, label });
      }
    });

    it('follows the link as the steps move it', () => {
      let state: State = { name: 'unpaired' };
      state = step(state, { type: 'start', phone: PHONE }).state;
      expect(shown(state).label).toBe('Waiting for your phone');
      state = step(state, { type: 'peer' }).state;
      expect(shown(state).label).toBe('Connecting');
      state = step(state, { type: 'open' }).state;
      expect(shown(state)).toEqual({ tone: 'live', label: 'Connected to your phone' });
      state = step(state, { type: 'drop' }).state;
      expect(shown(state).label).toBe('Waiting for your phone');
    });

    it('says the browser cannot link whatever the state', () => {
      expect(shown({ name: 'unpaired' }, true)).toEqual({
        tone: 'warning',
        label: 'Not supported',
      });
    });
  });

  describe('the path the browser reports', () => {
    it('is direct when both candidates are on the local network', () => {
      const facts = factsOf(reportOf(HOST_LOCAL, HOST_REMOTE));
      expect(facts).toEqual({
        path: 'direct',
        local: { address: '192.0.2.20', port: 52000, kind: 'host' },
        remote: { address: '192.0.2.31', port: 41000, kind: 'host' },
        rttMs: 42,
        sent: 100,
        received: 200,
        at: 5000,
      });
    });

    it('is across networks through STUN when either side is reflexive', () => {
      const facts = factsOf(
        reportOf(HOST_LOCAL, { candidateType: 'srflx', address: '203.0.113.9', port: 41000 })
      );
      expect(facts.path).toBe('stun');
      expect(facts.remote).toEqual({ address: '203.0.113.9', port: 41000, kind: 'srflx' });
    });

    it('reads an older browser that names the address ip', () => {
      const facts = factsOf(
        reportOf({ candidateType: 'host', ip: '192.0.2.4', port: 5000 }, HOST_REMOTE)
      );
      expect(facts.local?.address).toBe('192.0.2.4');
    });

    it('falls back to the nominated pair when the transport names none', () => {
      const rows = reportOf(HOST_LOCAL, HOST_REMOTE).map((row) =>
        row.type === 'transport' ? { ...row, selectedCandidatePairId: undefined } : row
      );
      expect(factsOf(rows).rttMs).toBe(42);
    });

    it('is unknown with no pair in the report, and nothing is shown for it', () => {
      expect(factsOf([])).toEqual({
        path: 'unknown',
        local: null,
        remote: null,
        rttMs: null,
        sent: null,
        received: null,
        at: null,
      });
    });
  });

  describe('the route the connection is in use by', () => {
    const connected = (setUp?: 'direct'): State => ({
      name: 'connected',
      phone: 'phone-a',
      attempt: 0,
      methods: null,
      version: null,
      ...(setUp ? { setUp } : {}),
    });

    it('is the phone at the address the direct connection reached', () => {
      expect(routeInUse(connected('direct'), factsOf(reportOf(HOST_LOCAL, HOST_REMOTE)))).toEqual({
        route: 'direct',
        address: '192.0.2.31:41000',
      });
    });

    it('is the relay when the relay set the connection up', () => {
      expect(routeInUse(connected(), factsOf(reportOf(HOST_LOCAL, HOST_REMOTE)))).toEqual({
        route: 'relay',
      });
    });

    it('is checking while a direct connection has no report yet', () => {
      expect(routeInUse(connected('direct'), null)).toEqual({ route: 'checking' });
    });

    it('is none when the link is not connected', () => {
      const waiting: State = { name: 'waiting', phone: 'phone-a', attempt: 0 };
      expect(routeInUse(waiting, null)).toEqual({ route: 'none' });
    });
  });

  describe('endpoints', () => {
    it('writes an address with its port, and brackets an IPv6 one', () => {
      expect(endpointText({ address: '192.0.2.20', port: 52000, kind: 'host' })).toBe(
        '192.0.2.20:52000'
      );
      expect(endpointText({ address: '2001:db8::1', port: 443, kind: 'host' })).toBe(
        '[2001:db8::1]:443'
      );
      expect(endpointText(null)).toBeNull();
      expect(endpointText({ address: null, port: 80, kind: 'host' })).toBeNull();
    });
  });

  describe('the traffic plot', () => {
    const sample = (at: number, sent: number, received: number): Traffic => ({
      at,
      sent,
      received,
    });

    it('keeps the samples in the window ending at the newest', () => {
      let series: Traffic[] = [];
      for (let at = 0; at <= 10_000; at += 1000) {
        series = trafficWindow(series, sample(at, at, at), 3000);
      }
      expect(series.map((row) => row.at)).toEqual([7000, 8000, 9000, 10000]);
    });

    it('ignores a sample that is not newer than the last', () => {
      const series = trafficWindow([sample(1000, 0, 0)], sample(1000, 50, 50));
      expect(series).toEqual([sample(1000, 0, 0)]);
    });

    it('turns counters into bytes per second between samples', () => {
      expect(trafficRates([sample(0, 0, 0), sample(2000, 4000, 1000)])).toEqual([
        { at: 2000, sent: 2000, received: 500 },
      ]);
    });

    it('gives no rate over a counter that ran backwards or a zero interval', () => {
      expect(trafficRates([sample(0, 900, 900), sample(1000, 100, 100)])).toEqual([]);
      expect(trafficRates([sample(1000, 0, 0), sample(1000, 40, 40)])).toEqual([]);
    });
  });

  describe('the figures the popover writes', () => {
    it('counts a live clock as minutes and seconds, and hours past an hour', () => {
      expect(elapsed(65_000)).toBe('1:05');
      expect(elapsed(3_725_000)).toBe('1:02:05');
      expect(elapsed(-400)).toBe('0:00');
    });

    it('writes a rate in bytes, then kilobytes', () => {
      expect(rate(0)).toBe('0 B/s');
      expect(rate(999)).toBe('999 B/s');
      expect(rate(1500)).toBe('1.5 kB/s');
    });
  });

  describe('the waiting pane says what to do for the state the page is in', () => {
    const waiting: State = { name: 'waiting', phone: PHONE, attempt: 0 };
    const said = (state: State) => strings.t(waitingKey(state));

    it('asks for an open, unlocked phone and claims no network the page cannot reach', () => {
      expect(said(waiting)).toContain('keep it unlocked');
      expect(said(waiting)).not.toMatch(/any network|as this computer/);
    });

    it('says the app has to be open, not in the background, once the wait runs long', () => {
      expect(said({ ...waiting, long: true })).toContain('not just in the background');
    });

    it('names what the phone did when it said why it left', () => {
      expect(said({ ...waiting, reason: 'background' })).toContain('went to the background');
      expect(said({ ...waiting, reason: 'disconnected' })).toContain('Disconnected on the phone');
      expect(said({ ...waiting, reason: 'switchedOff' })).toContain('switched off');
      expect(said({ ...waiting, reason: 'background', long: true })).toContain(
        'went to the background'
      );
    });

    it('says no path formed above everything else', () => {
      const state: State = { ...waiting, reason: 'background', long: true, unreachable: true };
      expect(said(state)).toContain('Put both on the same Wi-Fi');
    });
  });
});
