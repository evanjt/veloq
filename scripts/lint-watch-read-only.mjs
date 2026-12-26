#!/usr/bin/env node
// A watch on the cable is read, never written. Its client sends eight commands, each a
// read, and one file touches the USB connection. This refuses, in any Kotlin or Java the
// app builds (JVM test sources are not built into it):
//   - `bulkTransfer`, `controlTransfer`, `UsbRequest`, `claimInterface` or
//     `setConfiguration` outside the one transport file
//   - `claimInterface` with force, which can take the watch from another owner
//   - `android.mtp`, whose framework client can write to a watch
//   - a command constant in the reader that is not one of the eight, or a second
//     `0xFFFFFFFF` (the root folder), which on a delete command means everything
//   - a public reader function that takes a command number or bytes to send
// The transport and reader files are found by name, so a tree with no watch module passes.
//
// Usage: node scripts/lint-watch-read-only.mjs [--root DIR]

import { guardRoot } from './lib/guardArgs.mjs';
import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';

const root = guardRoot(import.meta.url);

const TRANSPORT_FILE = /(^|\/)modules\/veloq-usb-watch\/.*\/UsbWatchTransport\.(kt|java)$/;
const READER_FILE = /(^|\/)modules\/veloq-usb-watch\/.*\/WatchReader\.(kt|java)$/;
const TEST_SOURCE = /\/src\/(test|androidTest)\//;

// MTP operation codes are hex on the wire, so a decimal literal is never one of them.
const COMMANDS = new Set([0x1001, 0x1002, 0x1003, 0x1004, 0x1007, 0x1008, 0x1009, 0x9805]);
const USB_CALL = /\b(bulkTransfer|controlTransfer|UsbRequest|claimInterface|setConfiguration)\b/;
const FORCED_CLAIM = /\bclaimInterface\s*\([^)]*,\s*true\s*\)/;
const MTP = /\bandroid\.mtp\b/;
const COMMAND_CONSTANT =
  /\b(?:CMD|COMMAND|OP|OPERATION)_\w*\s*(?::\s*\w+)?\s*=\s*([0-9A-Fa-fxX_]+)[uUlL]*/;
const ROOT_FOLDER = /0x[fF]{8}\b/g;
const PUBLIC_FUN = /^\s*(?!.*\b(?:private|protected)\b).*\bfun\s+\w+\s*\(([^)]*)\)/;
const SEND_PARAM = /\b(?:ByteArray|ByteBuffer)\b|\b(?:command|cmd|opcode|operation|code)\s*:/i;

// Blanks comments but keeps every newline, so a line number is the file's own.
function withoutComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

const sources = indexedSources(root, ['*.kt', '*.java']);
refuseEmptyListing(sources, 'Watch read-only guard');

const failures = [];
let rootFolders = 0;
for (const [file, bytes] of sources) {
  if (TEST_SOURCE.test(file)) continue;
  const isTransport = TRANSPORT_FILE.test(file);
  const isReader = READER_FILE.test(file);
  const lines = withoutComments(bytes.toString('utf8')).split('\n');
  lines.forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    const call = USB_CALL.exec(line);
    if (call && !isTransport) {
      failures.push(`${at}  ${call[1]} outside the one transport file`);
    }
    if (FORCED_CLAIM.test(line)) failures.push(`${at}  claimInterface with force`);
    if (MTP.test(line)) failures.push(`${at}  android.mtp`);
    if (!file.includes('modules/veloq-usb-watch/')) return;
    const found = [...line.matchAll(ROOT_FOLDER)].length;
    rootFolders += found;
    if (found > 0 && rootFolders > 1) {
      failures.push(`${at}  0xFFFFFFFF appears more than once, it is the root folder alone`);
    }
    if (!isReader) return;
    const constant = COMMAND_CONSTANT.exec(line);
    if (constant) {
      const literal = constant[1].replaceAll('_', '');
      const value = /^0[xX]/.test(literal) ? Number(literal) : NaN;
      if (!COMMANDS.has(value))
        failures.push(`${at}  command ${constant[1]} is not one of the eight`);
    }
    const fn = PUBLIC_FUN.exec(line);
    if (fn && SEND_PARAM.test(fn[1])) {
      failures.push(`${at}  a public reader function takes a command number or bytes to send`);
    }
  });
}

if (failures.length > 0) {
  console.error(`${failures.length} USB write path(s) in the watch client:`);
  console.error('');
  for (const line of failures) console.error(`  ${line}`);
  console.error('');
  console.error(
    'The watch is read only: eight read commands, one transport file, no forced claim.'
  );
  process.exit(1);
}
