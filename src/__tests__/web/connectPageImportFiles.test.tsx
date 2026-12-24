/**
 * Scenario: the athlete drops a folder of activities, or picks several files, on the import pane
 * or anywhere on the page, presses Start, and presses Cancel while the phone imports them.
 *
 * Expected behaviour: the files of a dropped folder, however deep, reach `importArchive` as one
 * stored-mode archive holding every readable entry under its path, laid out in the size the queue
 * shows before Start; a single file goes as it is; a folder with nothing readable is refused; a
 * drop on another page queues its files and opens the import centre; Cancel asks the session to
 * stop the import.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { ImportPane } from '../../../web/connect/ImportPane';
import {
  bundleEntries,
  bundleSize,
  isReadableName,
  readDropped,
  sendSize,
  type DroppedEntry,
} from '../../../web/connect/importFiles';
import {
  EMPTY_QUEUE,
  importQueue,
  queueFiles,
  queueWorkoutFiles,
  setImportQueue,
} from '../../../web/connect/importQueue';
import { carriesFiles, dragCounts, takePageDrop } from '../../../web/connect/shell/PageDrop';
import { createWithKit as create } from '../__shared__/connectKit';

beforeEach(() => setImportQueue(EMPTY_QUEUE));

const named = (name: string, text = name): File => new File([text], name);

type FakeEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (done: (file: File) => void) => void;
  createReader?: () => { readEntries: (done: (entries: FakeEntry[]) => void) => void };
};

const fileEntry = (name: string): FakeEntry => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (done) => done(named(name)),
});

// A directory reader answers in batches and ends with an empty one.
const directoryEntry = (name: string, children: FakeEntry[], batch = 2): FakeEntry => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader: () => {
    let at = 0;
    return {
      readEntries: (done) => {
        const next = children.slice(at, at + batch);
        at += batch;
        done(next);
      },
    };
  },
});

const dropOf = (entries: FakeEntry[]) => ({
  files: entries.filter((entry) => entry.isFile).map((entry) => named(entry.name)),
  items: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
});

const u16 = (view: DataView, at: number) => view.getUint16(at, true);
const u32 = (view: DataView, at: number) => view.getUint32(at, true);

/** The entry names and methods an archive's central directory lists. */
async function listing(archive: Blob) {
  const view = new DataView(await archive.arrayBuffer());
  const bytes = new Uint8Array(view.buffer);
  let end = view.byteLength - 22;
  while (u32(view, end) !== 0x06054b50) end -= 1;
  const count = u16(view, end + 10);
  let at = u32(view, end + 16);
  const entries: { name: string; method: number; size: number; text: string }[] = [];
  for (let index = 0; index < count; index++) {
    const method = u16(view, at + 10);
    const size = u32(view, at + 24);
    const nameLength = u16(view, at + 28);
    const extra = u16(view, at + 30);
    const comment = u16(view, at + 32);
    const local = u32(view, at + 42);
    const name = new TextDecoder().decode(bytes.slice(at + 46, at + 46 + nameLength));
    const dataAt = local + 30 + u16(view, local + 26) + u16(view, local + 28);
    entries.push({
      name,
      method,
      size,
      text: new TextDecoder().decode(bytes.slice(dataAt, dataAt + size)),
    });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}

/** CRC-32 written bit by bit, the zip format's own definition. */
function crcOf(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe('a drop anywhere on the page', () => {
  it('queues the readable files and opens the import centre', async () => {
    const open = jest.fn();
    await takePageDrop(
      dropOf([fileEntry('a.fit'), fileEntry('b.tcx'), fileEntry('notes.txt')]),
      open
    );
    expect(importQueue().entries.map((entry) => entry.path)).toEqual(['a.fit', 'b.tcx']);
    expect(importQueue().refused).toEqual(['notes.txt']);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('adds a file dropped twice once', async () => {
    await takePageDrop(dropOf([fileEntry('a.fit')]), jest.fn());
    await takePageDrop(dropOf([fileEntry('a.fit'), fileEntry('b.fit')]), jest.fn());
    expect(importQueue().entries.map((entry) => entry.path)).toEqual(['a.fit', 'b.fit']);
  });

  it('counts the files and folders a drag carries', () => {
    const items = [
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: false }) },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: false }) },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }) },
      { kind: 'string' },
    ];
    expect(dragCounts({ items })).toEqual({ files: 2, folders: 1 });
    expect(dragCounts(null)).toEqual({ files: 0, folders: 0 });
  });

  it('is shown only for a drag that carries files', () => {
    expect(carriesFiles({ types: ['Files'] })).toBe(true);
    expect(carriesFiles({ types: ['text/plain'] })).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });
});

describe('dropping a folder', () => {
  it('reads every file under it, with its path', async () => {
    const tree = directoryEntry('rides', [
      fileEntry('a.fit'),
      fileEntry('b.fit'),
      directoryEntry('more', [fileEntry('c.fit'), fileEntry('d.gpx')]),
    ]);
    const entries = await readDropped(dropOf([tree]));
    expect(entries.map((entry) => entry.path).sort()).toEqual([
      'rides/a.fit',
      'rides/b.fit',
      'rides/more/c.fit',
      'rides/more/d.gpx',
    ]);
  });

  it('falls back to the dropped file list where the browser lists no entries', async () => {
    const entries = await readDropped({ files: [named('one.fit'), named('two.tcx')] });
    expect(entries.map((entry) => entry.path)).toEqual(['one.fit', 'two.tcx']);
  });
});

describe('the bundle', () => {
  it('holds each entry stored, under its path, with its bytes', async () => {
    const entries: DroppedEntry[] = [
      { path: 'rides/a.fit', file: named('a.fit', 'alpha') },
      { path: 'rides/b.gpx', file: named('b.gpx', 'beta') },
    ];
    const archive = await bundleEntries(entries);
    expect(archive.name).toBe('import.zip');
    expect(await listing(archive)).toEqual([
      { name: 'rides/a.fit', method: 0, size: 5, text: 'alpha' },
      { name: 'rides/b.gpx', method: 0, size: 4, text: 'beta' },
    ]);
  });

  it('writes the CRC-32 of a known string', async () => {
    const archive = await bundleEntries([
      { path: 'x.fit', file: named('x.fit', '123456789') },
      { path: 'y.fit', file: named('y.fit', '') },
    ]);
    const view = new DataView(await archive.arrayBuffer());
    expect(view.getUint32(14, true)).toBe(0xcbf43926);
  });

  it('lays three files out as one stored zip that reads back through slice in 16 KiB steps', async () => {
    const bytesOf = (length: number, seed: number) =>
      Uint8Array.from({ length }, (_, at) => (at * 31 + seed) % 251);
    const sources = [
      { path: 'trips/morning.fit', bytes: bytesOf(40_000, 1) },
      { path: 'trips/évening.gpx', bytes: bytesOf(17, 2) },
      { path: 'empty.tcx', bytes: bytesOf(0, 3) },
    ];
    const entries: DroppedEntry[] = sources.map(({ path, bytes }) => ({
      path,
      file: new File([bytes], path.split('/').pop() ?? path),
    }));
    const archive = await bundleEntries(entries);
    expect(archive.size).toBe(bundleSize(entries));
    expect(sendSize(entries)).toBe(bundleSize(entries));
    const STEP = 16 * 1024;
    const read = new Uint8Array(archive.size);
    for (let at = 0; at < archive.size; at += STEP) {
      read.set(new Uint8Array(await archive.slice(at, at + STEP).arrayBuffer()), at);
    }
    const view = new DataView(read.buffer);
    let end = view.byteLength - 22;
    while (u32(view, end) !== 0x06054b50) end -= 1;
    let at = u32(view, end + 16);
    const found = [];
    for (let index = 0; index < u16(view, end + 10); index++) {
      const nameLength = u16(view, at + 28);
      const local = u32(view, at + 42);
      const size = u32(view, at + 24);
      const dataAt = local + 30 + u16(view, local + 26);
      found.push({
        name: new TextDecoder().decode(read.slice(at + 46, at + 46 + nameLength)),
        size,
        crc: u32(view, at + 16),
        localCrc: u32(view, local + 14),
        bytes: read.slice(dataAt, dataAt + size),
      });
      at += 46 + nameLength;
    }
    expect(found.map(({ name, size }) => ({ name, size }))).toEqual(
      sources.map(({ path, bytes }) => ({ name: path, size: bytes.length }))
    );
    for (const [index, entry] of found.entries()) {
      expect(entry.crc).toBe(entry.localCrc);
      expect(entry.crc).toBe(crcOf(sources[index]!.bytes));
      expect(entry.bytes).toEqual(sources[index]!.bytes);
    }
  });

  it('sends one file in its own size', () => {
    const file = named('solo.fit', 'twelve bytes');
    expect(sendSize([{ path: 'solo.fit', file }])).toBe(file.size);
  });

  it.each(['a.zip', 'a.FIT', 'a.fit.gz', 'a.gz', 'a.gpx', 'a.TCX', 'a.tar', 'a.tgz'])(
    'reads %s',
    (name) => {
      expect(isReadableName(name)).toBe(true);
    }
  );

  it.each(['a.txt', 'fit', '', 'a.fit.bak'])('does not read %s', (name) => {
    expect(isReadableName(name)).toBe(false);
  });
});

describe('the import pane with a folder', () => {
  const mount = async (props: Partial<Parameters<typeof ImportPane>[0]> = {}) => {
    let root!: ReactTestRenderer;
    const importArchive = jest.fn(async (_file: File) => undefined);
    const stopImport = jest.fn();
    await act(async () => {
      root = create(
        <ImportPane
          upload={null}
          notice={null}
          importArchive={importArchive}
          stopImport={stopImport}
          confirmImport={jest.fn()}
          {...props}
        />
      );
    });
    return { root, importArchive, stopImport };
  };

  const drop = async (root: ReactTestRenderer, entries: FakeEntry[]) => {
    await act(async () => {
      await root.root.findByProps({ id: 'import' }).props.onDrop({
        preventDefault: jest.fn(),
        dataTransfer: dropOf(entries),
      });
    });
    const start = root.root.findAllByProps({ id: 'import-start' })[0];
    if (!start) return;
    await act(async () => {
      await start.props.onClick();
    });
  };

  it('sends a folder of three FIT files and one GPX as one import of four entries', async () => {
    const { root, importArchive } = await mount();
    await drop(root, [
      directoryEntry('ride-folder', [
        fileEntry('1.fit'),
        fileEntry('2.fit'),
        fileEntry('3.fit'),
        fileEntry('4.gpx'),
        fileEntry('notes.txt'),
      ]),
    ]);
    expect(importArchive).toHaveBeenCalledTimes(1);
    const archive = importArchive.mock.calls[0][0];
    expect((await listing(archive)).map((entry) => entry.name)).toEqual([
      'ride-folder/1.fit',
      'ride-folder/2.fit',
      'ride-folder/3.fit',
      'ride-folder/4.gpx',
    ]);
  });

  it("sends an export folder's index files beside its rides, so the phone names them", async () => {
    const { root, importArchive } = await mount();
    await drop(root, [
      directoryEntry('export', [
        fileEntry('activities.csv'),
        fileEntry('summary.json'),
        directoryEntry('activities', [fileEntry('1.fit'), fileEntry('2.fit.gz')]),
      ]),
    ]);
    expect(importArchive).toHaveBeenCalledTimes(1);
    const archive = importArchive.mock.calls[0][0];
    expect((await listing(archive)).map((entry) => entry.name).sort()).toEqual([
      'export/activities.csv',
      'export/activities/1.fit',
      'export/activities/2.fit.gz',
      'export/summary.json',
    ]);
  });

  it('sends one dropped file as it is', async () => {
    const { root, importArchive } = await mount();
    await drop(root, [fileEntry('solo.gpx')]);
    expect(importArchive).toHaveBeenCalledTimes(1);
    expect(importArchive.mock.calls[0][0].name).toBe('solo.gpx');
  });

  it('refuses a folder with nothing readable in it', async () => {
    const { root, importArchive } = await mount();
    await drop(root, [directoryEntry('docs', [fileEntry('notes.txt')])]);
    expect(importArchive).not.toHaveBeenCalled();
    expect(root.root.findAllByProps({ id: 'import-notice' }).length).toBeGreaterThan(0);
  });

  it('takes several chosen files as one import', async () => {
    const { root, importArchive } = await mount();
    const input = root.root.find((n) => n.type === 'input' && n.props.id === 'import-file');
    expect(input.props.multiple).toBe(true);
    await act(async () => {
      await input.props.onChange({
        currentTarget: { files: [named('a.fit'), named('b.tcx')], value: 'x' },
      });
    });
    expect(importArchive).not.toHaveBeenCalled();
    await act(async () => {
      await root.root.findByProps({ id: 'import-start' }).props.onClick();
    });
    expect(importArchive).toHaveBeenCalledTimes(1);
    expect((await listing(importArchive.mock.calls[0][0])).map((entry) => entry.name)).toEqual([
      'a.fit',
      'b.tcx',
    ]);
  });

  it.each(['hashing', 'sending', 'waiting', 'importing'] as const)(
    'stops the import from the Cancel button while %s',
    async (phase) => {
      const { root, stopImport } = await mount({
        upload: {
          name: 'import.zip',
          size: 10,
          done: 1,
          phase,
          job: null,
          error: null,
        },
      });
      const cancel = root.root.findByProps({ id: 'import-cancel' });
      await act(async () => {
        cancel.props.onClick();
      });
      expect(stopImport).toHaveBeenCalledTimes(1);
    }
  );
});

describe('a strength document in the queue', () => {
  const entry = (name: string) => ({ path: name, file: named(name) });

  it('takes a CSV or JSON file alone', () => {
    for (const name of ['monday.csv', 'monday.json']) {
      setImportQueue(EMPTY_QUEUE);
      queueFiles([entry(name)]);
      expect(importQueue()).toMatchObject({ document: { path: name }, apart: false, entries: [] });
    }
  });

  it('reads a lone FIT file as a workout only when the workouts page sends it', () => {
    queueWorkoutFiles([entry('push.fit')]);
    expect(importQueue()).toMatchObject({ document: { path: 'push.fit' }, entries: [] });

    setImportQueue(EMPTY_QUEUE);
    queueFiles([entry('push.fit')]);
    expect(importQueue()).toMatchObject({ document: null });
    expect(importQueue().entries.map((queued) => queued.path)).toEqual(['push.fit']);

    setImportQueue(EMPTY_QUEUE);
    queueWorkoutFiles([entry('a.fit'), entry('b.fit')]);
    expect(importQueue().entries).toHaveLength(2);
  });

  it('turns it away beside a recording, and keeps the recording', () => {
    queueFiles([entry('monday.csv'), entry('a.fit')]);
    expect(importQueue()).toMatchObject({ document: null, apart: true });
    expect(importQueue().entries.map((queued) => queued.path)).toEqual(['a.fit']);
  });

  it('says in words to import it on its own', async () => {
    queueFiles([entry('monday.csv'), entry('a.fit')]);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        <ImportPane
          upload={null}
          notice={null}
          importArchive={jest.fn()}
          stopImport={jest.fn()}
          confirmImport={jest.fn()}
          takesStrength
        />
      );
    });
    expect(JSON.stringify(root.toJSON())).toContain('connectPage.import.strengthApart');
  });
});
