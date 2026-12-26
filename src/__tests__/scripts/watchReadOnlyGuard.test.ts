/**
 * Scenario: a USB watch client must only read. A write path, a forced claim, a
 * ninth command or a function that sends caller bytes could delete or change
 * files on an athlete's watch.
 *
 * Expected behaviour: each planted violation is refused with its file and line,
 * and a correct read-only module passes.
 */

import { join } from 'node:path';

import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-watch-read-only.mjs');
const MAIN = 'modules/veloq-usb-watch/android/src/main/java/fit/veloq/watch';
const TRANSPORT = `${MAIN}/UsbWatchTransport.kt`;
const READER = `${MAIN}/WatchReader.kt`;

const CODES = ['0x1001', '0x1002', '0x1003', '0x1004', '0x1007', '0x1008', '0x1009', '0x9805'];

const transport = (body = 'connection.bulkTransfer(endpoint, bytes, bytes.size, 5000)') =>
  `class UsbWatchTransport {\n  fun read() {\n    ${body}\n  }\n}\n`;

const reader = (extra = '', codes: string[] = CODES) =>
  `class WatchReader {\n${codes.map((c, i) => `  private const val CMD_${i} = ${c}`).join('\n')}\n${extra}}\n`;

function run(files: Record<string, string>) {
  const root = writeTree(
    { [TRANSPORT]: transport(), [READER]: reader(), ...files },
    { prefix: 'watch-read-only-' }
  );
  return runScript(SCRIPT, ['--root', root]);
}

afterAll(removeTrees);

describe('the watch read-only guard', () => {
  it('passes a read-only module', () => {
    expect(run({}).status).toBe(0);
  });

  it('passes a tree with no watch module', () => {
    const root = writeTree({ 'modules/other/android/src/main/A.kt': 'class A\n' });
    expect(runScript(SCRIPT, ['--root', root]).status).toBe(0);
  });

  it.each(['bulkTransfer', 'controlTransfer', 'UsbRequest', 'claimInterface', 'setConfiguration'])(
    'refuses %s outside the transport file, naming file and line',
    (call) => {
      const result = run({
        [`${MAIN}/Other.kt`]: `class Other {\n  fun f() { x.${call}(1) }\n}\n`,
      });
      expect(result.status).toBe(1);
      expect(result.output).toContain(`${MAIN}/Other.kt:2`);
      expect(result.output).toContain(call);
    }
  );

  it('refuses a USB call in a Java file', () => {
    const result = run({
      [`${MAIN}/Other.java`]: 'class Other {\n  void f() { c.controlTransfer(1); }\n}\n',
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('Other.java:2');
  });

  it('refuses a forced claim even in the transport file', () => {
    const result = run({ [TRANSPORT]: transport('connection.claimInterface(iface, true)') });
    expect(result.status).toBe(1);
    expect(result.output).toContain('UsbWatchTransport.kt:3');
  });

  it('passes an unforced claim in the transport file', () => {
    expect(run({ [TRANSPORT]: transport('connection.claimInterface(iface, false)') }).status).toBe(
      0
    );
  });

  it('refuses android.mtp anywhere', () => {
    const result = run({ 'src/Elsewhere.kt': 'import android.mtp.MtpDevice\n' });
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/Elsewhere.kt:1');
  });

  it('refuses a ninth command constant', () => {
    const result = run({ [READER]: reader('', [...CODES, '0x1010']) });
    expect(result.status).toBe(1);
    expect(result.output).toContain('0x1010');
  });

  it('refuses a decimal literal, which is not an operation code on the wire', () => {
    const result = run({ [READER]: reader('', [...CODES, '9805']) });
    expect(result.status).toBe(1);
    expect(result.output).toContain('9805');
  });

  it('refuses a second 0xFFFFFFFF', () => {
    const result = run({ [READER]: reader('  val a = 0xFFFFFFFF\n  val b = 0xFFFFFFFF\n') });
    expect(result.status).toBe(1);
    expect(result.output).toContain('WatchReader.kt');
  });

  it('passes one 0xFFFFFFFF as the root folder', () => {
    expect(run({ [READER]: reader('  val root = 0xFFFFFFFF\n') }).status).toBe(0);
  });

  it.each([
    ['a byte array', 'fun send(bytes: ByteArray) {}'],
    ['a command number', 'fun run(command: Int) {}'],
  ])('refuses a public reader function taking %s', (_, fn) => {
    const result = run({ [READER]: reader(`  ${fn}\n`) });
    expect(result.status).toBe(1);
    expect(result.output).toContain('WatchReader.kt');
  });

  it('passes a private reader function taking bytes', () => {
    expect(run({ [READER]: reader('  private fun frame(bytes: ByteArray) {}\n') }).status).toBe(0);
  });

  it('ignores a call named only in a comment', () => {
    expect(
      run({ [`${MAIN}/Notes.kt`]: '// never call bulkTransfer here\nclass Notes\n' }).status
    ).toBe(0);
  });

  it('ignores a JVM test source', () => {
    const test = 'modules/veloq-usb-watch/android/src/test/java/Fake.kt';
    expect(run({ [test]: 'class Fake { fun f() { c.bulkTransfer() } }\n' }).status).toBe(0);
  });
});
