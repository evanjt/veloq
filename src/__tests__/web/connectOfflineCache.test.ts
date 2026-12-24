/**
 * Scenario: the connect page was loaded once and its files are held in the
 * browser's cache, then the site that serves it goes down.
 *
 * Expected behaviour: a page load and every built file are answered from the
 * cache when the network fails, a built file is read from the cache before the
 * network, a page load prefers the network while it is up, and a cache from an
 * older build is the only one dropped. Anything else, and any request made with
 * no-store or reload, goes to the network every time and is stored nowhere.
 */

import {
  answerRequest,
  cacheName,
  staleCacheNames,
  type CacheLike,
} from '../../../web/connect/offlineCache';
import {
  invitationEndpoints,
  relayOrigin,
  roomsUrl,
  servedElsewhere,
  stunServer,
  wakeUrl,
} from '../../../web/connect/relay';

function memoryCache(
  held: Record<string, string> = {}
): CacheLike & { held: Record<string, string> } {
  return {
    held,
    match: async (url) => (url in held ? new Response(held[url]) : undefined),
    put: async (url, response) => {
      held[url] = await response.text();
    },
  };
}

const SHELL = 'https://host.example/connect/';
const down = async () => {
  throw new TypeError('network down');
};
const up = (body: string) => async () => new Response(body);

describe('answerRequest', () => {
  it('answers a page load from the cache when the network is down', async () => {
    const cache = memoryCache({ [SHELL]: 'page' });
    const response = await answerRequest({
      url: `${SHELL}?room=abc`,
      navigate: true,
      shell: SHELL,
      cache,
      network: down,
    });
    expect(await response.text()).toBe('page');
  });

  it('prefers the network for a page load and keeps what it got', async () => {
    const cache = memoryCache({ [SHELL]: 'old' });
    const response = await answerRequest({
      url: SHELL,
      navigate: true,
      shell: SHELL,
      cache,
      network: up('new'),
    });
    expect(await response.text()).toBe('new');
    expect(cache.held[SHELL]).toBe('new');
  });

  it('keeps a failed page load out of the cache', async () => {
    const cache = memoryCache({ [SHELL]: 'old' });
    const response = await answerRequest({
      url: SHELL,
      navigate: true,
      shell: SHELL,
      cache,
      network: async () => new Response('gone', { status: 503 }),
    });
    expect(response.status).toBe(503);
    expect(cache.held[SHELL]).toBe('old');
  });

  it('reads a built file from the cache without the network', async () => {
    const file = `${SHELL}main-AB12.js`;
    const cache = memoryCache({ [file]: 'script' });
    const response = await answerRequest({
      url: file,
      navigate: false,
      shell: SHELL,
      cache,
      network: down,
    });
    expect(await response.text()).toBe('script');
  });

  it('fetches a file the cache lacks and keeps it', async () => {
    const file = `${SHELL}late-CD34.js`;
    const cache = memoryCache();
    const response = await answerRequest({
      url: file,
      navigate: false,
      shell: SHELL,
      cache,
      network: up('late'),
    });
    expect(await response.text()).toBe('late');
    expect(cache.held[file]).toBe('late');
  });

  it('fails a page load when nothing is cached and the network is down', async () => {
    await expect(
      answerRequest({
        url: SHELL,
        navigate: true,
        shell: SHELL,
        cache: memoryCache(),
        network: down,
      })
    ).rejects.toThrow('network down');
  });

  it.each([
    ['the phones the command found', `${SHELL}local/phones`],
    ['the list of builds', `${SHELL}builds.json`],
  ])('asks the network for %s every time and stores nothing', async (_what, url) => {
    const cache = memoryCache();
    const first = await answerRequest({
      url,
      navigate: false,
      shell: SHELL,
      cache,
      network: up('first'),
    });
    expect(await first.text()).toBe('first');
    const second = await answerRequest({
      url,
      navigate: false,
      shell: SHELL,
      cache,
      network: up('second'),
    });
    expect(await second.text()).toBe('second');
    expect(cache.held).toEqual({});
  });

  it.each(['no-store', 'reload'] as RequestCache[])(
    'passes a built file asked with %s to the network and leaves the cache as it was',
    async (requestCache) => {
      const file = `${SHELL}main-AB12.js`;
      const cache = memoryCache({ [file]: 'held' });
      const response = await answerRequest({
        url: file,
        navigate: false,
        shell: SHELL,
        cache,
        network: up('fresh'),
        requestCache,
      });
      expect(await response.text()).toBe('fresh');
      expect(cache.held).toEqual({ [file]: 'held' });
    }
  );

  it('does not replay a held built file to a no-store request when offline', async () => {
    const file = `${SHELL}main-AB12.js`;
    await expect(
      answerRequest({
        url: file,
        navigate: false,
        shell: SHELL,
        cache: memoryCache({ [file]: 'held' }),
        network: down,
        requestCache: 'no-store',
      })
    ).rejects.toThrow('network down');
  });
});

describe('cache names', () => {
  it('names a cache by its scope and the files it holds, whatever their order', () => {
    const one = cacheName('https://host.example/connect/', ['b.js', 'a.js']);
    expect(one).toBe(cacheName('https://host.example/connect/', ['a.js', 'b.js']));
    expect(one).not.toBe(cacheName('https://host.example/connect/', ['a.js', 'c.js']));
    expect(one).not.toBe(cacheName('https://host.example/connect/v1/', ['a.js', 'b.js']));
  });

  it('drops only older caches of its own scope', () => {
    const scope = 'https://host.example/connect/';
    const current = cacheName(scope, ['a.js']);
    const older = cacheName(scope, ['old.js']);
    const other = cacheName('https://host.example/connect/v1/', ['a.js']);
    expect(staleCacheNames(scope, current, [current, older, other, 'unrelated'])).toEqual([older]);
  });
});

describe('relay and origin', () => {
  const doc = (content: string | null) => ({
    querySelector: () => ({ getAttribute: () => content }),
  });

  it('reads the relay from the page and falls back to the deployed one', () => {
    expect(relayOrigin(doc('https://relay.example.net/'))).toBe('https://relay.example.net');
    expect(relayOrigin(doc(null))).toBe('https://auth.veloq.fit');
    expect(relayOrigin(undefined)).toBe('https://auth.veloq.fit');
  });

  const tags = (named: Record<string, string>) => ({
    querySelector: (selector: string) => {
      const name = /name="([^"]+)"/.exec(selector)?.[1] ?? '';
      return name in named ? { getAttribute: () => named[name] } : null;
    },
  });

  it('reads the STUN server from the page and falls back to the deployed one', () => {
    expect(stunServer(tags({ 'veloq-stun': ' stun.example.org:3478 ' }))).toBe(
      'stun.example.org:3478'
    );
    expect(stunServer(tags({}))).toBe('stun.cloudflare.com:3478');
    expect(stunServer(undefined)).toBe('stun.cloudflare.com:3478');
  });

  it('names an address in an invitation only where the page differs from the deployed one', () => {
    expect(invitationEndpoints(tags({}))).toEqual({});
    expect(invitationEndpoints(tags({ 'veloq-relay': 'https://auth.veloq.fit/' }))).toEqual({});
    expect(
      invitationEndpoints(
        tags({ 'veloq-relay': 'https://relay.example.net', 'veloq-stun': 'stun.example.org:3478' })
      )
    ).toEqual({ relay: 'wss://relay.example.net/link/', stun: 'stun.example.org:3478' });
  });

  it('turns an origin into the room and wake addresses', () => {
    expect(roomsUrl('https://relay.example.net')).toBe('wss://relay.example.net/link/');
    expect(roomsUrl('http://localhost:8787')).toBe('ws://localhost:8787/link/');
    expect(wakeUrl('https://relay.example.net')).toBe('https://relay.example.net/link/wake/');
  });

  it('says a page on another address starts unlinked', () => {
    expect(servedElsewhere('https://veloq.fit')).toBe(false);
    expect(servedElsewhere('https://connect.example.net')).toBe(true);
    expect(servedElsewhere('http://localhost:8080')).toBe(true);
  });
});
