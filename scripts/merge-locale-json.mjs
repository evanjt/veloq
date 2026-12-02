#!/usr/bin/env node
// Git merge driver for a locale file: `%O %A %B`, the result written to %A.
//
// Two builds that add different keys to one object only conflict as text
// because both insert at the same line. Parsed, it is a union. A key only one
// side changed takes that side's value, and a key only one side deleted stays
// deleted. Where both sides changed one key to different values the file is
// left as git's conflict for a hand. Keys keep this side's order, and a key the
// other side added goes after the key that preceded it there.

import { readFileSync, writeFileSync } from 'node:fs';

const [basePath, oursPath, theirsPath] = process.argv.slice(2);

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

class Conflict extends Error {}

function read(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    console.error(`merge-locale-json: ${path} is not JSON, so it is left as a conflict`);
    process.exit(1);
  }
}

const ABSENT = Symbol('absent');
const at = (record, key) => (isRecord(record) && key in record ? record[key] : ABSENT);

/** Keys of `ours`, then each key only `theirs` has, placed after its predecessor there. */
function keyOrder(ours, theirs) {
  const order = Object.keys(ours);
  let previous = null;
  for (const key of Object.keys(theirs)) {
    if (!order.includes(key)) {
      order.splice(previous === null ? 0 : order.indexOf(previous) + 1, 0, key);
    }
    previous = key;
  }
  return order;
}

function mergeValue(base, ours, theirs, where) {
  if (same(ours, theirs)) return ours;
  if (same(ours, base)) return theirs;
  if (same(theirs, base)) return ours;
  if (ours === ABSENT || theirs === ABSENT) throw new Conflict(where);
  if (isRecord(ours) && isRecord(theirs)) return mergeRecord(base, ours, theirs, where);
  if (Array.isArray(ours) && Array.isArray(theirs)) return mergeList(base, ours, theirs, where);
  throw new Conflict(where);
}

function mergeRecord(base, ours, theirs, where) {
  const out = {};
  for (const key of keyOrder(ours, theirs)) {
    const value = mergeValue(at(base, key), at(ours, key), at(theirs, key), `${where}.${key}`);
    if (value !== ABSENT) out[key] = value;
  }
  return out;
}

/** A list of plain values is a set in order: both sides' additions, minus either side's removals. */
function mergeList(base, ours, theirs, where) {
  const all = [...ours, ...theirs, ...(Array.isArray(base) ? base : [])];
  if (all.some((v) => typeof v === 'object' && v !== null)) throw new Conflict(where);
  const old = Array.isArray(base) ? base : [];
  const dropped = new Set(old.filter((v) => !ours.includes(v) || !theirs.includes(v)));
  const out = ours.filter((v) => !dropped.has(v));
  let previous = null;
  for (const v of theirs) {
    if (!out.includes(v) && !dropped.has(v)) {
      out.splice(previous === null ? 0 : out.indexOf(previous) + 1, 0, v);
    }
    if (out.includes(v)) previous = v;
  }
  return out;
}

const ours = read(oursPath);
let merged;
try {
  const top = isRecord(ours) ? mergeRecord : mergeValue;
  merged =
    top === mergeRecord
      ? mergeRecord(read(basePath), ours, read(theirsPath), '')
      : mergeValue(read(basePath), ours, read(theirsPath), '');
} catch (error) {
  if (!(error instanceof Conflict)) throw error;
  console.error(
    `merge-locale-json: both sides changed ${error.message || 'the file'}, so it is left as a conflict`
  );
  process.exit(1);
}

const flatList = Array.isArray(merged) && merged.every((v) => typeof v !== 'object');
const text = flatList
  ? `[${merged.map((v) => JSON.stringify(v)).join(', ')}]`
  : JSON.stringify(merged, null, 2);
writeFileSync(oursPath, `${text}\n`);
