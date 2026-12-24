/**
 * Scenario: the host supplies the Connect page's code on every visit, so the live page is built
 * from a release and read back each day against the hashes its build wrote.
 *
 * Expected behaviour: the source is the newest release tag that holds the page, a named commit
 * when a manual run gives one, and a main commit while no tag holds it. The comparison fails on
 * one changed byte, one extra script tag and one missing file, and passes on an exact match.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { loadWorkflow, scriptsOf } from '../__shared__/workflow';

const MODULE = resolve(__dirname, '../../../scripts/lib/connectRelease.mjs');

/** The module is an ES module, which Jest does not load, so it runs in a node process. */
function inNode<T>(body: string, input: unknown): T {
  const program = `import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import * as m from ${JSON.stringify(MODULE)};
const input = JSON.parse(process.argv[1]);
const out = await (async () => (${body}))();
process.stdout.write(JSON.stringify(out));`;
  const out = execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    program,
    JSON.stringify(input),
  ]);
  return JSON.parse(out.toString());
}

function pickConnectSource(input: {
  tags: string[];
  holding: string[];
  override?: string;
  fallback: string;
}): { ref: string; kind: string } {
  return inNode(
    'm.pickConnectSource({ tags: input.tags, hasConnect: (t) => input.holding.includes(t), override: input.override, fallback: input.fallback })',
    input
  );
}

function pickKeptSource(input: {
  runs: string[];
  sources: Record<string, string | null>;
  fallback: string;
}): { ref: string; kind: string } {
  return inNode(
    'm.pickKeptSource({ runs: input.runs, readSource: async (id) => input.sources[id] ?? null, fallback: input.fallback })',
    input
  );
}

function compareLivePage(
  manifest: Record<string, string>,
  live: Record<string, string>
): Promise<string[]> {
  return Promise.resolve(
    inNode(
      `m.compareLivePage({
        manifest: input.manifest,
        fetchBytes: async (p) => (p in input.live ? Buffer.from(input.live[p]) : null),
        sha256: (b) => createHash('sha256').update(b).digest('hex'),
        referencedPaths: (p, b) => m.localReferences(b.toString('utf8'), p),
      })`,
      { manifest, live }
    )
  );
}

describe('pickConnectSource', () => {
  const tags = ['0.4.1', '0.5.0', '0.5.1', 'v0.4.0', 'nightly', '0.10.0'];

  it('builds from the newest tag that holds the page, not the newest tag', () => {
    const pick = pickConnectSource({
      tags,
      holding: ['0.5.0', '0.5.1'],
      fallback: 'abc123',
    });
    expect(pick).toEqual({ ref: '0.5.1', kind: 'tag' });
  });

  it('orders tags by number, so 0.10.0 is newer than 0.5.1', () => {
    expect(pickConnectSource({ tags, holding: tags, fallback: 'abc123' }).ref).toBe('0.10.0');
  });

  it('falls back to the given main commit while no tag holds the page', () => {
    const pick = pickConnectSource({ tags, holding: [], fallback: 'abc123' });
    expect(pick).toEqual({ ref: 'abc123', kind: 'fallback' });
  });

  it('builds from the commit a manual run names', () => {
    const pick = pickConnectSource({
      tags,
      holding: tags,
      override: 'def456',
      fallback: 'abc123',
    });
    expect(pick).toEqual({ ref: 'def456', kind: 'commit' });
  });
});

describe('compareLivePage', () => {
  const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
  const page = '<html><script src="app.js"></script></html>';
  const files: Record<string, string> = { 'index.html': page, 'app.js': 'run()', 'sw.js': 'sw()' };
  const manifest = Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, sha256(Buffer.from(text))])
  );
  const check = (live: Record<string, string>) => compareLivePage(manifest, live);

  it('passes an exact match', async () => {
    expect(await check(files)).toEqual([]);
  });

  it('fails one changed byte', async () => {
    expect(await check({ ...files, 'app.js': 'run() ' })).toEqual([
      'app.js differs from its build',
    ]);
  });

  it('fails a missing file', async () => {
    const { 'sw.js': _gone, ...live } = files;
    expect(await check(live)).toEqual(['sw.js is missing from the live page']);
  });

  it('fails an extra script tag, which changes the page too', async () => {
    const live = {
      ...files,
      'index.html': page.replace(
        '</html>',
        '<script src="https://x.example/a.js"></script></html>'
      ),
    };
    expect(await check(live)).toEqual(['index.html differs from its build']);
  });

  it('fails a page that names a local file the manifest does not list', async () => {
    const withExtra = '<html><script src="app.js"></script><script src="extra.js"></script></html>';
    const hashed = { ...manifest, 'index.html': sha256(Buffer.from(withExtra)) };
    const problems = await compareLivePage(hashed, { ...files, 'index.html': withExtra });
    expect(problems).toEqual(['index.html names extra.js, which is not in the manifest']);
  });

  it('ignores a link that leaves the connect folder, such as the shared icon', async () => {
    const iconPage =
      '<html><link rel="icon" href="../icon.png" /><script src="app.js"></script></html>';
    const hashed = { ...manifest, 'index.html': sha256(Buffer.from(iconPage)) };
    expect(await compareLivePage(hashed, { ...files, 'index.html': iconPage })).toEqual([]);
  });

  it('resolves a reference against the page folder, so a versioned copy is checked', async () => {
    const deep = '<html><link href="../../icon.png" /><script src="../app.js"></script></html>';
    const deepManifest = { ...manifest, 'v2/index.html': sha256(Buffer.from(deep)) };
    const live = { ...files, 'v2/index.html': deep };
    expect(await compareLivePage(deepManifest, live)).toEqual([]);
    const bad = deep.replace('../app.js', '../gone.js');
    const badManifest = { ...manifest, 'v2/index.html': sha256(Buffer.from(bad)) };
    expect(await compareLivePage(badManifest, { ...files, 'v2/index.html': bad })).toEqual([
      'v2/index.html names gone.js, which is not in the manifest',
    ]);
  });
});

describe('pickKeptSource', () => {
  it('takes the newest recent deploy that kept a source', () => {
    expect(
      pickKeptSource({
        runs: ['3', '2', '1'],
        sources: { '3': null, '2': 'abc', '1': 'old' },
        fallback: 'main',
      })
    ).toEqual({ ref: 'abc', kind: 'previous' });
  });

  it('builds from the fallback when no recent deploy has a manifest', () => {
    expect(
      pickKeptSource({ runs: ['3', '2'], sources: { '3': null, '2': '  ' }, fallback: 'main' })
    ).toEqual({ ref: 'main', kind: 'fallback' });
  });

  it('builds from the fallback when there is no recent deploy', () => {
    expect(pickKeptSource({ runs: [], sources: {}, fallback: 'main' })).toEqual({
      ref: 'main',
      kind: 'fallback',
    });
  });
});

describe('deploy-website workflow', () => {
  const workflow = loadWorkflow('deploy-website');

  it('builds the connect page from the resolved release source, not the working tree', () => {
    const connect = workflow.jobs['connect-build'];
    const checkout = (connect.steps ?? []).find((step) =>
      step.uses?.startsWith('actions/checkout')
    );
    expect(String(checkout?.with?.ref)).toContain('needs.connect-source.outputs.ref');
    expect(connect.needs).toEqual(expect.arrayContaining(['connect-source']));
  });

  it('reads the main gates in a job of its own before the page is built', () => {
    const source = workflow.jobs['connect-source'];
    expect(scriptsOf(source).join('\n')).toContain('check-main-gates.mjs');
  });

  it('uploads hidden files, so the published site keeps /.well-known/security.txt', () => {
    const upload = (workflow.jobs.publish.steps ?? []).find((step) =>
      step.uses?.startsWith('actions/upload-pages-artifact')
    );
    expect(String(upload?.with?.['include-hidden-files'])).toBe('true');
  });

  it('hands the docs over with hidden files, so /.well-known/security.txt survives', () => {
    const upload = (workflow.jobs.docs.steps ?? []).find(
      (step) => step.uses?.startsWith('actions/upload-artifact') && step.with?.name === 'docs-site'
    );
    expect(String(upload?.with?.['include-hidden-files'])).toBe('true');
  });

  it('keeps a page without needing the last deploy to hold a manifest', () => {
    const steps = workflow.jobs['connect-source'].steps ?? [];
    const kept = steps.find((step) => step.id === 'previous');
    expect(kept?.run).toContain('keep-connect-source.mjs');
    expect(kept?.run).not.toContain('--limit 1');
  });
});

describe.each(['check-live-connect', 'live-fence'])('%s workflow', (name) => {
  const steps = Object.values(loadWorkflow(name).jobs).flatMap((job) => job.steps ?? []);

  it('reads the live site on every scheduled run, whatever an earlier run recorded', () => {
    for (const step of steps) {
      expect(step.if ?? '').not.toMatch(/cache-matched-key|\.outcome/);
      expect(step.uses ?? '').not.toMatch(/^actions\/cache/);
    }
  });

  it('checks the scripts out unconditionally', () => {
    const checkout = steps.find((step) => step.uses?.startsWith('actions/checkout'));
    expect(checkout?.if).toBeUndefined();
  });
});
