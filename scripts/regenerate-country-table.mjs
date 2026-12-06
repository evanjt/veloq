#!/usr/bin/env node
// Rewrites the engine's address-to-country table from the delegated-extended
// statistics the five regional internet registries publish.
//
// Output, under modules/veloqrs/rust/veloqrs/data/country/:
//   table.bin  little-endian: u32 n4, u32 n6, then n4 records of
//              (start u32, end u32, code 2 bytes), then n6 records of
//              (start u64, end u64, code 2 bytes) where start and end are the
//              leading 64 bits of the address; both arrays sorted by start,
//              non-overlapping, adjacent ranges with one code merged;
//   SNAPSHOT   the sources, their terms and the date taken.
//
// Usage: node scripts/regenerate-country-table.mjs [directory with the five
// downloaded files, to rebuild without the network]

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COUNTRY_SOURCE_MODULE,
  renderCountrySource,
  snapshotLicence,
} from './lib/countrySource.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'modules/veloqrs/rust/veloqrs/data/country');
const LICENCE = 'Free to download and use, with no warranty';

const SOURCES = [
  ['afrinic', 'https://ftp.afrinic.net/pub/stats/afrinic/delegated-afrinic-extended-latest'],
  ['apnic', 'https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest'],
  ['arin', 'https://ftp.arin.net/pub/stats/arin/delegated-arin-extended-latest'],
  ['lacnic', 'https://ftp.lacnic.net/pub/stats/lacnic/delegated-lacnic-extended-latest'],
  ['ripencc', 'https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest'],
];

async function load(name, url, dir) {
  if (dir) {
    const path = join(dir, `delegated-${name}-extended-latest`);
    if (existsSync(path)) return readFileSync(path, 'utf8');
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.text();
}

// Sort by start, clip a range that overlaps the one before, merge neighbours
// with one code. `bits` is the width of the key.
function normalise(ranges) {
  ranges.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out = [];
  for (const [start0, end, code] of ranges) {
    let start = start0;
    const last = out[out.length - 1];
    if (last && start <= last[1]) {
      if (end <= last[1]) continue;
      start = last[1] + 1n;
    }
    if (last && last[2] === code && last[1] + 1n === start) last[1] = end;
    else out.push([start, end, code]);
  }
  return out;
}

function v4(text) {
  return text.split('.').reduce((acc, part) => (acc << 8n) + BigInt(part), 0n);
}

function v6Prefix(text) {
  const [head, tail = null] = text.split('::');
  const groups = (s) => (s ? s.split(':') : []);
  const first = groups(head);
  const last = tail === null ? [] : groups(tail);
  const all = [...first, ...Array(8 - first.length - last.length).fill('0'), ...last];
  return all.slice(0, 4).reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g, 16)), 0n);
}

const dir = process.argv[2];
const four = [];
const six = [];
const dates = [];
for (const [name, url] of SOURCES) {
  const text = await load(name, url, dir);
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line === '') continue;
    const f = line.split('|');
    if (f[0] === '2' || f[0] === '2.3') {
      dates.push(f[5]);
      continue;
    }
    const [, cc, kind, value, count, , status] = f;
    if (status !== 'allocated' && status !== 'assigned') continue;
    if (!/^[A-Z]{2}$/.test(cc)) continue;
    if (kind === 'ipv4') {
      const start = v4(value);
      four.push([start, start + BigInt(count) - 1n, cc]);
    } else if (kind === 'ipv6') {
      const length = Number(count);
      const start = v6Prefix(value);
      const span = length >= 64 ? 0n : (1n << BigInt(64 - length)) - 1n;
      six.push([start, start + span, cc]);
    }
  }
}
const a = normalise(four);
const b = normalise(six);
const buffer = Buffer.alloc(8 + a.length * 10 + b.length * 18);
buffer.writeUInt32LE(a.length, 0);
buffer.writeUInt32LE(b.length, 4);
let at = 8;
for (const [s, e, c] of a) {
  buffer.writeUInt32LE(Number(s), at);
  buffer.writeUInt32LE(Number(e), at + 4);
  buffer.write(c, at + 8, 'ascii');
  at += 10;
}
for (const [s, e, c] of b) {
  buffer.writeBigUInt64LE(s, at);
  buffer.writeBigUInt64LE(e, at + 8);
  buffer.write(c, at + 16, 'ascii');
  at += 18;
}
writeFileSync(join(OUT, 'table.bin'), buffer);
const taken = dates.sort().at(-1);
const snapshot = [
  `taken ${taken.slice(0, 4)}-${taken.slice(4, 6)}-${taken.slice(6, 8)}`,
  'source the delegated-extended statistics of the five regional internet registries:',
  ...SOURCES.map(([, url]) => `  ${url}`),
  `licence ${LICENCE}`,
  '  the conditions of use are those in the APNIC file header; the other four registries publish',
  '  theirs as public statistics. The files record where a block was first allocated, not where an',
  '  address is in use.',
  'kept allocated and assigned blocks with a two-letter country code; IPv6 as /64 prefixes.',
  `ranges ${a.length} IPv4, ${b.length} IPv6`,
  '',
].join('\n');
writeFileSync(join(OUT, 'SNAPSHOT'), snapshot);
writeFileSync(join(ROOT, COUNTRY_SOURCE_MODULE), renderCountrySource(snapshotLicence(snapshot)));
console.log(`${buffer.length} bytes, ${a.length} IPv4 ranges, ${b.length} IPv6 ranges`);
