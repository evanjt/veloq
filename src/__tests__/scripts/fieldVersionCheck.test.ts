/**
 * Scenario: the lift field's menu shows a version constant, because a field cannot read its
 * manifest, and the store can serve an older build than the one uploaded.
 *
 * Expected behaviour: `field.sh build` refuses a build whose manifest version differs from the
 * constant, and the constant in the repository matches the manifest.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const GARMIN = join(__dirname, '../../../watch/garmin');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'field-version-'));
  mkdirSync(join(dir, 'source'));
  cpSync(join(GARMIN, 'field.sh'), join(dir, 'field.sh'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function build(manifestVersion: string, constantVersion: string) {
  writeFileSync(
    join(dir, 'manifest.xml'),
    `<iq:manifest><iq:application id="x" type="datafield" version="${manifestVersion}"></iq:application></iq:manifest>`
  );
  writeFileSync(
    join(dir, 'source/Version.mc'),
    `module FieldVersion {\n    const VALUE = "${constantVersion}";\n}\n`
  );
  const run = spawnSync('bash', [join(dir, 'field.sh'), 'build'], {
    encoding: 'utf8',
    // A system path with no SDK on it, so a tool another suite or the host put on PATH cannot
    // make the build run past the check.
    env: {
      ...process.env,
      PATH: '/usr/bin:/bin',
      HOME: dir,
      FIELD_REAL_HOME: undefined,
      GARMIN_DEVELOPER_KEY: undefined,
    },
  });
  return { code: run.status, out: `${run.stdout}${run.stderr}` };
}

describe('field.sh build version check', () => {
  it('refuses a manifest version that differs from the constant', () => {
    const run = build('1.1.0', '1.0.0');
    expect(run.code).toBe(1);
    expect(run.out).toContain("manifest.xml version '1.1.0' differs");
  });

  it('passes the check when they match, and stops later on the missing SDK', () => {
    const run = build('1.1.0', '1.1.0');
    expect(run.out).not.toContain('differs');
    expect(run.out).toContain('no Connect IQ SDK');
  });

  it('keeps the constant in the repository equal to the manifest', () => {
    const manifest = readFileSync(join(GARMIN, 'manifest.xml'), 'utf8');
    const constant = readFileSync(join(GARMIN, 'source/Version.mc'), 'utf8');
    expect(manifest.match(/<iq:application [^>]*version="([^"]*)"/)?.[1]).toBe(
      constant.match(/const VALUE = "([^"]*)"/)?.[1]
    );
  });
});

/**
 * Scenario: an untagged function in the watch sources is compiled into the release build, and it
 * calls a helper only the test build has. The release compile fails on an undefined symbol while
 * the unit tests, which run only the test build, pass.
 *
 * Expected behaviour: no function without a `(:test)` tag in a watch source directory calls a
 * function declared in test-helpers/. A helper is reached only from a tagged function.
 */
describe('watch test helpers are reached only from test functions', () => {
  const SOURCE_DIRS = ['source', 'shared', 'live', 'test'];

  function monkeyFiles(dir: string): string[] {
    return readdirSync(join(GARMIN, dir))
      .filter((f) => f.endsWith('.mc'))
      .map((f) => join(GARMIN, dir, f));
  }

  // Each function, whether a (:test) tag sits on the line above it, and its text to the next one.
  function functionBlocks(text: string) {
    const lines = text.split('\n');
    const blocks: { name: string; tagged: boolean; body: string }[] = [];
    lines.forEach((line, i) => {
      const m = /^function (\w+)/.exec(line);
      if (!m) return;
      let end = i + 1;
      while (end < lines.length && !/^(function |\(:)/.test(lines[end])) end++;
      blocks.push({
        name: m[1],
        tagged: lines[i - 1]?.trim() === '(:test)',
        body: lines.slice(i, end).join('\n'),
      });
    });
    return blocks;
  }

  const helpers = monkeyFiles('test-helpers').flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/^function (\w+)/gm)].map((m) => m[1])
  );

  it('finds the helpers, so the check below cannot pass by seeing none', () => {
    expect(helpers).toEqual(expect.arrayContaining(['wireRow', 'liftWith']));
  });

  it('calls no helper from an untagged function in any watch source', () => {
    const found: string[] = [];
    for (const dir of SOURCE_DIRS) {
      for (const file of monkeyFiles(dir)) {
        for (const block of functionBlocks(readFileSync(file, 'utf8'))) {
          if (block.tagged) continue;
          for (const helper of helpers) {
            if (new RegExp(`(?<![.\\w])${helper}\\s*\\(`).test(block.body)) {
              found.push(`${file.slice(GARMIN.length + 1)}: ${block.name} calls ${helper}`);
            }
          }
        }
      }
    }
    expect(found).toEqual([]);
  });
});
