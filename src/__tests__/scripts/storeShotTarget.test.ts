/**
 * Scenario: the store flow asks a local server for each shot by name, since
 * Maestro's own screenshot is refused over 4 MB on the store AVD.
 *
 * Expected behaviour: a shot name maps to a PNG under the capture folder and
 * every other path, including one that climbs out of the folder, maps to none.
 */

import { execFileSync } from 'child_process';
import * as path from 'path';

const MODULE = path.resolve(__dirname, '../../../scripts/lib/storeShotTarget.mjs');

function target(urlPath: string | null): string | null {
  const program = `import { shotTarget } from ${JSON.stringify(MODULE)};
console.log(JSON.stringify(shotTarget(${JSON.stringify(urlPath)}, '/out')));`;
  return JSON.parse(
    execFileSync('node', ['--input-type=module', '-e', program], { encoding: 'utf8' })
  );
}

it('maps a shot name to a png under the folder', () => {
  expect(target('/shot/01-feed')).toBe('/out/01-feed.png');
  expect(target('/shot/08-recording')).toBe('/out/08-recording.png');
});

it('refuses any other path', () => {
  for (const p of ['/shot/../etc/passwd', '/shot/01-feed/x', '/shot/', '/other', '']) {
    expect(target(p)).toBeNull();
  }
});
