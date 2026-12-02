import { pairView } from '../../../web/connect/connection';
import type { State } from '../../../web/connect/link';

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

describe('the view of the pairing page', () => {
  it('shows the failure pane when the browser could not start, with or without a code', () => {
    expect(viewOf({ name: 'unpaired' }, null, true)).toBe('failed');
    expect(viewOf(inviting, CODE, true)).toBe('failed');
  });

  it('draws the code once one exists, and waits for it before that', () => {
    expect(viewOf(inviting, CODE)).toBe('scan');
    expect(viewOf(inviting, null)).toBe('loading');
  });

  vaultIt('keeps loading while unpaired, so a code from an earlier attempt is not drawn', () => {
    expect(viewOf({ name: 'unpaired', notice: 'refused' }, CODE)).toBe('loading');
  });

  vaultIt('names the checking step once the phone has scanned the code', () => {
    expect(viewOf(proving, CODE)).toBe('checking');
    expect(viewOf(proving, null)).toBe('checking');
  });

  vaultIt('names the confirm step while the phone waits for Allow', () => {
    expect(viewOf(confirming, CODE)).toBe('confirm');
  });
});
