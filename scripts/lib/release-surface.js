// What a built app is allowed to do, read from the manifest of the file that
// ships: each permission it asks for, each component it declares with whether
// other apps can reach it and the permission that guards it, and whether it is
// debuggable or backed up, and each meta-data key on the application or a
// component. `config/release-surface.json` is the reviewed
// record of that, one reason for every line, and `surfaceProblems` names every
// line the manifest holds that the record does not and every line of the
// record the manifest no longer holds. A dependency that adds a permission or
// an exported component therefore stops the build until the line is added on
// purpose.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const { BuildRecordError, apkEntry, stringPool } = require('./build-record.js');

const COMPONENTS = new Set(['activity', 'activity-alias', 'service', 'receiver', 'provider']);
const ID = '${applicationId}';

/**
 * An element tree, `{ name, attrs, children }`, out of a compiled manifest. A
 * boolean attribute is a boolean, any other value its string.
 */
function parseBinaryManifest(bytes) {
  if (bytes.length < 8 || bytes.readUInt16LE(0) !== 0x0003) {
    throw new BuildRecordError('AndroidManifest.xml is not a compiled manifest');
  }
  let strings = null;
  const stack = [];
  let root = null;
  let at = bytes.readUInt16LE(2);
  while (at + 8 <= bytes.length) {
    const type = bytes.readUInt16LE(at);
    const headerSize = bytes.readUInt16LE(at + 2);
    const size = bytes.readUInt32LE(at + 4);
    if (size < 8) break;
    if (type === 0x0001) strings = stringPool(bytes.subarray(at, at + size));
    else if (type === 0x0102 && strings) {
      const node = { name: strings[bytes.readUInt32LE(at + 20)], attrs: {}, children: [] };
      const attributeStart = bytes.readUInt16LE(at + 24);
      const attributeSize = bytes.readUInt16LE(at + 26);
      const count = bytes.readUInt16LE(at + 28);
      for (let i = 0; i < count; i++) {
        const a = at + headerSize + attributeStart + i * attributeSize;
        const name = strings[bytes.readUInt32LE(a + 4)];
        const raw = bytes.readInt32LE(a + 8);
        const kind = bytes[a + 15];
        if (kind === 0x12) node.attrs[name] = bytes.readUInt32LE(a + 16) !== 0;
        else if (raw >= 0) node.attrs[name] = strings[raw];
        else if (kind === 0x03) node.attrs[name] = strings[bytes.readUInt32LE(a + 16)];
      }
      if (stack.length) stack[stack.length - 1].children.push(node);
      else root = node;
      stack.push(node);
    } else if (type === 0x0103) stack.pop();
    at += size;
  }
  if (!root) throw new BuildRecordError('AndroidManifest.xml holds no elements');
  return root;
}

function protoFields(bytes) {
  const fields = [];
  let at = 0;
  const varint = () => {
    let value = 0;
    let shift = 0;
    for (;;) {
      if (at >= bytes.length) throw new BuildRecordError('the bundle manifest is truncated');
      const byte = bytes[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return value;
      shift += 7;
    }
  };
  while (at < bytes.length) {
    const key = varint();
    const wire = key % 8;
    const number = Math.floor(key / 8);
    if (wire === 0) fields.push([number, varint()]);
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const length = varint();
      fields.push([number, bytes.subarray(at, at + length)]);
      at += length;
    } else throw new BuildRecordError(`the bundle manifest has wire type ${wire}`);
  }
  return fields;
}

/** The same tree out of an App Bundle's protocol buffer `XmlNode`. */
function parseProtoManifest(bytes) {
  const text = (list, n) => {
    const value = list.find(([f]) => f === n)?.[1];
    return Buffer.isBuffer(value) ? value.toString('utf8') : '';
  };
  const element = (buffer) => {
    const fields = protoFields(buffer);
    const node = { name: text(fields, 3), attrs: {}, children: [] };
    for (const [n, value] of fields) {
      if (!Buffer.isBuffer(value)) continue;
      if (n === 4) {
        const attribute = protoFields(value);
        const raw = text(attribute, 3);
        node.attrs[text(attribute, 2)] = raw === 'true' ? true : raw === 'false' ? false : raw;
      } else if (n === 5) {
        const child = protoFields(value).find(([f]) => f === 1)?.[1];
        if (Buffer.isBuffer(child)) node.children.push(element(child));
      }
    }
    return node;
  };
  const root = protoFields(bytes).find(([n]) => n === 1)?.[1];
  if (!Buffer.isBuffer(root)) throw new BuildRecordError('the bundle manifest has no element');
  return element(root);
}

/** `{ application, permissions, components, metaData }` of a manifest tree, the app's own id masked. */
function surfaceOf(root) {
  const id = root.attrs.package ?? null;
  const mask = (value) => {
    if (typeof value !== 'string' || !id) return value;
    return value === id || value.startsWith(`${id}.`) ? ID + value.slice(id.length) : value;
  };
  const application = root.children.find((c) => c.name === 'application');
  const permissions = [];
  const components = [];
  for (const child of root.children) {
    const name = mask(child.attrs.name);
    if (child.name === 'uses-permission') permissions.push(name);
    else if (child.name === 'uses-permission-sdk-23') permissions.push(`sdk-23 ${name}`);
    else if (child.name === 'permission') permissions.push(`declares ${name}`);
  }
  const metaData = [];
  for (const child of application?.children ?? []) {
    if (child.name === 'meta-data') metaData.push(`application ${mask(child.attrs.name)}`);
    if (!COMPONENTS.has(child.name)) continue;
    for (const meta of child.children) {
      if (meta.name === 'meta-data') {
        metaData.push(`${child.name} ${mask(child.attrs.name)} ${mask(meta.attrs.name)}`);
      }
    }
    const exported = child.attrs.exported ?? child.children.some((c) => c.name === 'intent-filter');
    const guard = mask(child.attrs.permission) ?? '-';
    components.push(
      `${child.name} ${mask(child.attrs.name)} ${exported ? 'exported' : 'private'} permission=${guard}`
    );
  }
  return {
    application: {
      debuggable: application?.attrs.debuggable === true,
      allowBackup: application?.attrs.allowBackup !== false,
    },
    permissions: [...new Set(permissions)].sort(),
    components: [...new Set(components)].sort(),
    metaData: [...new Set(metaData)].sort(),
  };
}

/** Every difference between what the manifest holds and the reviewed record. */
function surfaceProblems(found, reviewed) {
  const problems = [];
  for (const [flag, want] of Object.entries(reviewed.application ?? {})) {
    if (found.application[flag] !== want) {
      problems.push(`${flag} is ${found.application[flag]}, the record says ${want}`);
    }
  }
  const groups = [
    ['permission', found.permissions, Object.keys(reviewed.permissions ?? {})],
    ['component', found.components, Object.keys(reviewed.components ?? {})],
  ];
  // A record with no meta-data section has not been filled from a merged manifest yet, and
  // judging against a guess would fail every build, so the check starts when the section exists.
  if (reviewed.metaData) {
    groups.push(['meta-data', found.metaData ?? [], Object.keys(reviewed.metaData)]);
  }
  for (const [label, held, known] of groups) {
    for (const line of held) {
      if (!known.includes(line)) problems.push(`added ${label}: ${line}`);
    }
    for (const line of known) {
      if (!held.includes(line)) problems.push(`gone ${label}: ${line}`);
    }
  }
  return problems;
}

/** The surface of an `.apk` or an `.aab`, read out of its own manifest. */
function artifactSurface(file) {
  if (!fs.existsSync(file)) throw new BuildRecordError(`no artifact at ${file}`);
  if (/\.apk$/i.test(file))
    return surfaceOf(parseBinaryManifest(apkEntry(file, 'AndroidManifest.xml')));
  if (!/\.aab$/i.test(file)) throw new BuildRecordError(`${file} is not an .apk or an .aab`);
  const bytes = execFileSync('unzip', ['-p', file, 'base/manifest/AndroidManifest.xml'], {
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return surfaceOf(parseProtoManifest(bytes));
}

module.exports = {
  artifactSurface,
  parseBinaryManifest,
  parseProtoManifest,
  surfaceOf,
  surfaceProblems,
};
