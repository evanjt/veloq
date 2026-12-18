/**
 * Scenario: the site is built into site/dist/, which is not tracked: the docs from their own
 * package, the hand-written pages and the connect page from web/connect/. A deploy that uploads
 * without building publishes nothing, and one that builds without the site's own install fails.
 *
 * Expected behaviour: the deploy installs both packages, builds the site and checks the connect
 * page before it uploads site/dist/, and runs for a change to anything the build reads.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const yaml = require('js-yaml') as { load: (source: string) => unknown };
const picomatch = require('picomatch') as {
  isMatch: (input: string, patterns: string | string[], options?: { dot?: boolean }) => boolean;
};

/**
 * Every file the deploy reads: the two local scripts the steps run and what they import, the
 * package scripts that name them, and the app source, locales, map assets and fonts the page's
 * bundle takes from outside web/connect.
 */
const DEPLOY_INPUTS = [
  'package.json',
  'site/build.mjs',
  'site/package-lock.json',
  'site/static/index.html',
  'site/src/content/docs/index.md',
  'scripts/lib/woff2.mjs',
  'web/connect/tokens.generated.css',
  'scripts/build-connect-page.mjs',
  'scripts/build-site-versions.ts',
  'scripts/check-connect-page-local.mjs',
  'scripts/lib/indexedSources.mjs',
  'scripts/lib/docsVersions.ts',
  'scripts/lib/kitSheet.mjs',
  'scripts/lib/woff2.mjs',
  'src/i18n/locales/en-AU.json',
  'src/shared/format/format.ts',
  'src/features/maps/assets/maplibreRenderer.generated.ts',
  'modules/veloqrs/src/index.ts',
  'modules/veloqrs/assets/basemap/renderer/LICENSE.txt',
  'assets/fonts/Manrope-Regular.ttf',
];

type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type Workflow = {
  on: { push: { paths: string[]; tags?: string[] } };
  jobs: { deploy: { steps: Step[] } };
};

const workflow = yaml.load(
  readFileSync(join(ROOT, '.github/workflows/deploy-website.yml'), 'utf8')
) as Workflow;
const steps = workflow.jobs.deploy.steps;
const at = (match: (step: Step) => boolean) => steps.findIndex(match);

describe('deploy website workflow', () => {
  const install = at((step) => (step.uses ?? '').includes('npm-ci'));
  const siteInstall = at((step) => step.run === 'npm ci --prefix site');
  const build = at((step) => step.run === 'npm run build:site');
  const check = at((step) => step.run === 'npm run check:connect-page-local');
  const upload = at((step) => (step.uses ?? '').startsWith('actions/upload-pages-artifact'));

  it('installs both packages, builds the site and checks the page, in that order, before it uploads', () => {
    expect(install).toBeGreaterThanOrEqual(0);
    expect(siteInstall).toBeGreaterThan(install);
    expect(build).toBeGreaterThan(siteInstall);
    expect(check).toBeGreaterThan(build);
    expect(upload).toBeGreaterThan(check);
  });

  it('uploads the built site', () => {
    expect(steps[upload]?.with?.path).toBe('site/dist');
  });

  it('runs for every file the build reads', () => {
    expect(workflow.on.push.paths).toEqual(
      expect.arrayContaining([
        'site/**',
        'web/connect/**',
        'package-lock.json',
        'scripts/build-connect-page.mjs',
      ])
    );
  });

  it('names every input of the deploy, and each one exists', () => {
    const triggers = workflow.on.push.paths;
    const uncovered = DEPLOY_INPUTS.filter(
      (input) => !picomatch.isMatch(input, triggers, { dot: true })
    );
    const missing = DEPLOY_INPUTS.filter((input) => !existsSync(join(ROOT, input)));

    expect(uncovered).toEqual([]);
    expect(missing).toEqual([]);
  });

  it('points each versioned page at its released version before it uploads', () => {
    const versions = at((step) => step.run === 'npm run build:site-versions');
    expect(versions).toBeGreaterThan(install);
    expect(upload).toBeGreaterThan(versions);
  });

  it("keeps main's docs for review before the released ones replace them", () => {
    const review = at((step) => step.with?.name === 'docs-preview');
    expect(review).toBeGreaterThan(build);
    expect(steps[review]?.with?.path).toBe('site/dist/docs');
    expect(at((step) => step.run === 'npm run build:site-versions')).toBeGreaterThan(review);
  });

  it('redeploys main with every tag when a release is tagged', () => {
    const release = yaml.load(
      readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8')
    ) as Workflow;
    expect(release.on.push.tags?.length).toBeGreaterThan(0);
    expect(workflow.on.push.tags).toEqual(release.on.push.tags);
    const checkout = steps[at((step) => (step.uses ?? '').startsWith('actions/checkout'))];
    expect(checkout.with?.['fetch-depth']).toBe(0);
    expect(String(checkout.with?.ref)).toMatch(
      /github\.ref_type == 'tag' && github\.event\.repository\.default_branch/
    );
  });
});
