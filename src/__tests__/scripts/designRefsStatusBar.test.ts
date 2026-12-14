/**
 * Scenario: One UI ignores the demo broadcasts, so the clock and battery stay real while the
 * broadcast itself reports success.
 *
 * Expected behaviour: the pin reports it is ignored on that vendor and the mask step paints
 * the status bar strip of each capture one flat colour so no real clock or battery survives.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const script = path.join(__dirname, '../../../scripts/design-refs-status-bar.sh');

function stubAdb(manufacturer: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-sb-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(
    path.join(dir, 'bin/adb'),
    `#!/bin/sh
case "$*" in
  *getprop*) printf '%s\\r\\n' '${manufacturer}' ;;
  *InsetsSource*|*dumpsys*) echo 'InsetsSource id=1 type=statusBars frame=[0,0][40,8] visible=true' ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  // A lock of its own: the shared one for an unnamed handset is held by every other suite that
  // takes it, and a held lock makes the script wait past the test's timeout on a loaded runner.
  return {
    dir,
    env: {
      ...process.env,
      PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
      VELOQ_DEVICE_LOCK: path.join(dir, 'device.lock'),
    },
  };
}

describe('design reference status bar', () => {
  it('reports a pin One UI ignores', () => {
    const { env } = stubAdb('samsung');
    const r = spawnSync('sh', [script, 'pin'], { env, encoding: 'utf8' });
    expect(r.status).toBe(3);
  });

  it('reports a held pin', () => {
    const { env } = stubAdb('Google');
    const r = spawnSync('sh', [script, 'pin'], { env, encoding: 'utf8' });
    expect(r.status).toBe(0);
  });

  vaultIt('paints the strip of every capture flat and leaves the page below alone', () => {
    const { dir, env } = stubAdb('Google');
    const shots = path.join(dir, 'shots/light');
    fs.mkdirSync(shots, { recursive: true });
    const png = path.join(shots, 'feed-1.png');
    const make = spawnSync('convert', [
      '-size',
      '40x40',
      'xc:rgb(10,20,30)',
      '-fill',
      'white',
      '-draw',
      'rectangle 2,2 20,6',
      '-fill',
      'rgb(200,0,0)',
      '-draw',
      'rectangle 0,20 40,40',
      png,
    ]);
    expect(make.status).toBe(0);
    const r = spawnSync('sh', [script, 'mask', path.join(dir, 'shots')], { env, encoding: 'utf8' });
    expect(r.status).toBe(0);
    const px = (x: number, y: number) =>
      spawnSync('convert', [png, '-format', `%[pixel:p{${x},${y}}]`, 'info:'], { encoding: 'utf8' })
        .stdout;
    expect(px(5, 4)).toBe(px(30, 4));
    expect(px(5, 30)).toBe('srgb(200,0,0)');
  });
});
