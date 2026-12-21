import { createClient, type Channel } from '../../../web/connect/client';
import { isCancelled } from '../../../web/connect/link';

function channelOf() {
  const sent: { id?: number; method: string; params: { id?: number } }[] = [];
  const channel: Channel = {
    readyState: 'open',
    binaryType: 'blob',
    send: (text) => sent.push(JSON.parse(text)),
    onmessage: null,
  };
  return { channel, sent };
}

/**
 * Scenario: a view asked the phone for a read and went away before the phone
 * answered.
 *
 * Expected behaviour: aborting the ask's signal rejects its promise as
 * cancelled, tells the phone to cancel that request id, and ignores a reply
 * that comes later; an ask whose signal is already aborted sends nothing.
 */

describe('withdrawing an ask', () => {
  it('rejects as cancelled and sends a cancel for the ask id', async () => {
    const { channel, sent } = channelOf();
    const client = createClient(channel);
    const controller = new AbortController();
    const asked = client.ask('feed.summary', {} as never, undefined, controller.signal);
    const outcome = asked.catch((error) => error);
    controller.abort();
    expect(isCancelled(await outcome)).toBe(true);
    expect(sent[1]).toEqual({ method: 'cancel', params: { id: sent[0].id } });
  });
});
