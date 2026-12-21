import { pairView, chipOf } from '../../../web/connect/connection';
import { act, type ReactTestRenderer } from 'react-test-renderer';
import { ComparePage } from '../../../web/connect/pages/ComparePage';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { type State } from '../../../web/connect/link';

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

const CODE = 'veloq-link:room-0123456789abcdefghij';

const invitation = {
  room: 'room-0123456789abcdefghij',
  secret: new Uint8Array(32).fill(7),
  exp: 2000,
};

const inviting: State = { name: 'inviting', invitation, attempt: 0 };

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
