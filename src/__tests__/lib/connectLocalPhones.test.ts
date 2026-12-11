/**
 * Scenario: the Connect page is served by the `veloq` command on a loopback host, which answers the
 * phones it found at /local/phones, or by the deployed copy on its own host, which has no such path.
 *
 * Expected behaviour: the list is read only where the command serves the page; a 404, a failed
 * fetch, a body that is not a list and entries without an address read as no phones, so the pane
 * renders as before. The deployed copy asks nothing, so the browser logs no 404 for it.
 */

import { readLocalPhones } from '../../../web/connect/localPhones';

const answer = (status: number, body: unknown): typeof fetch =>
  (async () =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }) as Response) as typeof fetch;

const recording = (asked: string[]): typeof fetch =>
  (async (url: string) => {
    asked.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => [
        { address: '192.0.2.10:29170', protocol: 4, fingerprint: '0123456789abcdef' },
      ],
    } as Response;
  }) as unknown as typeof fetch;

describe('readLocalPhones', () => {
  it.each(['localhost', '127.0.0.1', '[::1]'])(
    'lists the phones the command found, asking the origin served on %s',
    async (hostname) => {
      const asked: string[] = [];
      expect(await readLocalPhones(recording(asked), hostname)).toEqual([
        { address: '192.0.2.10:29170', protocol: 4, fingerprint: '0123456789abcdef' },
      ]);
      expect(asked).toEqual(['/local/phones']);
    }
  );

  it('asks nothing from the deployed page, which has no such path', async () => {
    const asked: string[] = [];
    expect(await readLocalPhones(recording(asked), 'veloq.fit')).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('reads no phones where the path is absent or the fetch fails', async () => {
    expect(await readLocalPhones(answer(404, null), 'localhost')).toEqual([]);
    const failing = (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    expect(await readLocalPhones(failing, 'localhost')).toEqual([]);
  });

  it('drops what is not a phone entry', async () => {
    expect(await readLocalPhones(answer(200, { phones: [] }), 'localhost')).toEqual([]);
    expect(
      await readLocalPhones(
        answer(200, [
          { protocol: 4, fingerprint: 'aa' },
          null,
          { address: 7, protocol: 4, fingerprint: 'aa' },
          { address: '198.51.100.7:29170', protocol: 4, fingerprint: 'bb' },
        ]),
        'localhost'
      )
    ).toEqual([{ address: '198.51.100.7:29170', protocol: 4, fingerprint: 'bb' }]);
  });
});
