// Encodes a TrueType font as WOFF2 (W3C Recommendation, 2018), with the glyf and loca tables in
// their transformed form: the glyph outlines are split into streams of counts, flags, triplet-coded
// coordinates, composite records, bounding boxes and instructions, and the whole is compressed as
// one Brotli stream. Without the glyf transform the three Manrope faces come to 110 KB rather than
// 93 KB (measured 2026-12-07).

import { brotliCompressSync, constants as zlib } from 'node:zlib';

const SIGNATURE = 0x774f4632; // 'wOF2'
const HEADER_SIZE = 48;
const GLYF_HEADER_SIZE = 36;
const OVERLAP_SIMPLE_BITMAP = 0x0001;
const UNKNOWN_TAG = 63;
/** The tags the format names by index. A table outside them is written with its four-byte tag. */
const KNOWN_TAGS = [
  'cmap',
  'head',
  'hhea',
  'hmtx',
  'maxp',
  'name',
  'OS/2',
  'post',
  'cvt ',
  'fpgm',
  'glyf',
  'loca',
  'prep',
  'CFF ',
  'VORG',
  'EBDT',
  'EBLC',
  'gasp',
  'hdmx',
  'kern',
  'LTSH',
  'PCLT',
  'VDMX',
  'vhea',
  'vmtx',
  'BASE',
  'GDEF',
  'GPOS',
  'GSUB',
  'EBSC',
  'JSTF',
  'MATH',
  'CBDT',
  'CBLC',
  'COLR',
  'CPAL',
  'SVG ',
  'sbix',
  'acnt',
  'avar',
  'bdat',
  'bloc',
  'bsln',
  'cvar',
  'fdsc',
  'feat',
  'fmtx',
  'fvar',
  'gvar',
  'hsty',
  'just',
  'lcar',
  'mort',
  'morx',
  'opbd',
  'prop',
  'trak',
  'Zapf',
  'Silf',
  'Glat',
  'Gloc',
  'Feat',
  'Sill',
];

// The flag bits of a simple glyph's point and of a composite glyph's component.
const ON_CURVE = 0x01;
const X_SHORT = 0x02;
const Y_SHORT = 0x04;
const REPEAT = 0x08;
const X_SAME = 0x10;
const Y_SAME = 0x20;
const OVERLAP_SIMPLE = 0x40;
const ARG_WORDS = 0x0001;
const HAVE_SCALE = 0x0008;
const HAVE_XY_SCALE = 0x0040;
const HAVE_TWO_BY_TWO = 0x0080;
const MORE_COMPONENTS = 0x0020;
const HAVE_INSTRUCTIONS = 0x0100;

const u16 = (bytes, at) => bytes.readUInt16BE(at);
const i16 = (bytes, at) => bytes.readInt16BE(at);
const pack16 = (value) => {
  const bytes = Buffer.alloc(2);
  bytes.writeInt16BE(value, 0);
  return bytes;
};

/**
 * A length as UIntBase128: seven-bit groups, most significant first, with the high bit set on every
 * group but the last.
 */
export function uintBase128(value) {
  const groups = [];
  let rest = value;
  do {
    groups.unshift(rest % 128);
    rest = Math.floor(rest / 128);
  } while (rest > 0);
  return Buffer.from(groups.map((group, i) => (i < groups.length - 1 ? group | 0x80 : group)));
}

/** A count as 255UInt16, the variable-length form the glyf streams use for counts and lengths. */
export function pack255UInt16(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new Error(`255UInt16 holds 0 to 65535, not ${value}`);
  }
  if (value < 253) return Buffer.from([value]);
  if (value < 506) return Buffer.from([255, value - 253]);
  if (value < 762) return Buffer.from([254, value - 506]);
  return Buffer.from([253, value >> 8, value & 0xff]);
}

/** The tables of a TrueType font, in the order its directory lists them. */
function readSfnt(ttf) {
  const flavor = ttf.readUInt32BE(0);
  const count = u16(ttf, 4);
  const tables = [];
  for (let i = 0; i < count; i += 1) {
    const at = 12 + 16 * i;
    const offset = ttf.readUInt32BE(at + 8);
    const length = ttf.readUInt32BE(at + 12);
    tables.push({
      tag: ttf.toString('latin1', at, at + 4),
      data: ttf.subarray(offset, offset + length),
    });
  }
  return { flavor, tables };
}

const pad4 = (length) => (length + 3) & ~3;

/**
 * The end of a composite glyph's component records, and whether any of them asks for
 * instructions. The records are copied through unchanged.
 */
function componentsEnd(body) {
  let at = 10;
  let haveInstructions = false;
  for (;;) {
    const flags = u16(body, at);
    at += 4;
    at += flags & ARG_WORDS ? 4 : 2;
    if (flags & HAVE_SCALE) at += 2;
    else if (flags & HAVE_XY_SCALE) at += 4;
    else if (flags & HAVE_TWO_BY_TWO) at += 8;
    if (flags & HAVE_INSTRUCTIONS) haveInstructions = true;
    if (!(flags & MORE_COMPONENTS)) return { end: at, haveInstructions };
  }
}

/** The points of a simple glyph as absolute coordinates, with each point's flag byte. */
function readPoints(body, contours, at) {
  const count = contours[contours.length - 1] + 1;
  const flags = [];
  let p = at;
  while (flags.length < count) {
    const flag = body[p];
    p += 1;
    flags.push(flag);
    if (flag & REPEAT) {
      const repeats = body[p];
      p += 1;
      for (let k = 0; k < repeats; k += 1) flags.push(flag);
    }
  }
  flags.length = count;
  const xs = [];
  const ys = [];
  let x = 0;
  let y = 0;
  for (const flag of flags) {
    if (flag & X_SHORT) {
      const v = body[p];
      p += 1;
      x += flag & X_SAME ? v : -v;
    } else if (!(flag & X_SAME)) {
      x += i16(body, p);
      p += 2;
    }
    xs.push(x);
  }
  for (const flag of flags) {
    if (flag & Y_SHORT) {
      const v = body[p];
      p += 1;
      y += flag & Y_SAME ? v : -v;
    } else if (!(flag & Y_SAME)) {
      y += i16(body, p);
      p += 2;
    }
    ys.push(y);
  }
  return { flags, xs, ys };
}

/**
 * One point's triplet: the flag code (seven bits, the onCurve bit added by the caller) and the
 * bytes of its coordinate deltas. The code names the byte count and the bit widths, so a delta
 * takes the fewest bytes the format has for its size.
 */
function triplet(dx, dy) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const sx = dx >= 0 ? 1 : 0;
  const sy = dy >= 0 ? 1 : 0;
  const signs = sx + 2 * sy;
  if (dx === 0 && ay < 1280) return { code: ((ay & 0xf00) >> 7) + sy, bytes: [ay & 0xff] };
  if (dy === 0 && ax < 1280) return { code: 10 + ((ax & 0xf00) >> 7) + sx, bytes: [ax & 0xff] };
  if (ax < 65 && ay < 65) {
    return {
      code: 20 + ((ax - 1) & 0x30) + (((ay - 1) & 0x30) >> 2) + signs,
      bytes: [(((ax - 1) & 0xf) << 4) | ((ay - 1) & 0xf)],
    };
  }
  if (ax < 769 && ay < 769) {
    return {
      code: 84 + 12 * (((ax - 1) & 0x300) >> 8) + (((ay - 1) & 0x300) >> 6) + signs,
      bytes: [(ax - 1) & 0xff, (ay - 1) & 0xff],
    };
  }
  if (ax < 4096 && ay < 4096) {
    return { code: 120 + signs, bytes: [ax >> 4, ((ax & 0xf) << 4) | (ay >> 8), ay & 0xff] };
  }
  return { code: 124 + signs, bytes: [ax >> 8, ax & 0xff, ay >> 8, ay & 0xff] };
}

/** The streams of a transformed glyf table, grown glyph by glyph. */
class GlyfStreams {
  constructor(numGlyphs) {
    this.numGlyphs = numGlyphs;
    this.nContours = [];
    this.nPoints = [];
    this.flags = [];
    this.glyphs = [];
    this.composites = [];
    this.bboxes = [];
    this.instructions = [];
    this.bboxBitmap = Buffer.alloc(((numGlyphs + 31) >> 5) << 2);
    this.overlapBitmap = Buffer.alloc((numGlyphs + 7) >> 3);
    this.overlap = false;
  }

  setBit(bitmap, glyph) {
    bitmap[glyph >> 3] |= 0x80 >> (glyph & 7);
  }

  addBox(glyph, xMin, yMin, xMax, yMax) {
    const box = Buffer.alloc(8);
    box.writeInt16BE(xMin, 0);
    box.writeInt16BE(yMin, 2);
    box.writeInt16BE(xMax, 4);
    box.writeInt16BE(yMax, 6);
    this.bboxes.push(box);
    this.setBit(this.bboxBitmap, glyph);
  }

  addEmpty() {
    this.nContours.push(pack16(0));
  }

  addComposite(glyph, body) {
    this.nContours.push(pack16(i16(body, 0)));
    const { end, haveInstructions } = componentsEnd(body);
    this.composites.push(body.subarray(10, end));
    if (haveInstructions) {
      const length = u16(body, end);
      this.glyphs.push(pack255UInt16(length));
      this.instructions.push(body.subarray(end + 2, end + 2 + length));
    }
    this.addBox(glyph, i16(body, 2), i16(body, 4), i16(body, 6), i16(body, 8));
  }

  addSimple(glyph, body) {
    const contourCount = i16(body, 0);
    this.nContours.push(pack16(contourCount));
    const contours = [];
    for (let i = 0; i < contourCount; i += 1) contours.push(u16(body, 10 + 2 * i));
    let at = 10 + 2 * contourCount;
    const instructionLength = u16(body, at);
    const instructions = body.subarray(at + 2, at + 2 + instructionLength);
    at += 2 + instructionLength;

    const { flags, xs, ys } = readPoints(body, contours, at);
    let previous = -1;
    for (const end of contours) {
      this.nPoints.push(pack255UInt16(end - previous));
      previous = end;
    }
    let x = 0;
    let y = 0;
    flags.forEach((flag, i) => {
      if (flag & OVERLAP_SIMPLE && i === 0) {
        this.overlap = true;
        this.setBit(this.overlapBitmap, glyph);
      }
      const { code, bytes } = triplet(xs[i] - x, ys[i] - y);
      this.flags.push(Buffer.from([(flag & ON_CURVE ? 0 : 0x80) | code]));
      this.glyphs.push(Buffer.from(bytes));
      x = xs[i];
      y = ys[i];
    });
    this.glyphs.push(pack255UInt16(instructionLength));
    this.instructions.push(instructions);

    const boxMin = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const header = [i16(body, 2), i16(body, 4), i16(body, 6), i16(body, 8)];
    if (boxMin.some((value, i) => value !== header[i])) {
      this.addBox(glyph, ...boxMin);
    }
  }

  /**
   * The transformed table: a header, the seven streams, then the overlap bitmap if any glyph has
   * one.
   */
  serialise() {
    const streams = [
      this.nContours,
      this.nPoints,
      this.flags,
      this.glyphs,
      this.composites,
      [this.bboxBitmap, ...this.bboxes],
      this.instructions,
    ].map((parts) => Buffer.concat(parts));
    const header = Buffer.alloc(GLYF_HEADER_SIZE);
    header.writeUInt16BE(0, 0);
    header.writeUInt16BE(this.overlap ? OVERLAP_SIMPLE_BITMAP : 0, 2);
    header.writeUInt16BE(this.numGlyphs, 4);
    header.writeUInt16BE(this.indexFormat, 6);
    streams.forEach((stream, i) => header.writeUInt32BE(stream.length, 8 + 4 * i));
    const parts = [header, ...streams];
    if (this.overlap) parts.push(this.overlapBitmap);
    return Buffer.concat(parts);
  }
}

/** The transformed glyf table for a font whose loca has `indexFormat` (0 short, 1 long). */
function transformGlyf(glyf, loca, numGlyphs, indexFormat) {
  const offset = (glyph) =>
    indexFormat === 0 ? u16(loca, 2 * glyph) * 2 : loca.readUInt32BE(4 * glyph);
  const streams = new GlyfStreams(numGlyphs);
  streams.indexFormat = indexFormat;
  for (let glyph = 0; glyph < numGlyphs; glyph += 1) {
    const body = glyf.subarray(offset(glyph), offset(glyph + 1));
    if (body.length === 0 || i16(body, 0) === 0) {
      streams.addEmpty();
    } else if (i16(body, 0) < 0) {
      streams.addComposite(glyph, body);
    } else {
      streams.addSimple(glyph, body);
    }
  }
  return streams.serialise();
}

/**
 * The WOFF2 encoding of a TrueType font with a glyf and loca table. Every other table is carried
 * as it is. Throws when the font has no glyf table, which the transform needs.
 */
export function ttfToWoff2(ttf) {
  const { flavor, tables } = readSfnt(ttf);
  const table = (tag) => tables.find((entry) => entry.tag === tag)?.data;
  const glyf = table('glyf');
  const loca = table('loca');
  const head = table('head');
  const maxp = table('maxp');
  if (!glyf || !loca || !head || !maxp)
    throw new Error('the font has no glyf, loca, head or maxp table');

  const indexFormat = i16(head, 50);
  const numGlyphs = u16(maxp, 4);
  const transformed = transformGlyf(glyf, loca, numGlyphs, indexFormat);

  // glyf and loca are both stored in their transformed form, so each carries a transform length;
  // the transformed loca is empty because the decoder rebuilds it from the glyph lengths.
  const entries = tables.map(({ tag, data }) => {
    if (tag === 'glyf') return { tag, origLength: glyf.length, data: transformed };
    if (tag === 'loca') return { tag, origLength: loca.length, data: Buffer.alloc(0) };
    return { tag, origLength: data.length, data };
  });

  const directory = entries.map(({ tag, origLength, data }) => {
    const known = KNOWN_TAGS.indexOf(tag);
    const transformed = tag === 'glyf' || tag === 'loca';
    const parts = [Buffer.from([known === -1 ? UNKNOWN_TAG : known])];
    if (known === -1) parts.push(Buffer.from(tag, 'latin1'));
    parts.push(uintBase128(origLength));
    if (transformed) parts.push(uintBase128(data.length));
    return Buffer.concat(parts);
  });

  const body = Buffer.concat(entries.map((entry) => entry.data));
  const compressed = brotliCompressSync(body, {
    params: {
      [zlib.BROTLI_PARAM_QUALITY]: 11,
      [zlib.BROTLI_PARAM_LGWIN]: 22,
      [zlib.BROTLI_PARAM_MODE]: zlib.BROTLI_MODE_FONT,
      [zlib.BROTLI_PARAM_SIZE_HINT]: body.length,
    },
  });

  const directoryBytes = Buffer.concat(directory);
  const sfntSize =
    12 + 16 * entries.length + entries.reduce((sum, entry) => sum + pad4(entry.origLength), 0);
  const length = HEADER_SIZE + directoryBytes.length + compressed.length;
  const padded = pad4(length);
  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt32BE(SIGNATURE, 0);
  header.writeUInt32BE(flavor, 4);
  header.writeUInt32BE(padded, 8);
  header.writeUInt16BE(entries.length, 12);
  header.writeUInt16BE(0, 14);
  header.writeUInt32BE(sfntSize, 16);
  header.writeUInt32BE(compressed.length, 20);
  header.writeUInt16BE(1, 24);
  header.writeUInt16BE(0, 26);
  const out = Buffer.alloc(padded);
  header.copy(out, 0);
  directoryBytes.copy(out, HEADER_SIZE);
  compressed.copy(out, HEADER_SIZE + directoryBytes.length);
  return out;
}
