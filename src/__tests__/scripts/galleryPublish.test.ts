/**
 * Scenario: a finished gallery run replaces the served folder only when asked, and only when that
 * folder is missing, empty or holds a gallery sheet from an earlier run. A local folder is replaced
 * by a swap: the run is written beside it first, so a run that fails leaves the previous one served.
 *
 * Expected behaviour: without the flag there is no plan; with it and no configured target there
 * is a refusal; a relative target is refused; a folder holding anything else is refused and left
 * as it is; otherwise the plan names the target, and publishing writes only the new run into it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  parseTargetListing,
  publishFlagRefusal,
  publishPlan,
  publishRun,
  replaceLocalFolder,
  runsToRemove,
  type PublishTarget,
  type TargetState,
} from '../../../scripts/lib/galleryPublish';

const env = {
  VELOQ_GALLERY_PUBLISH_TO: 'host.example:/srv/gallery/latest',
  VELOQ_GALLERY_PUBLISH_URL: 'http://198.51.100.7:8080/',
};

const missing = (): TargetState => ({ kind: 'missing' });

/** A served folder in a new temporary directory, holding the given files. */
function servedFolder(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-publish-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

/** A new temporary parent folder, and the served folder `latest` inside it. */
function parentFolder(): { parent: string; latest: string } {
  const parent = mkdtempSync(join(tmpdir(), 'gallery-swap-'));
  return { parent, latest: join(parent, 'latest') };
}

const sheet = (run: string): string => `<!doctype html><html><head><title>Gallery ${run}</title>`;

/** A fill that writes one run's sheet and image into the folder it is given. */
function writeRun(run: string): (dir: string) => void {
  return (dir) => {
    writeFileSync(join(dir, 'index.html'), sheet(run));
    writeFileSync(join(dir, `${run}.png`), 'png');
  };
}

const publishedRun = { path: '/srv/gallery/latest', url: 'http://198.51.100.7:8080/' };

describe('publishPlan', () => {
  it('plans nothing without the flag, whatever is configured', () => {
    expect(publishPlan(false, env, missing)).toBeNull();
  });

  it('refuses when the target or address is missing', () => {
    expect(publishPlan(true, {}, missing)).toHaveProperty('refusal');
    expect(
      publishPlan(true, { VELOQ_GALLERY_PUBLISH_TO: env.VELOQ_GALLERY_PUBLISH_TO }, missing)
    ).toHaveProperty('refusal');
  });

  it('names the served folder the run replaces, and its address', () => {
    expect(publishPlan(true, env, missing)).toEqual({
      target: {
        host: 'host.example',
        path: '/srv/gallery/latest',
        url: 'http://198.51.100.7:8080/',
      },
    });
  });

  it('refuses a target that is not an absolute path', () => {
    for (const to of ['gallery/latest', './latest', 'host.example:latest']) {
      expect(publishPlan(true, { ...env, VELOQ_GALLERY_PUBLISH_TO: to }, missing)).toHaveProperty(
        'refusal'
      );
    }
  });

  it('refuses the filesystem root', () => {
    expect(publishPlan(true, { ...env, VELOQ_GALLERY_PUBLISH_TO: '/' }, missing)).toHaveProperty(
      'refusal'
    );
  });

  it('replaces a missing folder, an empty one and one holding an earlier sheet', () => {
    const absent = join(servedFolder(), 'latest');
    const empty = servedFolder();
    const earlier = servedFolder({
      'index.html': sheet('2026-12-10T08-00-00-000Z'),
      'a.png': 'png',
    });
    for (const to of [absent, empty, earlier]) {
      expect(publishPlan(true, { ...env, VELOQ_GALLERY_PUBLISH_TO: to }, undefined)).toMatchObject({
        target: { path: to },
      });
    }
  });

  it('refuses a folder holding files and no index.html, and leaves the file in place', () => {
    const dir = servedFolder({ 'notes.txt': 'not ours' });
    const plan = publishPlan(true, { ...env, VELOQ_GALLERY_PUBLISH_TO: dir }, undefined);
    expect(plan).toEqual({ refusal: expect.stringContaining(dir) });
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
  });

  it('refuses a folder whose index.html is not a gallery sheet', () => {
    const dir = servedFolder({
      'index.html': '<!doctype html><title>Holiday photos</title>',
      'a.png': 'png',
    });
    expect(publishPlan(true, { ...env, VELOQ_GALLERY_PUBLISH_TO: dir }, undefined)).toHaveProperty(
      'refusal'
    );
  });

  it('decides a host target from the listing read over ssh', () => {
    const inspect = jest.fn((): TargetState => ({
      kind: 'folder',
      entries: ['notes.txt'],
      title: undefined,
    }));
    const plan = publishPlan(true, env, inspect);
    expect(inspect).toHaveBeenCalledWith({
      host: 'host.example',
      path: '/srv/gallery/latest',
      url: 'http://198.51.100.7:8080/',
    });
    expect(plan).toEqual({ refusal: expect.stringContaining('/srv/gallery/latest') });
  });
});

describe('publishFlagRefusal', () => {
  it('refuses --publish with --out, since a published run has one home', () => {
    expect(publishFlagRefusal(true, 'gallery')).not.toBeNull();
  });

  it('allows --publish alone, and --out alone', () => {
    expect(publishFlagRefusal(true, undefined)).toBeNull();
    expect(publishFlagRefusal(false, 'gallery')).toBeNull();
  });
});

describe('replaceLocalFolder', () => {
  it('leaves only the latest run in the folder, with no staging folder beside it', () => {
    const { parent, latest } = parentFolder();
    replaceLocalFolder(latest, writeRun('run-a'));
    replaceLocalFolder(latest, writeRun('run-b'));
    expect(readdirSync(latest).sort()).toEqual(['index.html', 'run-b.png']);
    expect(readdirSync(parent)).toEqual(['latest']);
  });

  it('keeps the previous run served when filling the new one fails', () => {
    const { parent, latest } = parentFolder();
    replaceLocalFolder(latest, writeRun('run-a'));
    expect(() =>
      replaceLocalFolder(latest, () => {
        throw new Error('pull failed');
      })
    ).toThrow('pull failed');
    expect(readdirSync(latest).sort()).toEqual(['index.html', 'run-a.png']);
    expect(readdirSync(parent)).toEqual(['latest']);
  });

  it('creates the folder when there is none, and leaves none when filling fails', () => {
    const { parent, latest } = parentFolder();
    expect(() =>
      replaceLocalFolder(latest, () => {
        throw new Error('pull failed');
      })
    ).toThrow('pull failed');
    expect(readdirSync(parent)).toEqual([]);
  });

  it('fills a folder beside the target and writes nothing else', () => {
    const { parent, latest } = parentFolder();
    const filledIn: string[] = [];
    replaceLocalFolder(latest, (dir) => {
      filledIn.push(dirname(dir));
      writeRun('run-a')(dir);
    });
    expect(filledIn).toEqual([parent]);
    expect(readdirSync(parent)).toEqual(['latest']);
  });

  it('clears a staging or previous folder a killed run left behind', () => {
    const { parent, latest } = parentFolder();
    replaceLocalFolder(latest, writeRun('run-a'));
    mkdirSync(`${latest}.next`);
    writeFileSync(join(`${latest}.next`, 'stale.png'), 'stale');
    mkdirSync(`${latest}.prev`);
    writeFileSync(join(`${latest}.prev`, 'stale.png'), 'stale');
    replaceLocalFolder(latest, writeRun('run-b'));
    expect(readdirSync(parent)).toEqual(['latest']);
    expect(readdirSync(latest).sort()).toEqual(['index.html', 'run-b.png']);
  });
});

describe('publishRun', () => {
  it('swaps a local folder in place', () => {
    const { parent, latest } = parentFolder();
    publishRun({ path: latest, url: publishedRun.url }, writeRun('run-a'));
    expect(readdirSync(latest).sort()).toEqual(['index.html', 'run-a.png']);
    expect(readdirSync(parent)).toEqual(['latest']);
  });

  it('fills a host target in a temporary local folder, sends it, then removes that folder', () => {
    const seen: { from: string; files: string[] }[] = [];
    const send = jest.fn((from: string, _target: PublishTarget) => {
      seen.push({ from, files: readdirSync(from).sort() });
    });
    const target: PublishTarget = { host: 'host.example', path: '/srv/gallery/latest', url: '' };
    publishRun(target, writeRun('run-a'), send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(seen[0]?.files).toEqual(['index.html', 'run-a.png']);
    expect(existsSync(seen[0]?.from ?? '')).toBe(false);
  });

  it('sends nothing to a host when filling fails, and removes the temporary folder', () => {
    const send = jest.fn();
    const target: PublishTarget = { host: 'host.example', path: '/srv/gallery/latest', url: '' };
    expect(() =>
      publishRun(
        target,
        () => {
          throw new Error('pull failed');
        },
        send
      )
    ).toThrow('pull failed');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('runsToRemove', () => {
  it('lists the run just pulled and every earlier run, and skips names that are not a run folder', () => {
    expect(
      runsToRemove(
        ['2026-12-10T08-00-00-000Z', '../escape', '', 'two words'],
        '2026-12-11T09-00-00-000Z'
      )
    ).toEqual(['2026-12-10T08-00-00-000Z', '2026-12-11T09-00-00-000Z']);
  });
});

describe('parseTargetListing', () => {
  it('reads a missing or non-folder target', () => {
    expect(parseTargetListing('missing\n')).toEqual({ kind: 'missing' });
    expect(parseTargetListing('file\n')).toEqual({ kind: 'file' });
  });

  it('reads the entries of a folder and the title of its index.html', () => {
    expect(
      parseTargetListing('folder\na.png\nindex.html\ntitle Gallery 2026-12-10T08-00-00-000Z\n')
    ).toEqual({
      kind: 'folder',
      entries: ['a.png', 'index.html'],
      title: 'Gallery 2026-12-10T08-00-00-000Z',
    });
    expect(parseTargetListing('folder\ntitle \n')).toEqual({
      kind: 'folder',
      entries: [],
      title: undefined,
    });
  });

  it('fails on output without the listing it expects, so a failed read refuses', () => {
    expect(() => parseTargetListing('')).toThrow();
    expect(() => parseTargetListing('folder\na.png\n')).toThrow();
  });
});
