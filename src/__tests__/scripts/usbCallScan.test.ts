import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { buildDex } from '../__shared__/dexFixture';

const scan = require('../../../scripts/lib/dex-usb-calls.js');

const ROOT = resolve(__dirname, '../../..');
const TRANSPORT = 'Lcom/veloq/usbwatch/UsbWatchTransport;';
const CONNECTION = 'Landroid/hardware/usb/UsbDeviceConnection;';
const dirs: string[] = [];

afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const bulk = { cls: CONNECTION, name: 'bulkTransfer' };

/** A release build must not move bytes over USB, or touch MTP, outside the one transport class. */
describe('USB host calls in a built app', () => {
  it('passes the transport class making the transfer call', () => {
    const dex = buildDex([{ name: TRANSPORT, methods: [{ name: 'send', calls: [bulk] }] }]);
    expect(scan.usbCallProblems([dex])).toEqual([]);
  });

  it('refuses a transfer call planted in another class', () => {
    const dex = buildDex([
      { name: TRANSPORT, methods: [{ name: 'send', calls: [bulk] }] },
      { name: 'Lcom/library/Probe;', methods: [{ name: 'run', calls: [bulk] }] },
    ]);
    expect(scan.usbCallProblems([dex])).toEqual([
      'com.library.Probe.run calls android.hardware.usb.UsbDeviceConnection.bulkTransfer, outside com.veloq.usbwatch.UsbWatchTransport',
    ]);
  });

  it.each([
    [CONNECTION, 'controlTransfer'],
    ['Landroid/hardware/usb/UsbRequest;', 'queue'],
    ['Landroid/mtp/MtpDevice;', 'getObjectHandles'],
  ])('refuses %s.%s outside the transport', (cls, name) => {
    const dex = buildDex([
      { name: 'Lcom/library/Probe;', methods: [{ name: 'run', calls: [{ cls, name }] }] },
    ]);
    expect(scan.usbCallProblems([dex])).toHaveLength(1);
  });

  it('passes calls that open no transfer, in any class', () => {
    const dex = buildDex([
      {
        name: 'Lcom/library/Probe;',
        methods: [
          {
            name: 'run',
            calls: [
              { cls: CONNECTION, name: 'claimInterface' },
              { cls: 'Landroid/hardware/usb/UsbManager;', name: 'getDeviceList' },
            ],
          },
        ],
      },
    ]);
    expect(scan.usbCallProblems([dex])).toEqual([]);
  });

  it('finds a call that follows a switch payload, whose width the walker must skip', () => {
    const dex = buildDex([
      {
        name: 'Lcom/library/Probe;',
        methods: [{ name: 'run', calls: [bulk], payloadFirst: true }],
      },
    ]);
    expect(scan.usbCallProblems([dex])).toHaveLength(1);
  });

  it('allows the transport through the name the build gave it, and refuses the original name', () => {
    const mapping = 'com.veloq.usbwatch.UsbWatchTransport -> a.b:\n    void send() -> a\n';
    const renamed = buildDex([{ name: 'La/b;', methods: [{ name: 'a', calls: [bulk] }] }]);
    expect(scan.usbCallProblems([renamed], { mapping })).toEqual([]);
    expect(scan.usbCallProblems([renamed])).toHaveLength(1);
  });

  it('reads every dex of an APK, and the command exits 1 naming the call', () => {
    const dir = mkdtempSync(join(tmpdir(), 'usb-scan-'));
    dirs.push(dir);
    const clean = buildDex([{ name: TRANSPORT, methods: [{ name: 'send', calls: [bulk] }] }]);
    const planted = buildDex([
      { name: 'Lcom/library/Probe;', methods: [{ name: 'run', calls: [bulk] }] },
    ]);
    const make = (name: string, second: Buffer | null) => {
      const stage = join(dir, `${name}-files`);
      execFileSync('mkdir', ['-p', stage]);
      writeFileSync(join(stage, 'classes.dex'), clean);
      const members = ['classes.dex'];
      if (second) {
        writeFileSync(join(stage, 'classes2.dex'), second);
        members.push('classes2.dex');
      }
      execFileSync('zip', ['-q', join(dir, `${name}.apk`), ...members], { cwd: stage });
      return join(dir, `${name}.apk`);
    };
    const run = (apk: string) =>
      spawnSync('node', ['scripts/build-record.js', 'usb-calls', apk], {
        cwd: ROOT,
        encoding: 'utf8',
      });
    expect(run(make('clean', null)).status).toBe(0);
    const refused = run(make('planted', planted));
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      'com.library.Probe.run calls android.hardware.usb.UsbDeviceConnection.bulkTransfer'
    );
  });
});
