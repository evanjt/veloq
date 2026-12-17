/**
 * Scenario: the connect page is built from web/connect/ and docs/connect/ is
 * not tracked, so a deploy that uploads docs/ without building publishes a
 * site with no page.
 *
 * Expected behaviour: the deploy installs, builds the page and checks it before
 * it uploads, and runs for a change to anything the build reads.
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
  'scripts/build-connect-page.mjs',
  'scripts/check-connect-page-local.mjs',
  'scripts/lib/indexedSources.mjs',
  'scripts/lib/kitSheet.mjs',
  'scripts/lib/woff2.mjs',
  'src/i18n/locales/en-AU.json',
  'src/shared/format/format.ts',
  'src/features/maps/assets/maplibreRenderer.generated.ts',
  'modules/veloqrs/src/index.ts',
  'modules/veloqrs/assets/basemap/renderer/LICENSE.txt',
  'assets/fonts/Manrope-Regular.ttf',
];

type Step = { name?: string; uses?: string; run?: string };
type Workflow = {
  on: { push: { paths: string[] } };
  jobs: { deploy: { steps: Step[] } };
};

const workflow = yaml.load(
  readFileSync(join(ROOT, '.github/workflows/deploy-website.yml'), 'utf8')
) as Workflow;
const steps = workflow.jobs.deploy.steps;
const at = (match: (step: Step) => boolean) => steps.findIndex(match);

describe('deploy website workflow', () => {
  const install = at((step) => (step.uses ?? '').includes('npm-ci'));
  const build = at((step) => step.run === 'npm run build:connect');
  const check = at((step) => step.run === 'npm run check:connect-page-local');
  const upload = at((step) => (step.uses ?? '').startsWith('actions/upload-pages-artifact'));

  it('installs, builds and checks the page, in that order, before it uploads', () => {
    expect(install).toBeGreaterThanOrEqual(0);
    expect(build).toBeGreaterThan(install);
    expect(check).toBeGreaterThan(build);
    expect(upload).toBeGreaterThan(check);
  });

  it('runs for every file the build reads', () => {
    expect(workflow.on.push.paths).toEqual(
      expect.arrayContaining([
        'docs/**',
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
});
