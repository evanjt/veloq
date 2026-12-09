/**
 * Scenario: the debug unlock needs five taps on the version line.
 * Expected behaviour: the helper sends five separate taps. A single tap
 * command with `repeat` delivers one tap in a Maestro session, so the switch
 * never appears.
 */
import fs from 'fs';
import path from 'path';

const helper = path.resolve(__dirname, '../../../.maestro/helpers/unlock-debug.yaml');

describe('unlock-debug helper', () => {
  it('taps the version line five times as separate commands', () => {
    const body = fs.readFileSync(helper, 'utf8');
    const taps = body.match(/^- tapOn:\n\s+id: "settings-version-text"/gm) ?? [];
    expect(taps).toHaveLength(5);
    expect(body).not.toMatch(/^\s+repeat:/m);
  });
});
