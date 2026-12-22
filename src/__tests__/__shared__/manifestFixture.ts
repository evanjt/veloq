/**
 * Android manifests written in the two compiled forms a build produces: the
 * binary XML an APK carries and the protocol buffer an App Bundle carries.
 */

export interface ManifestNode {
  name: string;
  attrs?: Record<string, string | boolean>;
  children?: ManifestNode[];
}

/** A compiled manifest holding the whole element tree, strings in a UTF-8 pool. */
export function axmlManifest(root: ManifestNode): Buffer {
  const strings: string[] = [];
  const index = (s: string) => {
    let at = strings.indexOf(s);
    if (at < 0) at = strings.push(s) - 1;
    return at;
  };
  const chunks: Buffer[] = [];
  const emit = (node: ManifestNode) => {
    const attrs = Object.entries(node.attrs ?? {}).map(([name, value]) => {
      const a = Buffer.alloc(20);
      a.writeInt32LE(-1, 0);
      a.writeUInt32LE(index(name), 4);
      a.writeUInt16LE(8, 12);
      if (typeof value === 'boolean') {
        a.writeInt32LE(-1, 8);
        a[15] = 0x12;
        a.writeUInt32LE(value ? 0xffffffff : 0, 16);
      } else {
        a.writeUInt32LE(index(value), 8);
        a[15] = 0x03;
        a.writeUInt32LE(index(value), 16);
      }
      return a;
    });
    const start = Buffer.alloc(36);
    start.writeUInt16LE(0x0102, 0);
    start.writeUInt16LE(16, 2);
    start.writeUInt32LE(36 + attrs.length * 20, 4);
    start.writeInt32LE(-1, 12);
    start.writeInt32LE(-1, 16);
    start.writeUInt32LE(index(node.name), 20);
    start.writeUInt16LE(20, 24);
    start.writeUInt16LE(20, 26);
    start.writeUInt16LE(attrs.length, 28);
    chunks.push(Buffer.concat([start, ...attrs]));
    for (const child of node.children ?? []) emit(child);
    const end = Buffer.alloc(24);
    end.writeUInt16LE(0x0103, 0);
    end.writeUInt16LE(16, 2);
    end.writeUInt32LE(24, 4);
    end.writeInt32LE(-1, 12);
    end.writeInt32LE(-1, 16);
    end.writeUInt32LE(index(node.name), 20);
    chunks.push(end);
  };
  emit(root);

  const encoded = strings.map((s) => {
    const bytes = Buffer.from(s, 'utf8');
    return Buffer.concat([Buffer.from([s.length, bytes.length]), bytes, Buffer.from([0])]);
  });
  let data = Buffer.concat(encoded);
  data = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const offsets = Buffer.alloc(strings.length * 4);
  let at = 0;
  encoded.forEach((e, i) => {
    offsets.writeUInt32LE(at, i * 4);
    at += e.length;
  });
  const poolHeader = Buffer.alloc(28);
  poolHeader.writeUInt16LE(0x0001, 0);
  poolHeader.writeUInt16LE(28, 2);
  poolHeader.writeUInt32LE(28 + offsets.length + data.length, 4);
  poolHeader.writeUInt32LE(strings.length, 8);
  poolHeader.writeUInt32LE(0x100, 16);
  poolHeader.writeUInt32LE(28 + offsets.length, 20);
  const pool = Buffer.concat([poolHeader, offsets, data]);
  const body = Buffer.concat(chunks);
  const file = Buffer.alloc(8);
  file.writeUInt16LE(0x0003, 0);
  file.writeUInt16LE(8, 2);
  file.writeUInt32LE(8 + pool.length + body.length, 4);
  return Buffer.concat([file, pool, body]);
}

function varint(value: number): Buffer {
  const out: number[] = [];
  let v = value;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return Buffer.from(out);
}

const field = (n: number, value: Buffer | string) => {
  const body = typeof value === 'string' ? Buffer.from(value, 'utf8') : value;
  return Buffer.concat([varint(n * 8 + 2), varint(body.length), body]);
};

/** The same tree as an App Bundle's protocol buffer `XmlNode`. */
export function protoManifestTree(root: ManifestNode): Buffer {
  const element = (node: ManifestNode): Buffer =>
    Buffer.concat([
      field(3, node.name),
      ...Object.entries(node.attrs ?? {}).map(([name, value]) =>
        field(4, Buffer.concat([field(2, name), field(3, String(value))]))
      ),
      ...(node.children ?? []).map((child) => field(5, field(1, element(child)))),
    ]);
  return field(1, element(root));
}
