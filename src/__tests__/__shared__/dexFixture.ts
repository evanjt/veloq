/**
 * A dex file holding classes whose methods invoke named methods, written to the layout the
 * scanner reads: the header table offsets, string, type and method ids, class definitions, class
 * data and code items. Protos, fields and annotations are left empty.
 */
export type DexCall = { cls: string; name: string };
export type DexMethod = {
  name: string;
  calls?: DexCall[];
  /** A packed-switch payload before the calls, which the walker must step over by its width. */
  payloadFirst?: boolean;
};
export type DexClass = { name: string; methods: DexMethod[] };

function uleb(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  do {
    let byte = rest & 0x7f;
    rest = Math.floor(rest / 128);
    if (rest > 0) byte |= 0x80;
    out.push(byte);
  } while (rest > 0);
  return out;
}

export function buildDex(classes: DexClass[]): Buffer {
  const strings: string[] = [];
  const types: number[] = [];
  const methods: { cls: number; name: number }[] = [];
  const stringId = (text: string) => {
    let at = strings.indexOf(text);
    if (at < 0) at = strings.push(text) - 1;
    return at;
  };
  const typeId = (descriptor: string) => {
    const s = stringId(descriptor);
    let at = types.indexOf(s);
    if (at < 0) at = types.push(s) - 1;
    return at;
  };
  const methodId = (cls: string, name: string) => {
    const c = typeId(cls);
    const n = stringId(name);
    let at = methods.findIndex((m) => m.cls === c && m.name === n);
    if (at < 0) at = methods.push({ cls: c, name: n }) - 1;
    return at;
  };

  // Ids are fixed before the layout, so the offsets below see every string and method.
  const owned = classes.map((c) => ({
    cls: typeId(c.name),
    methods: c.methods.map((m) => ({
      id: methodId(c.name, m.name),
      method: m,
      callIds: (m.calls ?? []).map((call) => methodId(call.cls, call.name)),
    })),
  }));

  const headerSize = 0x70;
  const stringIdsOff = headerSize;
  const typeIdsOff = stringIdsOff + strings.length * 4;
  const methodIdsOff = typeIdsOff + types.length * 4;
  const classDefsOff = methodIdsOff + methods.length * 8;
  const dataOff = classDefsOff + classes.length * 32;

  const data: number[] = [];
  const here = () => dataOff + data.length;
  const stringOffs = strings.map((text) => {
    const at = here();
    const bytes = Buffer.from(text, 'utf8');
    data.push(...uleb(text.length), ...bytes, 0);
    return at;
  });
  while (data.length % 4) data.push(0);

  const classDataOffs = owned.map((c) => {
    const codeOffs = c.methods.map((m) => {
      const units: number[] = [];
      if (m.method.payloadFirst) units.push(0x000e, 0x0100, 1, 0, 0, 0, 0);
      for (const id of m.callIds) units.push(0x006e | (1 << 12), id, 0x0000);
      units.push(0x000e);
      const at = here();
      const code = Buffer.alloc(16 + units.length * 2);
      code.writeUInt16LE(1, 0);
      code.writeUInt32LE(units.length, 12);
      units.forEach((u, i) => code.writeUInt16LE(u, 16 + i * 2));
      data.push(...code);
      while (data.length % 4) data.push(0);
      return at;
    });
    const at = here();
    const sorted = c.methods
      .map((m, i) => ({ id: m.id, code: codeOffs[i] }))
      .sort((a, b) => a.id - b.id);
    data.push(...uleb(0), ...uleb(0), ...uleb(sorted.length), ...uleb(0));
    let previous = 0;
    for (const m of sorted) {
      data.push(...uleb(m.id - previous), ...uleb(1), ...uleb(m.code));
      previous = m.id;
    }
    while (data.length % 4) data.push(0);
    return at;
  });

  const out = Buffer.alloc(dataOff + data.length);
  out.write('dex\n035\0', 0, 'latin1');
  out.writeUInt32LE(out.length, 0x20);
  out.writeUInt32LE(headerSize, 0x24);
  out.writeUInt32LE(0x12345678, 0x28);
  out.writeUInt32LE(strings.length, 0x38);
  out.writeUInt32LE(stringIdsOff, 0x3c);
  out.writeUInt32LE(types.length, 0x40);
  out.writeUInt32LE(typeIdsOff, 0x44);
  out.writeUInt32LE(methods.length, 0x58);
  out.writeUInt32LE(methodIdsOff, 0x5c);
  out.writeUInt32LE(classes.length, 0x60);
  out.writeUInt32LE(classDefsOff, 0x64);
  stringOffs.forEach((o, i) => out.writeUInt32LE(o, stringIdsOff + i * 4));
  types.forEach((s, i) => out.writeUInt32LE(s, typeIdsOff + i * 4));
  methods.forEach((m, i) => {
    out.writeUInt16LE(m.cls, methodIdsOff + i * 8);
    out.writeUInt32LE(m.name, methodIdsOff + i * 8 + 4);
  });
  owned.forEach((c, i) => {
    out.writeUInt32LE(c.cls, classDefsOff + i * 32);
    out.writeUInt32LE(classDataOffs[i], classDefsOff + i * 32 + 24);
  });
  Buffer.from(data).copy(out, dataOff);
  return out;
}
