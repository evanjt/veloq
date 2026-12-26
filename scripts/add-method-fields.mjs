#!/usr/bin/env node
// Adds `fields` to each row of web/connect/methods.json and its Python copy: the method's
// parameters (name, depth, type, unit, required, doc), read from web/connect/schema.json.
// The engine renders methods.json before the schema exists, so this runs after it. The rules are
// those of `fields` in veloq-cli's methods.rs, which `veloq methods NAME` prints from.
//
// Usage: node scripts/add-method-fields.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const METHODS_FILES = ['web/connect/methods.json', 'python/veloq/src/veloq/methods.json'];
const SCHEMA_FILE = 'web/connect/schema.json';
/** How deep a nested record is spelled out. */
const DEPTH = 3;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The keys in byte order, which is how the engine's JSON writer orders them. */
const sortedKeys = (object) => Object.keys(object).sort();

export function methodFields(schema, method) {
  const definition = (node) => {
    const name = node?.$ref?.replace(/^#\/\$defs\//, '');
    return name && node.$ref.startsWith('#/$defs/') ? { name, def: schema.$defs[name] } : null;
  };
  const resolve = (node) => {
    const ref = definition(node);
    if (ref) return { name: ref.name, inner: resolve(ref.def).inner };
    if (Array.isArray(node?.anyOf)) {
      const kept = node.anyOf.filter((option) => option.type !== 'null');
      if (kept.length === 1) return resolve(kept[0]);
    }
    return { name: null, inner: node };
  };
  const oneLine = (text) => text.split('\n\n')[0].split(/\s+/).filter(Boolean).join(' ');
  const kindOf = (node) => {
    const { name, inner } = resolve(node);
    if (Array.isArray(inner?.enum) && inner.enum.every((v) => typeof v === 'string')) {
      return `one of ${inner.enum.join(', ')}`;
    }
    if (inner?.type === 'array') return `${kindOf(inner.items)}[]`;
    if (inner?.type === 'object') return name ?? 'object';
    if (typeof inner?.type === 'string') return inner.type;
    return name ?? 'any';
  };
  const recordOf = (node) => {
    const { name, inner } = resolve(node);
    if (inner?.type === 'array') return recordOf(inner.items);
    return isObject(inner?.properties) ? { name, record: inner } : null;
  };
  const out = [];
  const walk = (record, depth, open) => {
    if (!isObject(record?.properties)) return;
    const required = Array.isArray(record.required) ? record.required : [];
    for (const name of sortedKeys(record.properties)) {
      const property = record.properties[name];
      const { inner } = resolve(property);
      const text = [
        property?.description,
        inner?.description,
        definition(property)?.def?.description,
      ];
      const doc = text.find((t) => typeof t === 'string');
      const unit = [property?.unit, inner?.unit, inner?.items?.unit].find(
        (u) => typeof u === 'string'
      );
      out.push({
        name,
        depth,
        type: kindOf(property),
        unit: unit ?? null,
        required: required.includes(name),
        doc: doc === undefined ? '' : oneLine(doc),
      });
      const nested = recordOf(property);
      if (nested) {
        const key = nested.name ?? name;
        if (depth + 1 < DEPTH && !open.includes(key)) {
          walk(nested.record, depth + 1, [...open, key]);
        }
      }
    }
  };
  const row = schema.methods.find((m) => m.name === method);
  const root = row && recordOf(row.params);
  if (root) walk(root.record, 0, [root.name ?? '']);
  return out;
}

/**
 * `methodsText` with `fields` on each row, between `example` and `hold` where the engine's writer
 * puts it. The text is edited in place, because rewriting it would turn `46.0` into `46`.
 */
export function withFields(methodsText, schema) {
  const bare = methodsText.replace(/\n {6}"fields": (?:\[\]|\[\n[\s\S]*?\n {6}\]),/g, '');
  return bare.replace(/\n {4}\{\n([\s\S]*?)\n {4}\}/g, (row, body) => {
    const name = /\n? {6}"name": "([^"]+)"/.exec(body)?.[1];
    if (!name) return row;
    const fields = JSON.stringify(methodFields(schema, name), null, 2).replace(/\n/g, '\n      ');
    const at = body.search(/(^|\n) {6}"hold":/);
    const cut = body[at] === '\n' ? at + 1 : at;
    return `\n    {\n${body.slice(0, cut)}      "fields": ${fields},\n${body.slice(cut)}\n    }`;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const schema = JSON.parse(readFileSync(join(ROOT, SCHEMA_FILE), 'utf8'));
  for (const file of METHODS_FILES) {
    const path = join(ROOT, file);
    writeFileSync(path, withFields(readFileSync(path, 'utf8'), schema));
  }
}
