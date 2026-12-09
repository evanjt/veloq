/**
 * Scenario: the athlete drops a folder of rides, or picks several files, on the import pane and
 * presses Cancel while the phone imports them.
 *
 * Expected behaviour: the files of a dropped folder, however deep, reach `importArchive` as one
 * stored-mode archive holding every readable entry under its path; a single file goes as it is;
 * a folder with nothing readable is refused; Cancel asks the session to stop the import.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { ImportPane } from '../../../web/connect/ImportPane';
import {
  bundleEntries,
  isReadableName,
  readDropped,
  type DroppedEntry,
} from '../../../web/connect/importFiles';
import { createWithKit as create } from '../__shared__/connectKit';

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

  it.each(['a.zip', 'a.FIT', 'a.fit.gz', 'a.gz', 'a.gpx', 'a.TCX'])('reads %s', (name) => {
    expect(isReadableName(name)).toBe(true);
  });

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

  it('offers no Cancel once the import has ended', async () => {
    const { root } = await mount({
      upload: { name: 'a.fit', size: 1, done: 1, phase: 'finished', job: null, error: null },
    });
    expect(root.root.findAllByProps({ id: 'import-cancel' })).toHaveLength(0);
  });
});
