/**
 * Scenario: the athlete opens the import pane on the connect page, chooses an archive, and the
 * session sends it to the phone.
 *
 * Expected behaviour: choosing a file calls `importArchive` once with that file; each upload
 * phase draws its progress line (bytes sent against size, a resumed-link wording while waiting)
 * and the phone job's counts and failed names once it reports them; a refused write shows its
 * notice.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ImportPane, isAcceptedFile } from '../../../web/connect/ImportPane';
import type { ImportPreview, Upload } from '../../../web/connect/session';
import { createWithKit as create } from '../__shared__/connectKit';

const JOB = {
  state: 'done',
  stopped: null,
  detail: null,
  seen: 9,
  stored: 5,
  alreadyStored: 3,
  failed: 1,
  otherFormat: 0,
  skipped: 0,
  current: null,
  failures: [{ name: 'broken.fit', key: null, reason: 'unreadable' }],
} as unknown as NonNullable<Upload['job']>;

const upload = (patch: Partial<Upload>): Upload => ({
  name: 'rides.zip',
  size: 4_000_000,
  done: 1_000_000,
  phase: 'sending',
  job: null,
  error: null,
  ...patch,
});

function textOf(node: ReactTestInstance | string): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join('');
}

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  return root;
}

const progress = (root: ReactTestRenderer) =>
  root.root.findAll((n) => n.props.id === 'import-progress' && typeof n.type === 'string')[0];

describe('the import pane', () => {
  it('calls importArchive once with the chosen file', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const file = { name: 'rides.zip', size: 10 } as File;
    const input = root.root.find((n) => n.type === 'input' && n.props.id === 'import-file');
    expect(input.props.accept).toBe('.zip,.gz,.fit,.gpx,.tcx');
    await act(async () => {
      input.props.onChange({ currentTarget: { files: [file], value: 'x' } });
    });
    expect(importArchive).toHaveBeenCalledTimes(1);
    expect(importArchive).toHaveBeenCalledWith(file);
  });

  it('calls nothing when the choice is empty', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    await act(async () => {
      root.root
        .find((n) => n.type === 'input' && n.props.id === 'import-file')
        .props.onChange({ currentTarget: { files: [] } });
    });
    expect(importArchive).not.toHaveBeenCalled();
    expect(progress(root)).toBeUndefined();
  });

  it.each([
    ['hashing', 'connectPage.import.hashing'],
    ['sending', 'connectPage.import.sending'],
    ['waiting', 'connectPage.import.waiting'],
  ] as const)('draws bytes against size while %s', async (phase, key) => {
    const root = await mount(
      <ImportPane
        upload={upload({ phase })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const line = progress(root);
    expect(line.props.value).toBe(1_000_000);
    expect(line.props.max).toBe(4_000_000);
    expect(textOf(root.root.findByProps({ id: 'import-status' }))).toBe(key);
  });

  it('says the phone is away in the background wording while the phone holds the upload', async () => {
    const root = await mount(
      <ImportPane
        upload={upload({ phase: 'waiting', away: true })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    expect(textOf(root.root.findByProps({ id: 'import-status' }))).toBe(
      'connectPage.waiting.background'
    );
  });

  it('draws the job counts and the failed names once the phone reports', async () => {
    const root = await mount(
      <ImportPane
        upload={upload({ phase: 'finished', done: 4_000_000, job: JOB })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const counts = textOf(root.root.findByProps({ id: 'import-counts' }));
    expect(counts).toContain('5');
    expect(counts).toContain('3');
    expect(counts).toContain('1');
    expect(textOf(root.root.findByProps({ id: 'import-failures' }))).toContain('broken.fit');
  });

  it('draws every class the scan counted and confirms only on the button', async () => {
    const confirmImport = jest.fn();
    const totals = { new: 4, enhances: 1, held: 2, notActivity: 3, unsupported: 5, unreadable: 6 };
    const root = await mount(
      <ImportPane
        upload={upload({
          phase: 'previewed',
          done: 4_000_000,
          preview: {
            runId: 1,
            confirmed: false,
            totals,
            kind: 'new',
            firstStart: null,
            lastStart: null,
            sports: [],
            entries: [],
          } as unknown as ImportPreview,
        })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={confirmImport}
      />
    );
    for (const [kind, count] of Object.entries(totals)) {
      expect(textOf(root.root.findByProps({ id: `import-preview-${kind}` }))).toBe(String(count));
    }
    expect(confirmImport).not.toHaveBeenCalled();
    await act(async () => {
      root.root.findByProps({ id: 'import-confirm' }).props.onClick();
    });
    expect(confirmImport).toHaveBeenCalledTimes(1);
  });

  vaultIt('offers no confirm before the scan is read or once the import runs', async () => {
    for (const phase of ['scanning', 'importing', 'finished'] as const) {
      const root = await mount(
        <ImportPane
          upload={upload({ phase })}
          notice={null}
          importArchive={jest.fn()}
          stopImport={jest.fn()}
          confirmImport={jest.fn()}
        />
      );
      expect(root.root.findAll((n) => n.props.id === 'import-confirm')).toHaveLength(0);
    }
  });

  it('shows the write notice and a failed upload', async () => {
    const root = await mount(
      <ImportPane
        upload={upload({ phase: 'failed', error: 'refused' })}
        notice={'connectPage.notice.phoneLocked' as never}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    expect(textOf(root.root.findByProps({ id: 'import-notice' }))).toBe(
      'connectPage.notice.phoneLocked'
    );
    expect(textOf(root.root.findByProps({ id: 'import-status' }))).toBe(
      'connectPage.import.failed'
    );
  });

  const dropOn = async (root: ReactTestRenderer, name: string) => {
    const file = { name, size: 10 } as File;
    const target = root.root.findByProps({ id: 'import' });
    const preventDefault = jest.fn();
    await act(async () => {
      target.props.onDrop({ preventDefault, dataTransfer: { files: [file] } });
    });
    return { file, preventDefault };
  };

  it('starts the same upload for a dropped .fit file as for a chosen one', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const { file } = await dropOn(root, 'ride.fit');
    expect(importArchive).toHaveBeenCalledTimes(1);
    expect(importArchive).toHaveBeenCalledWith(file);
  });

  it('refuses a dropped file of another type with the pane notice', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const { preventDefault } = await dropOn(root, 'notes.txt');
    expect(preventDefault).toHaveBeenCalled();
    expect(importArchive).not.toHaveBeenCalled();
    expect(root.root.findAllByProps({ id: 'import-notice' }).length).toBeGreaterThan(0);
  });

  it.each(['a.zip', 'a.FIT', 'a.fit.gz', 'a.gz', 'a.gpx', 'a.tcx'])('accepts %s', (name) => {
    expect(isAcceptedFile(name)).toBe(true);
  });

  it.each(['a.txt', 'fit', ''])('refuses %s', (name) => {
    expect(isAcceptedFile(name)).toBe(false);
  });
});
