/**
 * Scenario: every request that stays in TypeScript, the OAuth proxy, the push
 * token and WebDAV, was a plain fetch with no deadline. A connection that takes
 * the SYN and answers nothing held sign-in or a backup until the platform socket
 * timeout gave up, which on Android is minutes.
 *
 * Expected behaviour: each wait has a ceiling, the request is abandoned at it,
 * and the failure says it timed out rather than looking like a server verdict.
 */

import {
  FetchTimeoutError,
  fetchWithDeadline,
  readWithDeadline,
} from '@/shared/net/fetchWithDeadline';

describe('a fetch with a deadline', () => {
  it('answers with the response that arrives inside it', async () => {
    const send = jest.fn(async () => ({ ok: true }) as Response);

    await expect(fetchWithDeadline('https://x/y', {}, 50, send)).resolves.toEqual({ ok: true });
  });

  it('gives up at the ceiling and says so', async () => {
    const send = jest.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );

    const failure = await fetchWithDeadline('https://x/y', {}, 20, send).catch((e) => e);

    expect(failure).toBeInstanceOf(FetchTimeoutError);
    expect((failure as FetchTimeoutError).ms).toBe(20);
  });

  it('abandons the request rather than leaving it running', async () => {
    let seen: AbortSignal | undefined;
    // A hung request, answered the way fetch answers an abort.
    const send = jest.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          seen?.addEventListener('abort', () => reject(new Error('Aborted')));
        })
    );

    await fetchWithDeadline('https://x/y', {}, 10, send).catch(() => undefined);

    expect(seen?.aborted).toBe(true);
  });

  it('passes a real network failure through untouched', async () => {
    const send = jest.fn(async () => {
      throw new Error('Network request failed');
    });

    const failure = await fetchWithDeadline('https://x/y', {}, 500, send).catch((e) => e);

    expect(failure).not.toBeInstanceOf(FetchTimeoutError);
    expect((failure as Error).message).toBe('Network request failed');
  });

  it('keeps no timer running once the response is in', async () => {
    jest.useFakeTimers();
    try {
      const send = jest.fn(async () => ({ ok: true }) as Response);
      await fetchWithDeadline('https://x/y', {}, 1000, send);

      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('a read with a deadline', () => {
  it('returns what the reader makes of the body that arrives inside the deadline', async () => {
    const send = jest.fn(async () => ({ text: async () => 'body' }) as unknown as Response);

    await expect(readWithDeadline('https://x/y', {}, 50, (res) => res.text(), send)).resolves.toBe(
      'body'
    );
  });

  it('gives up when the body stops after its headers, and says so', async () => {
    jest.useFakeTimers();
    try {
      const send = jest.fn(
        async () => ({ text: () => new Promise<string>(() => {}) }) as unknown as Response
      );

      const failure = readWithDeadline('https://x/y', {}, 1000, (res) => res.text(), send).catch(
        (e) => e
      );
      await jest.advanceTimersByTimeAsync(1000);

      expect(await failure).toBeInstanceOf(FetchTimeoutError);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports the timeout when an aborted body read settles with what arrived', async () => {
    // Android settles a cancelled read with the bytes so far rather than rejecting.
    const send = jest.fn(
      async (_url: string, init?: RequestInit) =>
        ({
          text: () =>
            new Promise<string>((resolve) => {
              init?.signal?.addEventListener('abort', () => resolve(''));
            }),
        }) as unknown as Response
    );

    const failure = await readWithDeadline('https://x/y', {}, 20, (res) => res.text(), send).catch(
      (e) => e
    );

    expect(failure).toBeInstanceOf(FetchTimeoutError);
  });

  it('passes a body error that is not a timeout through untouched', async () => {
    const send = jest.fn(
      async () =>
        ({
          text: async () => {
            throw new Error('Connection reset');
          },
        }) as unknown as Response
    );

    const failure = await readWithDeadline('https://x/y', {}, 500, (res) => res.text(), send).catch(
      (e) => e
    );

    expect(failure).not.toBeInstanceOf(FetchTimeoutError);
    expect((failure as Error).message).toBe('Connection reset');
  });

  it('lets the caller abort a body read, and that abort is not a timeout', async () => {
    const callerAbort = new AbortController();
    const send = jest.fn(
      async () =>
        ({
          text: () =>
            new Promise<string>((_resolve, reject) => {
              callerAbort.signal.addEventListener('abort', () => reject(new Error('Aborted')));
            }),
        }) as unknown as Response
    );

    const pending = readWithDeadline(
      'https://x/y',
      { signal: callerAbort.signal },
      500,
      (res) => res.text(),
      send
    ).catch((e) => e);
    await new Promise((resolve) => setTimeout(resolve, 0));
    callerAbort.abort();

    expect(await pending).not.toBeInstanceOf(FetchTimeoutError);
  });

  it('keeps no timer running once the body is read', async () => {
    jest.useFakeTimers();
    try {
      const send = jest.fn(async () => ({ text: async () => 'body' }) as unknown as Response);
      await readWithDeadline('https://x/y', {}, 1000, (res) => res.text(), send);

      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});
