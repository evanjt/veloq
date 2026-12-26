'use strict';
// A release app may move bytes over USB, or touch MTP, from one class only. The commit guard reads
// our own source, so a dependency that opens a USB transfer would pass it. This reads the built
// dex: every invoke instruction in every method, against the methods the transport alone may call.

const { execFileSync } = require('child_process');
const fs = require('fs');

const ALLOWED_CLASS = 'com.veloq.usbwatch.UsbWatchTransport';

const USB_TRANSFER = new Map([
  [
    'Landroid/hardware/usb/UsbDeviceConnection;',
    new Set(['bulkTransfer', 'controlTransfer', 'requestWait']),
  ],
  ['Landroid/hardware/usb/UsbRequest;', null],
]);
const MTP_PREFIX = 'Landroid/mtp/';

// Instruction width in 16-bit units, by opcode. Opcodes the format leaves unused count as one.
function width(op) {
  if (op === 0x02 || op === 0x05 || op === 0x08) return 2;
  if (op === 0x03 || op === 0x06 || op === 0x09) return 3;
  if (op === 0x13 || op === 0x15 || op === 0x16 || op === 0x19) return 2;
  if (op === 0x14 || op === 0x17 || op === 0x1b) return 3;
  if (op === 0x18) return 5;
  if (op === 0x1a || op === 0x1c || op === 0x1f || op === 0x20) return 2;
  if (op === 0x22 || op === 0x23) return 2;
  if (op === 0x24 || op === 0x25 || op === 0x26 || op === 0x2a || op === 0x2b || op === 0x2c)
    return 3;
  if (op === 0x29) return 2;
  if (op >= 0x2d && op <= 0x3d) return 2;
  if (op >= 0x44 && op <= 0x6d) return 2;
  if ((op >= 0x6e && op <= 0x72) || (op >= 0x74 && op <= 0x78)) return 3;
  if (op >= 0x90 && op <= 0xaf) return 2;
  if (op >= 0xd0 && op <= 0xe2) return 2;
  if (op === 0xfa || op === 0xfb) return 4;
  if (op === 0xfc || op === 0xfd) return 3;
  if (op === 0xfe || op === 0xff) return 2;
  return 1;
}

const isInvoke = (op) =>
  (op >= 0x6e && op <= 0x72) || (op >= 0x74 && op <= 0x78) || op === 0xfa || op === 0xfb;

function uleb(buf, at) {
  let result = 0;
  let shift = 0;
  let pos = at;
  for (;;) {
    const byte = buf[pos++];
    result += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) break;
    shift += 7;
  }
  return [result, pos];
}

function readStrings(buf) {
  const count = buf.readUInt32LE(0x38);
  const table = buf.readUInt32LE(0x3c);
  const strings = [];
  for (let i = 0; i < count; i++) {
    const [length, start] = uleb(buf, buf.readUInt32LE(table + i * 4));
    let end = start;
    while (buf[end] !== 0) end++;
    strings.push(buf.toString('utf8', start, end));
    void length;
  }
  return strings;
}

const dotted = (descriptor) => descriptor.slice(1, -1).replace(/\//g, '.');

/** Every method in one dex that invokes a name in `forbidden`: `{ holder, callee }` pairs. */
function callSites(buf) {
  const strings = readStrings(buf);
  const typeOff = buf.readUInt32LE(0x44);
  const types = Array.from(
    { length: buf.readUInt32LE(0x40) },
    (_, i) => strings[buf.readUInt32LE(typeOff + i * 4)]
  );
  const methodOff = buf.readUInt32LE(0x5c);
  const method = (i) => ({
    cls: types[buf.readUInt16LE(methodOff + i * 8)],
    name: strings[buf.readUInt32LE(methodOff + i * 8 + 4)],
  });
  const sites = [];
  const classCount = buf.readUInt32LE(0x60);
  const classOff = buf.readUInt32LE(0x64);
  for (let c = 0; c < classCount; c++) {
    const def = classOff + c * 32;
    const holder = types[buf.readUInt32LE(def)];
    const dataOff = buf.readUInt32LE(def + 24);
    if (!dataOff) continue;
    let pos = dataOff;
    const sizes = [];
    for (let k = 0; k < 4; k++) {
      let n;
      [n, pos] = uleb(buf, pos);
      sizes.push(n);
    }
    for (const fields of sizes.slice(0, 2)) {
      for (let f = 0; f < fields; f++) {
        pos = uleb(buf, uleb(buf, pos)[1])[1];
      }
    }
    for (const methods of sizes.slice(2)) {
      let index = 0;
      for (let m = 0; m < methods; m++) {
        let diff;
        let codeOff;
        [diff, pos] = uleb(buf, pos);
        pos = uleb(buf, pos)[1];
        [codeOff, pos] = uleb(buf, pos);
        index += diff;
        if (!codeOff) continue;
        const units = buf.readUInt32LE(codeOff + 12);
        const base = codeOff + 16;
        const owner = `${dotted(holder)}.${method(index).name}`;
        for (let u = 0; u < units;) {
          const first = buf.readUInt16LE(base + u * 2);
          const op = first & 0xff;
          if (op === 0 && first === 0x0100) {
            u += buf.readUInt16LE(base + (u + 1) * 2) * 2 + 4;
            continue;
          }
          if (op === 0 && first === 0x0200) {
            u += buf.readUInt16LE(base + (u + 1) * 2) * 4 + 2;
            continue;
          }
          if (op === 0 && first === 0x0300) {
            const w = buf.readUInt16LE(base + (u + 1) * 2);
            const n = buf.readUInt32LE(base + (u + 2) * 2);
            u += Math.floor((n * w + 1) / 2) + 4;
            continue;
          }
          if (isInvoke(op)) {
            const callee = method(buf.readUInt16LE(base + (u + 1) * 2));
            sites.push({ holder: dotted(holder), owner, callee });
          }
          u += width(op);
        }
      }
    }
  }
  return sites;
}

const isForbidden = ({ cls, name }) => {
  if (cls.startsWith(MTP_PREFIX)) return true;
  if (!USB_TRANSFER.has(cls)) return false;
  const names = USB_TRANSFER.get(cls);
  return names === null || names.has(name);
};

/** The name the build gave `className`, read from an R8 mapping file; the name itself without one. */
function mappedName(className, mappingText) {
  if (!mappingText) return className;
  for (const line of mappingText.split('\n')) {
    if (line.startsWith(`${className} -> `))
      return line
        .slice(className.length + 4)
        .replace(/:$/, '')
        .trim();
  }
  return className;
}

/** Problems found in the dex buffers: one line per forbidden call outside the transport class. */
function usbCallProblems(dexes, { mapping = '', allowed = ALLOWED_CLASS } = {}) {
  const home = mappedName(allowed, mapping);
  const problems = [];
  for (const dex of dexes) {
    for (const site of callSites(dex)) {
      if (!isForbidden(site.callee)) continue;
      if (site.holder === home || site.holder.startsWith(`${home}$`)) continue;
      problems.push(
        `${site.owner} calls ${dotted(site.callee.cls)}.${site.callee.name}, outside ${allowed}`
      );
    }
  }
  return problems;
}

/** The dex files of an APK (`classes*.dex`) or an AAB (`base/dex/*.dex`). */
function artifactDexes(file) {
  const names = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' })
    .split('\n')
    .filter((n) => /^(classes\d*\.dex|[^/]+\/dex\/[^/]+\.dex)$/.test(n));
  if (!names.length) throw new Error(`${file} holds no dex file`);
  return names.map((n) => execFileSync('unzip', ['-p', file, n], { maxBuffer: 512 * 1024 * 1024 }));
}

function artifactUsbProblems(file, mappingFile) {
  const mapping =
    mappingFile && fs.existsSync(mappingFile) ? fs.readFileSync(mappingFile, 'utf8') : '';
  return usbCallProblems(artifactDexes(file), { mapping });
}

module.exports = { ALLOWED_CLASS, callSites, usbCallProblems, artifactUsbProblems, mappedName };
