/**
 * Scenario: the connect page sends an archive to the phone as binary frames
 * and, after a dropped link, asks again for the same archive.
 *
 * Expected behaviour: the page sends only the bytes from the offset the phone
 * answers, never reads the archive whole, holds the channel's send buffer under
 * its ceiling, and numbers each begin's frames from zero.
 */

import { createHash } from 'crypto';

import { exportLibrary } from '../../../web/connect/exportArchive';
import {
  FRAME_HEADER,
  PAYLOAD_BYTES,
  Sha256,
  TransferBusy,
  heldDigests,
  importArchive,
  importFrame,
  sendArchive,
  type UploadChannel,
} from '../../../web/connect/upload';

function bytes(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, n) => (n * 7) % 251);
}

/** A blob of `data` that counts the bytes read through slices and refuses a whole read. */
function blobOf(data: Uint8Array, name = 'rides.zip') {
  const reads: [number, number][] = [];
  const blob = {
    name,
    size: data.length,
    slice(start: number, end: number) {
      reads.push([start, end]);
      const part = data.slice(start, end);
      return { size: part.length, arrayBuffer: async () => part.buffer.slice(0) };
    },
  };
  return { blob, reads };
}

class FakeChannel implements UploadChannel {
  frames: Uint8Array[] = [];
  buffered = 0;
  bufferedAmountLowThreshold = 0;
  peak = 0;
  private waiting: (() => void)[] = [];
  get bufferedAmount() {
    return this.buffered;
  }
  send(data: ArrayBuffer) {
    this.frames.push(new Uint8Array(data));
    this.buffered += data.byteLength;
    this.peak = Math.max(this.peak, this.buffered);
  }
  onBufferedAmountLow(listener: () => void) {
    this.waiting.push(listener);
  }
  /** The network takes `count` bytes, and the channel says so when it falls to the threshold. */
  drain(count: number) {
    const before = this.buffered;
    this.buffered = Math.max(0, this.buffered - count);
    if (
      before > this.bufferedAmountLowThreshold &&
      this.buffered <= this.bufferedAmountLowThreshold
    ) {
      const listeners = this.waiting;
      this.waiting = [];
      for (const listener of listeners) listener();
    }
  }
}

const payloadOf = (frame: Uint8Array) => frame.slice(FRAME_HEADER);
const seqOf = (frame: Uint8Array) => new DataView(frame.buffer, frame.byteOffset).getUint32(6);
const idOf = (frame: Uint8Array) => new DataView(frame.buffer, frame.byteOffset).getUint32(2);

describe('the digest of an archive', () => {
  it('is the SHA-256 of the whole when fed in pieces', () => {
    const data = bytes(200_003);
    const hash = new Sha256();
    for (let at = 0; at < data.length; at += 777) hash.update(data.slice(at, at + 777));
    expect(hash.hex()).toBe(createHash('sha256').update(data).digest('hex'));
  });
});

describe('an inbound frame', () => {
  it('is a version, flags, the import id and the place, big-endian, then the bytes', () => {
    const frame = importFrame(0x01020304, 5, Uint8Array.of(9, 8, 7));
    expect(Array.from(frame)).toEqual([1, 0, 1, 2, 3, 4, 0, 0, 0, 5, 9, 8, 7]);
  });
});

describe('sending an archive', () => {
  const ask = (offset: number) => {
    const asked: [string, unknown][] = [];
    return {
      asked,
      send: async (method: string, params: unknown) => {
        asked.push([method, params]);
        return { importId: 77, offset };
      },
    };
  };

  it('begins with the name, size and digest and then sends every byte in order', async () => {
    const data = bytes(2 * PAYLOAD_BYTES + 100);
    const { blob } = blobOf(data);
    const channel = new FakeChannel();
    const phone = ask(0);
    const sent: number[] = [];

    const importId = await sendArchive({
      file: blob,
      sha256: createHash('sha256').update(data).digest('hex'),
      ask: phone.send,
      channel,
      onProgress: (bytesSent) => sent.push(bytesSent),
    });

    expect(importId).toBe(77);
    expect(phone.asked).toEqual([
      [
        'import.begin',
        {
          name: 'rides.zip',
          size: data.length,
          sha256: createHash('sha256').update(data).digest('hex'),
        },
      ],
    ]);
    expect(channel.frames.map(seqOf)).toEqual([0, 1, 2]);
    expect(channel.frames.every((frame) => idOf(frame) === 77)).toBe(true);
    const joined = Buffer.concat(channel.frames.map(payloadOf));
    expect(Buffer.compare(joined, Buffer.from(data))).toBe(0);
    expect(sent.at(-1)).toBe(data.length);
  });

  it('resumes from the offset the phone answers and sends no byte below it', async () => {
    const data = bytes(5 * PAYLOAD_BYTES + 123);
    const offset = 3 * PAYLOAD_BYTES;
    const { blob, reads } = blobOf(data);
    const channel = new FakeChannel();

    await sendArchive({
      file: blob,
      sha256: 'a'.repeat(64),
      ask: ask(offset).send,
      channel,
      onProgress: () => undefined,
    });

    expect(channel.frames.map(seqOf)).toEqual([0, 1, 2]);
    const joined = Buffer.concat(channel.frames.map(payloadOf));
    expect(Buffer.compare(joined, Buffer.from(data.slice(offset)))).toBe(0);
    expect(reads.every(([start]) => start >= offset)).toBe(true);
  });

  it('sends nothing when the phone already holds every byte', async () => {
    const data = bytes(1000);
    const { blob } = blobOf(data);
    const channel = new FakeChannel();
    await sendArchive({
      file: blob,
      sha256: 'a'.repeat(64),
      ask: ask(1000).send,
      channel,
      onProgress: () => undefined,
    });
    expect(channel.frames).toEqual([]);
  });

  it('refuses an offset past the end rather than send from a wrong place', async () => {
    const { blob } = blobOf(bytes(1000));
    await expect(
      sendArchive({
        file: blob,
        sha256: 'a'.repeat(64),
        ask: ask(1001).send,
        channel: new FakeChannel(),
        onProgress: () => undefined,
      })
    ).rejects.toThrow();
  });

  it('stops when told to and sends no further frame', async () => {
    const data = bytes(10 * PAYLOAD_BYTES);
    const { blob } = blobOf(data);
    const channel = new FakeChannel();
    const controller = new AbortController();
    await expect(
      sendArchive({
        file: blob,
        sha256: 'a'.repeat(64),
        ask: ask(0).send,
        channel,
        signal: controller.signal,
        onProgress: (sentBytes) => {
          if (sentBytes >= 2 * PAYLOAD_BYTES) controller.abort();
        },
      })
    ).rejects.toThrow();
    expect(channel.frames).toHaveLength(2);
  });
});

describe('asking the phone which files it holds', () => {
  const digest = (n: number) => String(n).repeat(64);
  const phone = (held: string[]) => {
    const asked: string[][] = [];
    return {
      asked,
      ask: async (method: string, params: unknown) => {
        expect(method).toBe('import.check');
        const { sha256s } = params as { sha256s: string[] };
        asked.push(sha256s);
        return {
          files: sha256s.map((sha256) => ({
            sha256,
            held: held.includes(sha256),
            activityId: null,
          })),
        };
      },
    };
  };

  it('names the one held file of three, so the other two are the ones to send', async () => {
    const files = [digest(1), digest(2), digest(3)];
    const link = phone([digest(2)]);

    const held = await heldDigests(files, link.ask);

    expect([...held]).toEqual([digest(2)]);
    expect(files.filter((sha256) => !held.has(sha256))).toEqual([digest(1), digest(3)]);
    expect(link.asked).toEqual([files]);
  });

  it('asks in batches the phone takes and merges the answers', async () => {
    const files = Array.from({ length: 2500 }, (_, n) => n.toString(16).padStart(64, '0'));
    const link = phone([files[0]!, files[1200]!, files[2499]!]);

    const held = await heldDigests(files, link.ask);

    expect(link.asked.map((batch) => batch.length)).toEqual([1000, 1000, 500]);
    expect([...held].sort()).toEqual([files[0], files[1200], files[2499]].sort());
  });
});

/** A link a test connects and re-pairs by hand: a different phone is a new pairing. */
function relink() {
  const listeners = new Set<() => void>();
  let connected = false;
  let pairing = 0;
  const asked: string[] = [];
  const client = {
    ask: jest.fn(async (method: string) => {
      asked.push(method);
      return {};
    }),
  };
  let uploaded: unknown = null;
  let exported: unknown = null;
  const notify = () => [...listeners].forEach((listener) => listener());
  const host = {
    connected: () => connected,
    generation: () => pairing,
    pairing: () => pairing,
    client: () => (connected ? client : null),
    channel: () => null,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    upload: () => uploaded as never,
    setUpload: (next: unknown) => void (uploaded = next),
    notice: () => undefined,
    hold: () => undefined,
    setExport: (next: unknown) => void (exported = next),
  };
  return {
    host,
    asked,
    upload: () => uploaded as { phase: string } | null,
    export: () => exported as { phase: string } | null,
    connect: () => {
      connected = true;
      notify();
    },
    pairAnother: () => {
      connected = false;
      pairing += 1;
      notify();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a transfer whose file cannot be read', () => {
  it('ends at failed rather than leaving the upload at hashing', async () => {
    const link = relink();
    const unreadable = {
      name: 'rides.zip',
      size: 10,
      slice: () => ({
        arrayBuffer: async () => {
          throw new Error('the file was moved');
        },
      }),
    };

    await importArchive(link.host as never, unreadable as never);

    expect(link.upload()?.phase).toBe('failed');
    expect(link.asked).toEqual([]);
  });
});

describe('a transfer when the browser is unlinked', () => {
  it('sends nothing of an import to a phone linked after it', async () => {
    const link = relink();
    const { blob } = blobOf(bytes(10));
    const run = importArchive(link.host as never, blob as never);
    await flush();
    link.pairAnother();
    link.connect();
    await run;

    expect(link.asked).toEqual([]);
    expect(link.upload()?.phase).not.toBe('sending');
  });

  it('writes nothing of an export from a phone linked after it, and aborts the sink', async () => {
    const link = relink();
    const sink = { write: jest.fn(), close: jest.fn(), abort: jest.fn(async () => undefined) };
    const run = exportLibrary(link.host as never, {} as never, sink as never);
    await flush();
    link.pairAnother();
    link.connect();
    await run;

    expect(link.asked).toEqual([]);
    expect(sink.abort).toHaveBeenCalledTimes(1);
  });
});

describe('a transfer begun while another is running', () => {
  const running = (phase: string) =>
    ({
      name: 'rides.zip',
      size: 10,
      done: 4,
      phase,
      job: null,
      error: null,
      summary: null,
    }) as never;

  it.each(['hashing', 'sending', 'waiting', 'scanning', 'previewed', 'importing'])(
    'is refused while the transfer is %s, and the running upload is left as it was',
    async (phase) => {
      const link = relink();
      const current = running(phase);
      link.host.setUpload(current);
      const { blob } = blobOf(bytes(10));

      const refused = importArchive(link.host as never, blob as never);

      await expect(refused).rejects.toBeInstanceOf(TransferBusy);
      expect(link.asked).toEqual([]);
      expect(link.host.upload()).toBe(current);
    }
  );

  it('begins once the transfer before it has ended', async () => {
    const link = relink();
    link.host.setUpload(running('finished'));
    const { blob } = blobOf(bytes(10));

    const run = importArchive(link.host as never, blob as never);
    await flush();
    expect(link.upload()?.phase).toBe('hashing');
    link.pairAnother();
    link.connect();
    await run;
  });
});

describe('stopping an import while the phone is out of reach', () => {
  /** A host with a channel and a phone that answers each import ask, until the link is dropped. */
  function phoneLink() {
    const listeners = new Set<() => void>();
    let connected = true;
    let confirmed = false;
    let uploaded: { phase: string } | null = null;
    let controls: { stop: () => void; confirm: () => void } | null = null;
    const asked: [string, unknown][] = [];
    const client = {
      ask: jest.fn(async (method: string, params: unknown) => {
        if (!connected) throw new Error('the link dropped');
        asked.push([method, params]);
        if (method === 'import.begin') return { importId: 77, offset: 0 };
        if (method === 'import.confirm') confirmed = true;
        if (method === 'import.status') return { state: confirmed ? 'running' : 'scanned' };
        if (method === 'import.summary') return { summary: {} };
        return {};
      }),
    };
    const channel = {
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      send: () => undefined,
      addEventListener: () => undefined,
    };
    const notify = () => [...listeners].forEach((listener) => listener());
    const host = {
      connected: () => connected,
      generation: () => 0,
      pairing: () => 0,
      client: () => (connected ? client : null),
      channel: () => (connected ? channel : null),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      upload: () => uploaded as never,
      setUpload: (next: unknown) => void (uploaded = next as { phase: string } | null),
      notice: () => undefined,
      hold: (next: typeof controls) => void (controls = next),
    };
    return {
      host,
      asked,
      upload: () => uploaded,
      controls: () => controls,
      drop: () => {
        connected = false;
        notify();
      },
      reconnect: () => {
        connected = true;
        notify();
      },
    };
  }

  const until = async (check: () => boolean) => {
    for (let n = 0; n < 400 && !check(); n++) await flush();
    expect(check()).toBe(true);
  };

  it('shows cancelled at once and sends import.cancel for the unconfirmed import on reconnect', async () => {
    const link = phoneLink();
    const { blob } = blobOf(bytes(10));
    const run = importArchive(link.host as never, blob as never);
    await until(() => link.upload()?.phase === 'previewed');

    link.drop();
    link.controls()?.stop();
    await flush();
    expect(link.upload()?.phase).toBe('cancelled');
    expect(link.asked.map(([method]) => method)).not.toContain('import.cancel');

    link.reconnect();
    await run;
    expect(link.asked.filter(([method]) => method === 'import.cancel')).toEqual([
      ['import.cancel', { importId: 77 }],
    ]);
  });

  it('sends import.stop for a confirmed job on reconnect', async () => {
    const link = phoneLink();
    const { blob } = blobOf(bytes(10));
    const run = importArchive(link.host as never, blob as never);
    await until(() => link.upload()?.phase === 'previewed');
    link.controls()?.confirm();
    await until(() => link.upload()?.phase === 'importing');

    link.drop();
    link.controls()?.stop();
    await flush();
    expect(link.upload()?.phase).toBe('cancelled');

    link.reconnect();
    await run;
    expect(link.asked.map(([method]) => method)).toContain('import.stop');
    expect(link.asked.map(([method]) => method)).not.toContain('import.cancel');
  });
});
