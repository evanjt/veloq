/**
 * Scenario: the debug unlock needs five taps on the version line.
 * Expected behaviour: the helper sends five separate taps. A single tap
 * command with `repeat` delivers one tap in a Maestro session, so the switch
 * never appears.
 */
import fs from 'fs';
import path from 'path';

const maestro = path.resolve(__dirname, '../../../.maestro');
const helper = path.resolve(maestro, 'helpers/unlock-debug.yaml');
const developerLinks = path.resolve(maestro, 'helpers/unlock-developer-links.yaml');
const underPointSetup = path.resolve(maestro, 'measure/under-point-setup.yaml');

const repeatedVersionTap = /id: "settings-version-text"\n\s+repeat:/;

describe('unlock-debug helper', () => {
  it('taps the version line five times as separate commands', () => {
    const body = fs.readFileSync(helper, 'utf8');
    const taps = body.match(/^- tapOn:\n\s+id: "settings-version-text"/gm) ?? [];
    expect(taps).toHaveLength(5);
    expect(body).not.toMatch(/^\s+repeat:/m);
  });
});

describe('developer-links helper', () => {
  it('reaches the switch through unlock-debug-retry, never a repeated version tap', () => {
    const body = fs.readFileSync(developerLinks, 'utf8');
    expect(body).toMatch(/^- runFlow:\n\s+file: unlock-debug-retry\.yaml$/m);
    expect(body).not.toMatch(repeatedVersionTap);
  });
});

describe('under-point setup', () => {
  it('asks for a lost unlock through unlock-debug-retry, never a repeated version tap', () => {
    const body = fs.readFileSync(underPointSetup, 'utf8');
    expect(body).toMatch(/^\s+file: \.\.\/helpers\/unlock-debug-retry\.yaml$/m);
    expect(body).not.toMatch(repeatedVersionTap);
  });
});
