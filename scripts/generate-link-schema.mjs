#!/usr/bin/env node
// Writes web/connect/schema.d.ts: the types the connect page reads off the
// link, copied from the engine's own generated bindings.
//
// The method table (web/connect/methods.json, rendered from `METHODS` in the
// engine) names the record each method asks and answers. This copies each of
// those records, and every record, enum and alias they reference, out of
// modules/veloqrs/src/generated/veloqrs.ts, then adds a `Methods` map from a
// method name to its params and result. The link carries JSON that serde
// writes, not the bytes UniFFI lifts, so the copy is rewritten to that form:
//   - an optional field is `T | null`, because serde writes `None` as null;
//   - an enum is the union of its variants' camelCase names;
//   - a byte or float run is `Base64`, one base64 string;
//   - a 64-bit integer is `number`, which is exact up to 2^53;
//   - a map is a plain object.
// A shape it cannot say that way stops the run with the type's name, so a
// method added over such a record is a decision rather than a wrong type.
//
// It also writes web/connect/schema.json, the same shapes as one JSON Schema
// document for a client in any language: a definition per type, and per method
// its doc string, its params and result `$ref`, its write flag and the protocol window. It is
// read back from the TypeScript just rendered, so the two cannot disagree.
//
// Usage: node scripts/generate-link-schema.mjs [--check]
//   --check  compare with the files on disk and exit 1 on a difference

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { trackedText } from './lib/indexedSources.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const METHODS_FILE = 'web/connect/methods.json';
export const BINDINGS_FILE = 'modules/veloqrs/src/generated/veloqrs.ts';
export const SCHEMA_FILE = 'web/connect/schema.d.ts';
export const JSON_SCHEMA_FILE = 'web/connect/schema.json';
/**
 * The type the link names outside the method table: the reason a farewell event gives before the
 * phone hangs up, which a page reads to say why. The engine's enum is rendered like any other.
 */
export const FAREWELL_TYPE = 'DisconnectReason';
const PRETTIER = join(ROOT, 'node_modules/prettier/bin/prettier.cjs');

/** Types written out as themselves. */
const PRIMITIVES = new Set(['string', 'number', 'boolean', 'null', 'undefined']);
/** Types a field names that stand for a run of bytes. */
const BYTE_RUNS = new Set(['Uint8Array', 'Float32Array', 'ArrayBuffer']);

/**
 * Enums that carry data, which the bindings declare as classes and this
 * script cannot read back. serde writes one as its variant name, or as an
 * object holding the variant's fields under that name, with the fields in
 * camelCase (`rename_all_fields`). Each is written here, with the types it
 * names; the engine's tests pin the JSON each variant serialises to.
 * @type {Map<string, { text: string, refs: string[] }>}
 */
const DATA_ENUMS = new Map([
  [
    'FfiCorrelation',
    {
      text: [
        '  | { tooFew: {\n/** Unit: count. */ n: number } }',
        '  | { undefined: {\n/** Unit: count. */ n: number } }',
        '  | { inconclusive: {\n/** Unit: ratio. */ r: number; /** Unit: count. */ n: number; /** Unit: ratio. */ low: number; /** Unit: ratio. */ high: number } }',
        '  | { mover: {\n/** Unit: ratio. */ r: number; /** Unit: count. */ n: number; /** Unit: ratio. */ low: number; /** Unit: ratio. */ high: number } }',
      ].join('\n'),
      refs: [],
    },
  ],
  [
    'FfiCatalogueEmptyReason',
    {
      text: [
        "  | 'noGpsActivities'",
        '  | { notYetRun: {\n/** Unit: count. */ awaiting: number } }',
        '  | { running: {\nphase: string;\n/** Unit: percent. */ percent: number } }',
        '  | { held: { hold: FfiDetectionHold } }',
        '  | { noneFound: {\n/** Unit: count. */ minActivities: number } }',
      ].join('\n'),
      refs: ['FfiDetectionHold'],
    },
  ],
  [
    'FfiControlReason',
    {
      text: [
        '  | { heldUntil: {\n/** Unit: epoch_millisecond. */ untilMs: WholeNumber } }',
        "  | 'nothingOwed'",
        "  | 'alreadyRunning'",
        "  | 'offline'",
        "  | 'notStoppable'",
        "  | 'notOffered'",
        "  | 'waitsBehind'",
        "  | 'routeMatchingOff'",
        "  | 'signedOut'",
      ].join('\n'),
      refs: ['WholeNumber'],
    },
  ],
  [
    'FfiJobWait',
    {
      text: [
        "  | 'none'",
        "  | 'network'",
        "  | 'dailyShare'",
        "  | 'upstream'",
        "  | 'sharedPool'",
        '  | { anotherJob: { job: BackgroundJob } }',
        "  | 'athlete'",
        "  | 'nextLaunch'",
        "  | 'nextTrigger'",
      ].join('\n'),
      refs: ['BackgroundJob'],
    },
  ],
  [
    'FfiRunEnd',
    {
      text: [
        "  | 'finished'",
        "  | 'dayShareSpent'",
        "  | 'serverWait'",
        "  | 'offline'",
        "  | 'stopped'",
        "  | 'appClosed'",
        "  | 'outOfReach'",
        '  | { error: { reason: FfiJobFailureReason } }',
      ].join('\n'),
      refs: ['FfiJobFailureReason'],
    },
  ],
  [
    'FfiDetectionHold',
    {
      text: [
        "  | 'elevationPaused'",
        "  | 'elevationRunning'",
        '  | { elevationWaiting: {\n/** Unit: count. */ remaining: number } }',
        "  | 'cutover'",
      ].join('\n'),
      refs: [],
    },
  ],
]);

/**
 * Every top-level declaration of the bindings, with the doc comment before it.
 * @param {string} text
 */
export function readDeclarations(text) {
  const lines = text.split('\n');
  /** @type {Map<string, { kind: 'record' | 'enum' | 'alias' | 'other', doc: string[], body: string[] }>} */
  const found = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const record = /^export type (\w+) = \{$/.exec(line);
    const enumeration = /^export enum (\w+) \{$/.exec(line);
    const alias = /^export type (\w+) = (.+);$/.exec(line);
    const other = /^export type (\w+) =\s*$|^export type (\w+) = \w+<$/.exec(line);
    const name = record?.[1] ?? enumeration?.[1] ?? alias?.[1] ?? other?.[1] ?? other?.[2];
    if (!name) continue;
    const doc = [];
    for (let at = i - 1; at >= 0 && /^( ?\*|\/\*\*)/.test(lines[at]); at--) doc.unshift(lines[at]);
    const body = [];
    let kind = /** @type {'record' | 'enum' | 'alias' | 'other'} */ ('other');
    if (record || enumeration) {
      kind = record ? 'record' : 'enum';
      const close = record ? '};' : '}';
      let at = i + 1;
      while (lines[at] !== close) body.push(lines[at++]);
    } else if (alias) {
      kind = 'alias';
      body.push(alias[2]);
    }
    if (!found.has(name)) found.set(name, { kind, doc, body });
  }
  return found;
}

/**
 * Join a record body into one statement per field, with the doc lines kept.
 * @param {string[]} body
 */
function fieldsOf(body) {
  /** @type {{ doc: string[], text: string }[]} */
  const fields = [];
  let doc = [];
  let pending = '';
  for (const line of body) {
    const trimmed = line.trim();
    if (pending === '' && (trimmed.startsWith('/**') || trimmed.startsWith('*'))) {
      doc.push(line);
    } else if (trimmed !== '' || pending !== '') {
      pending += (pending ? ' ' : '') + trimmed;
      if (pending.endsWith(';')) {
        fields.push({ doc, text: pending });
        doc = [];
        pending = '';
      }
    }
  }
  return fields;
}

/**
 * Say a field's TypeScript type the way serde writes it, collecting the
 * names it refers to.
 * @param {string} owner
 * @param {string} type
 * @param {Set<string>} refs
 */
function jsonType(owner, type, refs) {
  let out = type
    .replace(/\/\*.*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bbigint\b/g, 'number')
    .replace(/\| undefined/g, '| null');
  out = out.replace(/\bMap<\s*(\w+)\s*,/g, (_all, key) => {
    if (key !== 'string') throw new Error(`${owner}: a map keyed by ${key} is not a JSON object`);
    return 'Record<string,';
  });
  // The repository's lint writes an array as `T[]`.
  for (let before = ''; before !== out;) {
    before = out;
    out = out.replace(/\bArray<([^<>]+)>/g, (_all, item) =>
      /^[\w.]+$/.test(item) ? `${item}[]` : `(${item})[]`
    );
  }
  out = out.replace(/\b(\w+)\b/g, (word) => {
    if (BYTE_RUNS.has(word)) return 'Base64';
    if (PRIMITIVES.has(word) || word === 'Record' || word === 'Base64') {
      return word;
    }
    refs.add(word);
    return word;
  });
  return out;
}

/** The JSON type a converter of a scalar reads and writes. */
const SCALAR_CONVERTERS = new Map([
  ['FfiConverterUInt8', 'number'],
  ['FfiConverterUInt16', 'number'],
  ['FfiConverterUInt32', 'number'],
  ['FfiConverterInt8', 'number'],
  ['FfiConverterInt16', 'number'],
  ['FfiConverterInt32', 'number'],
  ['FfiConverterFloat32', 'number'],
  ['FfiConverterFloat64', 'number'],
  ['FfiConverterBool', 'boolean'],
  ['FfiConverterString', 'string'],
]);

/**
 * The units of the fields of the data-carrying enums read off the bindings, which
 * carry no doc comment on a variant's field. Keyed `Enum.variant.field`.
 * @type {Map<string, string>}
 */
const ENUM_FIELD_UNITS = new Map([
  ['FfiMapEmptyReason.filtered.mapped', 'count'],
  ['FfiMapEmptyReason.tracksPending.activities', 'count'],
  ['FfiMapEmptyReason.tracksPending.pending', 'count'],
  ['FfiMapEmptyReason.noGps.activities', 'count'],
  ['FfiSourceRun.paused.resumesAtMs', 'epoch_millisecond'],
  ['FfiPlaceFit.distance.plannedMeters', 'metre'],
  ['FfiPlaceFit.distance.placeMeters', 'metre'],
  ['FfiPlaceFit.time.plannedSeconds', 'second'],
  ['FfiPlaceFit.time.lastSeconds', 'second'],
  ['FfiPlaceFit.workDistance.plannedMeters', 'metre'],
  ['FfiPlaceFit.workDistance.placeMeters', 'metre'],
  ['FfiPlaceFit.workTime.plannedSeconds', 'second'],
  ['FfiPlaceFit.workTime.bestSeconds', 'second'],
]);

/**
 * The data-carrying enums whose fields serde writes in camelCase too, with
 * `rename_all_fields`. Every other enum keeps its field names as the engine
 * spells them, so a field with a capital in the bindings stops the run there.
 */
const CAMEL_FIELD_ENUMS = new Set(['FfiSourceRun', 'FfiPlaceFit']);

/**
 * A data-carrying enum as serde writes it with `rename_all = "camelCase"`: a
 * variant with no fields is its name as a string, one with fields is an object
 * with the name as its one key. The variants and their fields are read off the
 * enum's converter in the bindings, and a field of any type but a scalar stops
 * the run, except a variant-only enum of the bindings, which serde writes as a string
 * and which the link says by its own name.
 * @param {string} name
 * @param {string} bindings
 * @param {Map<string, { kind: string }>} declared
 * @param {Set<string>} refs the types the fields name
 */
function dataEnumType(name, bindings, declared, refs) {
  const start = bindings.indexOf(`const FfiConverterType${name} = (() => {`);
  const end = bindings.indexOf('\n})();', start);
  if (start < 0 || end < 0) throw new Error(`${name}: no converter in ${BINDINGS_FILE}`);
  const converter = bindings.slice(start, end);
  const read = converter.slice(0, converter.indexOf('writeIntoCursor'));
  const variants = [];
  for (const found of read.matchAll(
    new RegExp(`return new ${name}\\.(\\w+)\\((?:\\{([^}]*)\\})?\\);`, 'g')
  )) {
    const [, variant, body] = found;
    const key = `${variant[0].toLowerCase()}${variant.slice(1)}`;
    const fields = [];
    for (const field of (body ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)) {
      const parsed = /^(\w+): (\w+)\.readFromCursor\(c\)$/.exec(field);
      let type = parsed && SCALAR_CONVERTERS.get(parsed[2]);
      const named = parsed && /^FfiConverterType(\w+)$/.exec(parsed[2])?.[1];
      if (!type && named && declared.get(named)?.kind === 'enum') {
        type = named;
        refs.add(named);
      }
      if (!parsed || !type || (/[A-Z]/.test(parsed[1]) && !CAMEL_FIELD_ENUMS.has(name))) {
        throw new Error(`${name}.${variant}: cannot say the field \`${field}\` in JSON`);
      }
      const unit = ENUM_FIELD_UNITS.get(`${name}.${key}.${parsed[1]}`);
      fields.push(`${unit ? `/** Unit: ${unit}. */ ` : ''}${parsed[1]}: ${type}`);
    }
    variants.push(fields.length === 0 ? `'${key}'` : `{ ${key}: {\n${fields.join(';\n')} } }`);
  }
  if (variants.length === 0) throw new Error(`${name}: no variants in its converter`);
  return variants.join(' | ');
}

/**
 * The text as `npm run format` writes it, under the repository's Prettier
 * config. `format:check` reads the schema back, so a generated file that
 * Prettier would change fails the audit on the next run.
 * @param {string} text
 */
function formatAsRepository(text) {
  return execFileSync(process.execPath, [PRETTIER, '--stdin-filepath', SCHEMA_FILE], {
    cwd: ROOT,
    input: text,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * One row of the method table. A read says which domains its answer depends on, the item it is
 * about and the argument that names it, the argument paths that name the present, and whether a
 * client keeps it; a write says none.
 * @typedef {{
 *   name: string, doc: string, example?: Record<string, unknown> | null, params: string,
 *   result: string, write: boolean,
 *   reads: string[], item: { domain: string, argument: string } | null, clock: string[],
 *   hold: 'stored' | 'held' | 'live' | null,
 * }} TableRow
 */

/**
 * The figures an answer about one item leaves out, from the method table: a count of the library at
 * the top of the answer, and a rank among all sections at any depth (`itemOmits`, rendered from the
 * engine's `LIBRARY_COUNTS` and `LIBRARY_RANKS`).
 * @typedef {{ topLevel: string[], anyDepth: string[] }} ItemOmits
 */

/**
 * The name of a record in the form an item answer carries: the same shape with the figures left out.
 * A record that carries none keeps its own name in every answer.
 * @param {string} name
 */
const itemName = (name) => `${name}Item`;

/**
 * Whether the record `name` holds a figure an item answer leaves out: a rank at any depth, or, for the
 * answer's own record (`top`), a count at its top. A record that refers to one holds it too.
 * @param {string} name
 * @param {boolean} top
 * @param {Map<string, { kind: string, doc: string[], body: string[] }>} declared
 * @param {ItemOmits} omits
 * @param {Map<string, boolean>} memo
 * @returns {boolean}
 */
function omitsFigure(name, top, declared, omits, memo) {
  const key = `${name}|${top}`;
  if (memo.has(key)) return memo.get(key) ?? false;
  memo.set(key, false); // a record that refers to itself
  const found = declared.get(name);
  const refersToOmitting = (/** @type {string} */ text) => {
    const refs = new Set();
    jsonType(name, text, refs);
    return [...refs].some((ref) => omitsFigure(ref, false, declared, omits, memo));
  };
  let holds = false;
  if (found?.kind === 'record') {
    holds = fieldsOf(found.body).some(({ text }) => {
      const match = /^(\w+)(\?)?: (.+);$/.exec(text);
      if (!match) return false;
      const [, field, , type] = match;
      if (omits.anyDepth.includes(field) || (top && omits.topLevel.includes(field))) return true;
      return refersToOmitting(type);
    });
  } else if (found?.kind === 'alias' && !/InstanceType/.test(found.body[0])) {
    holds = refersToOmitting(found.body[0]);
  }
  memo.set(key, holds);
  return holds;
}

/**
 * Render the schema text.
 * @param {{ protocol: number, methods: TableRow[], itemOmits: ItemOmits }} table
 * @param {string} bindings
 */
export function renderSchema(table, bindings) {
  if (!table.itemOmits) {
    throw new Error(`${METHODS_FILE} has no itemOmits: run node scripts/regenerate-link-files.mjs`);
  }
  const omits = table.itemOmits;
  const declared = readDeclarations(bindings);
  /** @type {Map<string, boolean>} */
  const memo = new Map();
  /**
   * The name a type is written under: its item form when `item` is set and it holds a figure the
   * item form leaves out.
   * @param {string} name
   * @param {boolean} item
   * @param {boolean} top
   */
  const keyOf = (name, item, top) =>
    item && omitsFigure(name, top, declared, omits, memo) ? itemName(name) : name;
  /** @type {Map<string, string>} */
  const rendered = new Map();
  /**
   * Write a type and the types it refers to. `item` writes it in the item form, and `top` marks
   * the answer's own record, which the item form also drops the counts of.
   * @param {string} name
   * @param {boolean} item
   * @param {boolean} top
   */
  function include(name, item = false, top = false) {
    const key = keyOf(name, item, top);
    if (rendered.has(key)) return;
    const dataEnum = DATA_ENUMS.get(name);
    if (dataEnum) {
      const bound = declared.get(name);
      const doc = bound?.doc.length ? `${bound.doc.join('\n')}\n` : '';
      rendered.set(key, `${doc}export type ${key} =\n${dataEnum.text};\n`);
      for (const ref of dataEnum.refs) include(ref);
      return;
    }
    const found = declared.get(name);
    if (!found) throw new Error(`${name} is not declared in ${BINDINGS_FILE}`);
    const omitting = key !== name;
    if (omitting && found.kind !== 'record' && found.kind !== 'alias') {
      throw new Error(
        `${name}: an item answer leaves a figure out of a ${found.kind}, which the link does not yet say`
      );
    }
    rendered.set(key, ''); // a record that refers to itself
    /** @type {Set<string>} */
    const refs = new Set();
    const doc = found.doc.length ? `${found.doc.join('\n')}\n` : '';
    /** @param {string} ref */
    const written = (ref) => keyOf(ref, item, false);
    /** @param {string} text */
    const renamed = (text) => text.replace(/\b\w+\b/g, (word) => written(word));
    if (found.kind === 'record') {
      const fields = fieldsOf(found.body)
        .filter(({ text }) => {
          const field = /^(\w+)/.exec(text)?.[1] ?? '';
          return !(
            item &&
            (omits.anyDepth.includes(field) || (top && omits.topLevel.includes(field)))
          );
        })
        .map(({ doc: fieldDoc, text }) => {
          const match = /^(\w+)(\?)?: (.+);$/.exec(text);
          if (!match) throw new Error(`${name}: cannot read the field \`${text}\``);
          const [, field, optional, type] = match;
          const fieldRefs = new Set();
          const typed = renamed(jsonType(`${name}.${field}`, type, fieldRefs));
          for (const ref of fieldRefs) refs.add(ref);
          const lines = fieldDoc.length ? `${fieldDoc.join('\n')}\n` : '';
          return `${lines}  ${field}: ${optional ? `${typed} | null` : typed};`;
        });
      rendered.set(key, `${doc}export type ${key} = {\n${fields.join('\n')}\n};\n`);
    } else if (found.kind === 'enum') {
      const names = found.body
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('/') && !line.startsWith('*'))
        .map((line) => {
          const variant = /^(\w+)(?: = -?\d+)?,$/.exec(line);
          if (!variant) throw new Error(`${name}: the variant \`${line}\` carries data`);
          return `'${variant[1][0].toLowerCase()}${variant[1].slice(1)}'`;
        });
      rendered.set(key, `${doc}export type ${key} = ${names.join(' | ')};\n`);
    } else if (found.kind === 'alias' && found.body[0].trim() === '{}') {
      // An empty record is written on one line, `{};`, and is an object with no keys.
      rendered.set(key, `${doc}export type ${key} = Record<string, never>;\n`);
    } else if (found.kind === 'alias' && !/InstanceType/.test(found.body[0])) {
      const typed = renamed(jsonType(name, found.body[0], refs));
      rendered.set(key, `export type ${key} = ${typed};\n`);
    } else if (
      found.kind === 'other' ||
      (found.kind === 'alias' && /InstanceType/.test(found.body[0]))
    ) {
      rendered.set(
        key,
        `${doc}export type ${key} = ${dataEnumType(name, bindings, declared, refs)};\n`
      );
    } else {
      throw new Error(
        `${name} is a data-carrying enum or an object, which the link does not yet say in JSON`
      );
    }
    for (const ref of refs) include(ref, item, false);
  }

  for (const method of table.methods) {
    include(method.params);
    include(method.result, Boolean(method.item), true);
  }
  include(FAREWELL_TYPE);
  const types = [...rendered.keys()].sort().map((name) => rendered.get(name));
  const union = (/** @type {string[]} */ names) =>
    names.length ? names.map((name) => `'${name}'`).join(' | ') : 'never';
  const methods = table.methods
    .map((method) => {
      const item = method.item
        ? `{ domain: '${method.item.domain}'; argument: '${method.item.argument}' }`
        : 'null';
      const hold = method.hold ? `'${method.hold}'` : 'null';
      const result = keyOf(method.result, Boolean(method.item), true);
      return (
        `  '${method.name}': { params: ${method.params}; result: ${result}; ` +
        `reads: ${union(method.reads ?? [])}; item: ${item}; clock: ${union(method.clock ?? [])}; hold: ${hold} };`
      );
    })
    .join('\n');
  return formatAsRepository(
    [
      `// Generated by scripts/generate-link-schema.mjs from ${METHODS_FILE} and`,
      `// ${BINDINGS_FILE}. Do not edit: change the engine and generate again.`,
      '//',
      '// These are the shapes the link carries as JSON, protocol ' + table.protocol + '.',
      '',
      '/** A run of bytes as one base64 string; a run of floats is its little-endian bytes. */',
      'export type Base64 = string;',
      '',
      types.join('\n'),
      '/** The name of each method a linked browser may ask, with what it sends and gets back, and for a read the domains it depends on, the item it is about, the arguments that name the present and whether a client keeps it. */',
      'export type Methods = {',
      methods,
      '};',
      '',
    ].join('\n')
  );
}

/**
 * The units a field may declare, by the name the engine writes after `Unit:`
 * in the doc comment beside the field. The set is closed: an unknown name stops
 * the run, so a unit is never written that a client cannot look up here.
 * @type {Record<string, string>}
 */
export const UNITS = {
  metre: 'a length in metres',
  second: 'a duration in seconds',
  millisecond: 'a duration in milliseconds',
  metre_per_second: 'a speed in metres a second',
  watt: 'a power in watts',
  watt_per_kilogram: 'a power in watts a kilogram',
  beat_per_minute: 'a heart rate in beats a minute',
  kilogram: 'a mass in kilograms',
  kilocalorie: 'an energy in kilocalories',
  degree_celsius: 'a temperature in degrees Celsius',
  percent: 'a share of a whole, in percent',
  tss: 'a training load in TSS',
  tss_per_week: 'a change in training load over a week, in TSS',
  epoch_second: 'an instant as seconds since the Unix epoch',
  iso_date: 'a calendar date as YYYY-MM-DD',
  count: 'a number of things',
  point: 'a point on the rating or score scale the field names',
  degree: 'an angle of latitude or longitude, in degrees',
  hour: 'a duration in hours',
  day: 'a duration in days',
  year: 'a calendar year, as a whole number',
  month: 'a calendar month, 1 to 12',
  ratio: 'a dimensionless ratio, or a fraction of one',
  index: 'a position in a list, series or scale the field names, counted as its doc says',
  identifier: 'an opaque number that names a thing, compared and never added',
  code: 'a whole number from the small set its doc comment lists',
  byte: 'a size in bytes',
  epoch_millisecond: 'an instant as milliseconds since the Unix epoch',
  joule: 'an energy in joules',
  metre_per_hour: 'a climb rate in metres an hour',
  metre_per_kilometre: 'a climb over distance, in metres a kilometre',
  second_per_kilometre: 'a pace in seconds a kilometre',
  beat_second_per_kilometre: 'a heart rate in beats a minute times a pace in seconds a kilometre',
  tss_per_day: 'a change in training load a day, in TSS',
  tss_or_percent: 'form, in TSS or as a percent of fitness, as the flag beside the field says',
  trimp: 'a training impulse in TRIMP units',
  swolf: 'a swimming efficiency score: seconds plus strokes for a length',
  standard_deviation: 'a distance from an average, in standard deviations',
  varies: 'a number whose unit another field of the record, or the field doc, names',
};

const UNIT_LINE = /^Unit: ([A-Za-z_]\w*)\.$/;

/**
 * Split a field's doc comment into its prose and the unit its last line names,
 * if it names one. `Unit: FfiCadenceUnit.` names an enum: the number is in the
 * unit that enum's value gives, so the schema refers to that type.
 * @param {string | undefined} text
 * @returns {{ description: string | undefined, unit: string | undefined }}
 */
export function splitUnit(text) {
  if (text === undefined) return { description: undefined, unit: undefined };
  const lines = text.split('\n');
  const last = lines.length - 1;
  const lastLine = lines[last]?.trim() ?? '';
  const match = UNIT_LINE.exec(lastLine);
  // A unit line written as prose would otherwise leave the field unitless
  // without a word.
  if (!match && lastLine.startsWith('Unit:')) {
    throw new Error(`\`${lastLine}\` does not name a unit: write \`Unit: name_of_unit.\``);
  }
  if (!match) return { description: text || undefined, unit: undefined };
  const rest = lines.slice(0, last).join('\n').trim();
  return { description: rest || undefined, unit: match[1] };
}

/**
 * The schema for a unit a field names: a vocabulary name as a string, or a
 * reference to the enum whose values are the units.
 * @param {string} owner
 * @param {string} unit
 */
function unitSchema(owner, unit) {
  if (Object.hasOwn(UNITS, unit)) return unit;
  if (/^[A-Z]/.test(unit)) return { $ref: `#/$defs/${unit}` };
  throw new Error(`${owner}: \`Unit: ${unit}.\` is not a unit in the vocabulary`);
}

/**
 * One type node of the rendered TypeScript as a JSON Schema. The grammar is
 * the one `jsonType` writes, and anything else stops the run.
 * @param {string} owner
 * @param {ts.TypeNode} node
 * @returns {Record<string, unknown>}
 */
function schemaOf(owner, node) {
  const here = (/** @type {ts.TypeNode} */ child) => schemaOf(owner, child);
  switch (node.kind) {
    case ts.SyntaxKind.StringKeyword:
      return { type: 'string' };
    case ts.SyntaxKind.NumberKeyword:
      return { type: 'number' };
    case ts.SyntaxKind.BooleanKeyword:
      return { type: 'boolean' };
    case ts.SyntaxKind.NullKeyword:
      return { type: 'null' };
    default:
  }
  if (ts.isParenthesizedTypeNode(node)) return here(node.type);
  if (ts.isLiteralTypeNode(node)) {
    if (ts.isStringLiteral(node.literal)) return { const: node.literal.text };
    if (node.literal.kind === ts.SyntaxKind.NullKeyword) return { type: 'null' };
  }
  if (ts.isArrayTypeNode(node)) return { type: 'array', items: here(node.elementType) };
  if (ts.isUnionTypeNode(node)) {
    const parts = node.types.map(here);
    if (parts.every((part) => typeof part.const === 'string')) {
      return { type: 'string', enum: parts.map((part) => part.const) };
    }
    return { anyOf: parts };
  }
  if (ts.isTypeLiteralNode(node)) {
    /** @type {Record<string, unknown>} */
    const properties = {};
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || !member.type || !ts.isIdentifier(member.name)) {
        throw new Error(`${owner}: cannot read a member of an object type as JSON Schema`);
      }
      const doc = ts.getJSDocCommentsAndTags(member).find(ts.isJSDoc);
      const { description, unit } = splitUnit(
        doc ? ts.getTextOfJSDocComment(doc.comment) : undefined
      );
      properties[member.name.text] = {
        ...here(member.type),
        ...(description ? { description } : {}),
        ...(unit ? { unit: unitSchema(`${owner}.${member.name.text}`, unit) } : {}),
      };
    }
    return {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    };
  }
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
    const name = node.typeName.text;
    const args = node.typeArguments ?? [];
    if (name === 'Record' && args.length === 2) {
      return args[1].kind === ts.SyntaxKind.NeverKeyword
        ? { type: 'object', additionalProperties: false }
        : { type: 'object', additionalProperties: here(args[1]) };
    }
    if (args.length === 0) return { $ref: `#/$defs/${name}` };
  }
  throw new Error(`${owner}: cannot say \`${node.getText()}\` as JSON Schema`);
}

/**
 * Whether a property's JSON Schema is a number, a run of numbers, or a union
 * that holds one.
 * @param {Record<string, any>} schema
 * @returns {boolean}
 */
export function isNumericSchema(schema) {
  if (schema.type === 'number') return true;
  if (schema.type === 'array') return schema.items !== undefined && isNumericSchema(schema.items);
  return (schema.anyOf ?? []).some(isNumericSchema);
}

/**
 * Collect the numeric fields under a schema that name no unit, as `Type.field`
 * paths, and check each unit that names an enum refers to a type that exists.
 * @param {string} path
 * @param {Record<string, any>} schema
 * @param {Record<string, unknown>} defs
 * @param {string[]} out
 */
function unitlessUnder(path, schema, defs, out) {
  for (const member of schema.anyOf ?? []) unitlessUnder(path, member, defs, out);
  for (const [field, property] of Object.entries(schema.properties ?? {})) {
    const at = `${path}.${field}`;
    if (property.unit !== undefined && typeof property.unit !== 'string') {
      const target = property.unit.$ref.slice('#/$defs/'.length);
      if (!Object.hasOwn(defs, target)) throw new Error(`${at}: unit ${target} is not a type`);
    }
    if (isNumericSchema(property) && property.unit === undefined) out.push(at);
    unitlessUnder(at, property, defs, out);
  }
  if (schema.items) unitlessUnder(`${path}[]`, schema.items, defs, out);
}

/**
 * Every definition `names` refer to, directly or through another, names included.
 * @param {Iterable<string>} names
 * @param {Record<string, any>} defs
 * @returns {Set<string>}
 */
function reachableFrom(names, defs) {
  const seen = new Set();
  const queue = [...names];
  /** @param {any} node */
  const refsIn = (node) => {
    if (Array.isArray(node)) node.forEach(refsIn);
    else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === '$ref' && typeof value === 'string') queue.push(value.slice('#/$defs/'.length));
        else refsIn(value);
      }
    }
  };
  while (queue.length > 0) {
    const name = /** @type {string} */ (queue.pop());
    if (seen.has(name) || !defs[name]) continue;
    seen.add(name);
    refsIn(defs[name]);
  }
  return seen;
}

/**
 * Mark as required, in each record an ask is made of, the fields the engine refuses to miss.
 * `required` is the example's own keys for a method's params record, since the example is the
 * smallest ask the engine takes, and the keys of `askRecords` for a record held in an ask and
 * reached from no answer. An answer record keeps every field required, as serde writes them all,
 * and so does a record an answer also carries, since its one definition cannot say both.
 * @param {{ methods: TableRow[], askRecords?: Record<string, Record<string, unknown>> }} table
 * @param {Record<string, any>} defs
 */
function markAskedFields(table, defs) {
  /** @type {Map<string, string[]>} */
  const needed = new Map();
  for (const method of table.methods) {
    if (!method.example) continue;
    const fields = Object.keys(method.example);
    const before = needed.get(method.params);
    if (before && before.join() !== fields.join()) {
      throw new Error(
        `${method.name}: its example and another method's say different fields of ${method.params}`
      );
    }
    needed.set(method.params, fields);
  }
  const answers = reachableFrom(
    [...table.methods.flatMap((method) => [method.result, itemName(method.result)]), FAREWELL_TYPE],
    defs
  );
  const asks = reachableFrom(
    table.methods.map((method) => method.params),
    defs
  );
  for (const name of asks) {
    const fields =
      needed.get(name) ??
      (answers.has(name) || !table.askRecords?.[name]
        ? undefined
        : Object.keys(table.askRecords[name]));
    if (!fields || !defs[name].properties) continue;
    for (const field of fields) {
      if (!(field in defs[name].properties)) {
        throw new Error(`${name}: its example names \`${field}\`, which the record does not have`);
      }
    }
    defs[name].required = Object.keys(defs[name].properties).filter((field) =>
      fields.includes(field)
    );
  }
}

/**
 * The JSON Schema document for the method table, read off the rendered
 * TypeScript schema.
 * @param {{
 *   protocol: number, minProtocol: number, methods: TableRow[],
 *   askRecords?: Record<string, Record<string, unknown>>,
 * }} table
 * @param {string} declarations the text `renderSchema` returned
 */
export function renderJsonSchema(table, declarations) {
  const source = ts.createSourceFile(SCHEMA_FILE, declarations, ts.ScriptTarget.Latest, true);
  /** @type {Record<string, any>} */
  const defs = {};
  for (const statement of source.statements) {
    if (!ts.isTypeAliasDeclaration(statement) || statement.name.text === 'Methods') continue;
    const name = statement.name.text;
    const doc = ts.getJSDocCommentsAndTags(statement).find(ts.isJSDoc);
    const description = doc ? ts.getTextOfJSDocComment(doc.comment) : undefined;
    defs[name] = { ...schemaOf(name, statement.type), ...(description ? { description } : {}) };
  }
  markAskedFields(table, defs);
  /** @type {string[]} */
  const unitless = [];
  for (const [name, schema] of Object.entries(defs)) unitlessUnder(name, schema, defs, unitless);
  const document = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Veloq link protocol',
    description: `Every method of the link with the JSON it takes and answers, protocol ${table.minProtocol} to ${table.protocol}.`,
    protocol: table.protocol,
    minProtocol: table.minProtocol,
    units: UNITS,
    farewells: { $ref: `#/$defs/${FAREWELL_TYPE}` },
    methods: table.methods.map((method) => ({
      name: method.name,
      write: method.write,
      reads: method.reads ?? [],
      item: method.item ?? null,
      clock: method.clock ?? [],
      hold: method.hold ?? null,
      description: method.doc,
      params: { $ref: `#/$defs/${method.params}` },
      result: {
        $ref: `#/$defs/${method.item && defs[itemName(method.result)] ? itemName(method.result) : method.result}`,
      },
    })),
    $defs: Object.fromEntries(Object.entries(defs).sort(([a], [b]) => (a < b ? -1 : 1))),
    unitless: unitless.sort(),
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * The JSON Schema for the method table and bindings `read` returns.
 * @param {(file: string) => string | undefined} read
 */
export function currentJsonSchema(read) {
  const table = JSON.parse(read(METHODS_FILE) ?? '');
  return renderJsonSchema(table, currentSchema(read));
}

/**
 * The schema for the method table and bindings `read` returns.
 * @param {(file: string) => string | undefined} read
 */
export function currentSchema(read) {
  const table = read(METHODS_FILE);
  const bindings = read(BINDINGS_FILE);
  if (table === undefined || bindings === undefined) {
    throw new Error(`${METHODS_FILE} and ${BINDINGS_FILE} must both exist`);
  }
  return renderSchema(JSON.parse(table), bindings);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // `--root` points the script at another tree, so the rule itself can be tested.
  const rootFlag = process.argv.indexOf('--root');
  const root = rootFlag === -1 ? ROOT : resolve(process.argv[rootFlag + 1]);
  const onDisk = (/** @type {string} */ file) => {
    try {
      return readFileSync(join(root, file), 'utf8');
    } catch {
      return undefined;
    }
  };
  if (process.argv.includes('--check')) {
    // A drift check reads the index, so it judges the tree a commit or merge
    // records and not whichever half another session has open.
    const index = (/** @type {string} */ file) => trackedText(root, file);
    let failure = null;
    try {
      for (const [file, current] of [
        [SCHEMA_FILE, currentSchema],
        [JSON_SCHEMA_FILE, currentJsonSchema],
      ]) {
        if (current(index) !== index(file)) {
          failure = `${file} is older than the method table or the engine's records. Run: node scripts/generate-link-schema.mjs`;
          break;
        }
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (failure) {
      console.error(failure);
      process.exit(1);
    }
  } else {
    writeFileSync(join(root, SCHEMA_FILE), currentSchema(onDisk));
    writeFileSync(join(root, JSON_SCHEMA_FILE), currentJsonSchema(onDisk));
  }
}
