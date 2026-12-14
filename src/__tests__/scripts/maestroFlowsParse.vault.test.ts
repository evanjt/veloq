/**
 * Scenario: an unquoted flow value holding `'5' : '4'` is not valid YAML, because
 * a colon followed by a space opens a mapping. Maestro parses every file under
 * `.maestro` before it runs the first flow, so the whole suite stops on both
 * platforms with no flow named.
 *
 * A command Maestro does not have stops the suite the same way.
 *
 * Expected behaviour: the guard names each flow file that does not parse or
 * names an unknown command, and passes when every one is valid.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const script = resolve(__dirname, '../../../scripts/check-maestro-flows.mjs');

const GOOD = ['appId: ${APP_ID}', '---', '- launchApp', ''].join('\n');
const BAD = [
  'appId: ${APP_ID}',
  '---',
  "- evalScript: ${output.target = a.trim() == '4' ? '5' : '4'}",
  '',
].join('\n');

function writeUnder(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function runOver(flows: Record<string, string>, others: Record<string, string> = {}) {
  const fixture = mkdtempSync(join(tmpdir(), 'maestro-flows-'));
  try {
    mkdirSync(join(fixture, '.maestro/helpers'), { recursive: true });
    for (const [name, text] of Object.entries(flows)) {
      writeUnder(fixture, join('.maestro', name), text);
    }
    for (const [path, text] of Object.entries(others)) {
      writeUnder(fixture, path, text);
    }
    const result = spawnSync('node', [script, '--root', fixture], { encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

describe('the Maestro flow guard', () => {
  it('passes when every flow parses, including one in a subdirectory a flow runs', () => {
    const calls = [...GOOD.split('\n').slice(0, 3), '- runFlow: helpers/b.yaml', ''].join('\n');
    const result = runOver({ 'a.yaml': calls, 'helpers/b.yaml': GOOD });
    expect(result.status).toBe(0);
    expect(result.output).toContain('2 flow files parse');
  });

  it('names a flow whose value holds a colon and a space', () => {
    const result = runOver({ 'a.yaml': GOOD, 'broken.yaml': BAD });
    expect(result.status).toBe(1);
    expect(result.output).toContain('.maestro/broken.yaml');
    expect(result.output).not.toContain('.maestro/a.yaml');
  });

  it('names every broken flow, not only the first', () => {
    const result = runOver({ 'one.yaml': BAD, 'helpers/two.yaml': BAD, 'ok.yaml': GOOD });
    expect(result.status).toBe(1);
    expect(result.output).toContain('2 flow file(s) do not parse');
  });

  it('names a flow that uses a command Maestro does not have, nested or not', () => {
    const top = ['appId: ${APP_ID}', '---', '- launchApp', '- openNotifications', ''].join('\n');
    const nested = [
      'appId: ${APP_ID}',
      '---',
      '- repeat:',
      '    times: 2',
      '    commands:',
      '      - flingEverything',
      '',
    ].join('\n');
    const result = runOver({ 'a.yaml': GOOD, 'top.yaml': top, 'nested.yaml': nested });
    expect(result.status).toBe(1);
    expect(result.output).toContain('.maestro/top.yaml: Maestro has no command openNotifications');
    expect(result.output).toContain('.maestro/nested.yaml: Maestro has no command flingEverything');
    expect(result.output).not.toContain('.maestro/a.yaml');
  });

  it('names an Android-only command in a flow the iOS gate selects, unless an Android condition wraps it', () => {
    const flow = (tag: string, body: string[]) =>
      ['appId: ${APP_ID}', 'tags:', `  - ${tag}`, '---', ...body, ''].join('\n');
    const bare = flow('tier0', ['- toggleAirplaneMode']);
    const guarded = flow('pack-nav', [
      '- runFlow:',
      '    when:',
      '      platform: Android',
      '    commands:',
      '      - setAirplaneMode:',
      '          enabled: true',
    ]);
    const androidRun = flow('tier2', ['- toggleAirplaneMode']);
    const result = runOver({
      'bare.yaml': bare,
      'guarded.yaml': guarded,
      'android.yaml': androidRun,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('.maestro/bare.yaml: toggleAirplaneMode is Android-only');
    expect(result.output).not.toContain('.maestro/guarded.yaml');
    expect(result.output).not.toContain('.maestro/android.yaml');
  });

  it('names a flow the screenshot sweep selects that reads an env var the sweep does not pass', () => {
    const flow = (tag: string, body: string[]) =>
      ['appId: ${APP_ID}', 'tags:', `  - ${tag}`, '---', ...body, ''].join('\n');
    const reads = ['- assertVisible:', '    id: "language-${STORE_LANGUAGE}"'];
    const sweep = flow('tier4', reads);
    const byPath = flow('tier5', reads);
    const appOnly = flow('tier4', ['- assertVisible:', '    id: "${APP_ID}-screen"']);
    const result = runOver({
      'sweep.yaml': sweep,
      'by-path.yaml': byPath,
      'app-only.yaml': appOnly,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      '.maestro/sweep.yaml: reads STORE_LANGUAGE, which the screenshot sweep does not pass'
    );
    expect(result.output).not.toContain('.maestro/by-path.yaml');
    expect(result.output).not.toContain('.maestro/app-only.yaml');
  });

  it('names a helper that no flow runs and no script names, and passes one a flow runs', () => {
    const calls = [
      'appId: ${APP_ID}',
      '---',
      '- runFlow:',
      '    file: helpers/reached.yaml',
      '',
    ].join('\n');
    const result = runOver({
      'a.yaml': calls,
      'helpers/reached.yaml': GOOD,
      'helpers/orphan.yaml': GOOD,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('.maestro/helpers/orphan.yaml');
    expect(result.output).not.toContain('.maestro/helpers/reached.yaml');
    expect(result.output).not.toContain('do not parse');
  });

  it('resolves a runFlow shorthand and a script path against the caller, and counts neither as a miss', () => {
    const nested = ['appId: ${APP_ID}', '---', '- runFlow: ../helpers/shorthand.yaml', ''].join(
      '\n'
    );
    const result = runOver(
      {
        'a.yaml': GOOD,
        'nested/deep.yaml': nested,
        'helpers/shorthand.yaml': GOOD,
        'helpers/named-by-script.yaml': GOOD,
      },
      { 'scripts/run.sh': 'with-maestro.sh test .maestro/helpers/named-by-script.yaml\n' }
    );
    expect(result.status).toBe(0);
    expect(result.output).toContain('4 flow files parse');
  });

  it('names a helper a flow reaches only from the wrong directory', () => {
    const nested = ['appId: ${APP_ID}', '---', '- runFlow: helpers/wrong.yaml', ''].join('\n');
    const result = runOver({
      'a.yaml': GOOD,
      'nested/deep.yaml': nested,
      'helpers/wrong.yaml': GOOD,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('.maestro/helpers/wrong.yaml');
  });

  it('names a helper reached only through a helper that nothing runs', () => {
    const outer = ['appId: ${APP_ID}', '---', '- runFlow: inner.yaml', ''].join('\n');
    const result = runOver({
      'a.yaml': GOOD,
      'helpers/outer.yaml': outer,
      'helpers/inner.yaml': GOOD,
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('.maestro/helpers/outer.yaml');
    expect(result.output).toContain('.maestro/helpers/inner.yaml');
  });

  it('fails when there is nothing to check', () => {
    const result = runOver({});
    expect(result.status).toBe(1);
    expect(result.output).toContain('nothing was checked');
  });

  describe('packs', () => {
    const tagged = (tag: string) =>
      ['appId: ${APP_ID}', `tags: [${tag}]`, '---', '- launchApp', ''].join('\n');

    it('refuses a pack the package scripts name and no flow carries', () => {
      const result = runOver(
        { 'a.yaml': tagged('pack-x') },
        {
          'package.json':
            '{"scripts":{"a":"maestro --include-tags=pack-x","b":"maestro --include-tags=pack-y"}}',
        }
      );
      expect(result.status).toBe(1);
      expect(result.output).toContain('pack-y');
      expect(result.output).not.toContain('pack-x:');
    });

    it('refuses a pack a workflow names and no flow carries', () => {
      const result = runOver(
        { 'a.yaml': tagged('pack-x') },
        { '.github/workflows/e2e.yml': 'packs: pack-x,pack-gone\n' }
      );
      expect(result.status).toBe(1);
      expect(result.output).toContain('pack-gone');
    });

    it('passes when every named pack is carried', () => {
      const result = runOver(
        { 'a.yaml': tagged('pack-x-long') },
        { 'package.json': '{"scripts":{"a":"--include-tags=pack-x-long"}}' }
      );
      expect(result.status).toBe(0);
    });
  });
});
