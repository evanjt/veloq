/**
 * Reads one glyph's outline out of a TrueType font and writes it as an Android
 * vector path.
 *
 * Only what an icon font needs: the `cmap` format 12 subtable, the `glyf`
 * outlines (simple and composite) and the `head` and `hhea` metrics.
 */

interface Point {
  x: number;
  y: number;
  on: boolean;
}

interface Tables {
  view: DataView;
  table: (tag: string) => number;
}

function readTables(buf: Buffer): Tables {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = view.getUint16(4);
  const offsets = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    offsets.set(buf.toString('latin1', at, at + 4), view.getUint32(at + 8));
  }
  return {
    view,
    table(tag) {
      const at = offsets.get(tag);
      if (at === undefined) throw new Error(`The font has no ${tag} table`);
      return at;
    },
  };
}

/** The glyph index a code point maps to, through the format 12 subtable. */
function glyphIndex({ view, table }: Tables, codePoint: number): number {
  const cmap = table('cmap');
  const subtables = view.getUint16(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const at = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    if (view.getUint16(at) !== 12) continue;
    const groups = view.getUint32(at + 12);
    for (let g = 0; g < groups; g++) {
      const group = at + 16 + g * 12;
      const first = view.getUint32(group);
      const last = view.getUint32(group + 4);
      if (codePoint >= first && codePoint <= last) {
        return view.getUint32(group + 8) + (codePoint - first);
      }
    }
    return 0;
  }
  throw new Error('The font has no format 12 cmap subtable');
}

type Contour = Point[];

function glyphContours(tables: Tables, index: number): Contour[] {
  const { view, table } = tables;
  const head = table('head');
  const longLoca = view.getInt16(head + 50) === 1;
  const loca = table('loca');
  const offset = (i: number) =>
    longLoca ? view.getUint32(loca + i * 4) : view.getUint16(loca + i * 2) * 2;
  const start = offset(index);
  if (start === offset(index + 1)) return [];
  const at = table('glyf') + start;
  const contours = view.getInt16(at);
  if (contours < 0) return compositeContours(tables, at + 10);

  const ends: number[] = [];
  for (let i = 0; i < contours; i++) ends.push(view.getUint16(at + 10 + i * 2));
  const points = (ends[ends.length - 1] ?? -1) + 1;
  let cursor = at + 10 + contours * 2;
  cursor += 2 + view.getUint16(cursor);

  const flags: number[] = [];
  while (flags.length < points) {
    const flag = view.getUint8(cursor++);
    flags.push(flag);
    if (flag & 8) {
      for (let repeat = view.getUint8(cursor++); repeat > 0; repeat--) flags.push(flag);
    }
  }
  const axis = (short: number, same: number): number[] => {
    const out: number[] = [];
    let value = 0;
    for (const flag of flags) {
      if (flag & short) {
        const delta = view.getUint8(cursor++);
        value += flag & same ? delta : -delta;
      } else if (!(flag & same)) {
        value += view.getInt16(cursor);
        cursor += 2;
      }
      out.push(value);
    }
    return out;
  };
  const xs = axis(2, 16);
  const ys = axis(4, 32);

  const result: Contour[] = [];
  let from = 0;
  for (const end of ends) {
    const contour: Contour = [];
    for (let i = from; i <= end; i++) {
      contour.push({ x: xs[i] ?? 0, y: ys[i] ?? 0, on: ((flags[i] ?? 0) & 1) === 1 });
    }
    result.push(contour);
    from = end + 1;
  }
  return result;
}

function compositeContours(tables: Tables, from: number): Contour[] {
  const { view } = tables;
  const out: Contour[] = [];
  let at = from;
  for (;;) {
    const flags = view.getUint16(at);
    const component = view.getUint16(at + 2);
    at += 4;
    if (!(flags & 2)) throw new Error('A composite glyph places a component by point');
    let dx: number;
    let dy: number;
    if (flags & 1) {
      dx = view.getInt16(at);
      dy = view.getInt16(at + 2);
      at += 4;
    } else {
      dx = view.getInt8(at);
      dy = view.getInt8(at + 1);
      at += 2;
    }
    if (flags & (8 | 0x40 | 0x80)) throw new Error('A composite glyph scales a component');
    for (const contour of glyphContours(tables, component)) {
      out.push(contour.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })));
    }
    if (!(flags & 0x20)) return out;
  }
}

/** A coordinate to three places with no trailing zeros. */
function number(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** One closed contour as absolute `M`, `L`, `Q` and `Z` commands in the target box. */
function contourPath(contour: Contour, at: (p: Point) => string): string {
  const n = contour.length;
  if (n === 0) return '';
  const mid = (a: Point, b: Point): Point => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    on: true,
  });
  // Start on an on-curve point; with none, on the midpoint of the first two.
  let first = contour.findIndex((p) => p.on);
  const last = contour[n - 1];
  const head = contour[0];
  if (last === undefined || head === undefined) return '';
  let start: Point;
  let rest: Point[];
  if (first >= 0) {
    start = contour[first] ?? head;
    rest = [...contour.slice(first + 1), ...contour.slice(0, first)];
  } else {
    first = 0;
    start = mid(last, head);
    rest = [...contour];
  }
  let d = `M${at(start)}`;
  let pending: Point | null = null;
  for (const p of rest) {
    if (p.on) {
      d += pending ? `Q${at(pending)} ${at(p)}` : `L${at(p)}`;
      pending = null;
    } else {
      if (pending) d += `Q${at(pending)} ${at(mid(pending, p))}`;
      pending = p;
    }
  }
  if (pending) d += `Q${at(pending)} ${at(start)}`;
  return `${d}Z`;
}

/**
 * The glyph at `codePoint` as vector path data in a 24 unit box, y down, the
 * font's ascent at the top and its descent at the bottom.
 */
export function glyphPathData(font: Buffer, codePoint: number, box = 24): string {
  const tables = readTables(font);
  const { view, table } = tables;
  const unitsPerEm = view.getUint16(table('head') + 18);
  const ascent = view.getInt16(table('hhea') + 4);
  const scale = box / unitsPerEm;
  const at = (p: Point) => `${number(p.x * scale)} ${number((ascent - p.y) * scale)}`;
  const index = glyphIndex(tables, codePoint);
  if (index === 0) throw new Error(`The font has no glyph for U+${codePoint.toString(16)}`);
  return glyphContours(tables, index)
    .map((c) => contourPath(c, at))
    .join('');
}
