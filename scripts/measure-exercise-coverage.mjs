#!/usr/bin/env node
/**
 * Measures how many records of an exercise catalogue name one FIT exercise pair.
 *
 * Usage: node scripts/measure-exercise-coverage.mjs [--plain] [--list TIER] FILE.json...
 * Each file is an array of { id, name, aliases?, equipment?, muscles? }, where equipment and
 * muscles use the engine's slugs. A record falls in the first tier that holds:
 *   exact      its name or an alias has the same words as one FIT label
 *   equipment  the same words once equipment is taken out of both, and the equipment agrees
 *   ambiguous  either rule holds for more than one FIT pair
 *   category   only a FIT category's name is in the record's name
 *   none       nothing above
 * --plain sets aside case, plurals and word order only, without the synonyms in JOINED. The last
 * line counts the ambiguous records one pair would answer if a movement category (0 to 32) won
 * over the equipment families that repeat its labels.
 */
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const strength = join(
  dirname(fileURLToPath(import.meta.url)),
  '../modules/veloqrs/rust/veloqrs/src/strength'
);
const ROW =
  /\(\s*(\d+),\s*(\d+),\s*"([a-z0-9_]+)",\s*Equipment::(\w+),\s*(true|false),\s*(None|Some\(Region::\w+\)),?\s*\)/g;
const table = readFileSync(join(strength, 'catalogue_table.rs'), 'utf8');
const fit = [...table.matchAll(ROW)].map((m) => ({
  category: Number(m[1]),
  name: Number(m[2]),
  label: m[3],
  equipment: m[4].toLowerCase(),
  strength: m[6] !== 'None',
}));
const muscles = readFileSync(join(strength, 'muscles.rs'), 'utf8');
const categoryNames = new Map(
  [...muscles.matchAll(/^\s+(\d+) => "([^"]+)"\.into\(\)/gm)].map((m) => [Number(m[1]), m[2]])
);
const musclesBody = muscles.slice(muscles.indexOf('pub fn exercise_muscle_groups'));
const primaryOf = new Map(
  [...musclesBody.matchAll(/^\s+(\d+) => \(\s*&\[([^\]]*)\]/gm)].map((m) => [
    Number(m[1]),
    [...m[2].matchAll(/"([^"]+)"/g)].map((s) => s[1]),
  ])
);

const plain = process.argv.includes('--plain');
const JOINED = [
  [/\bpush ?ups?\b/g, 'pushup'],
  [/\bpress ?ups?\b/g, 'pushup'],
  [/\bpull ?ups?\b/g, 'pullup'],
  [/\bchin ?ups?\b/g, 'chinup'],
  [/\bsit ?ups?\b/g, 'situp'],
  [/\bstep ?ups?\b/g, 'stepup'],
  [/\bpull ?downs?\b/g, 'pulldown'],
  [/\bpush ?downs?\b/g, 'pressdown'],
  [/\bpress ?downs?\b/g, 'pressdown'],
  [/\bdead ?lifts?\b/g, 'deadlift'],
  [/\bflyes\b|\bflye\b|\bflies\b|\bflys\b/g, 'fly'],
  [/\bsingle\b/g, 'one'],
  [/\bez bar\b|\be z curl bar\b|\bez curl bar\b|\be z bar\b/g, 'ezbar'],
  [/\bkettle bell\b/g, 'kettlebell'],
  [/\b(stability|exercise|physio|swiss) ball\b/g, 'swissball'],
  [/\btricep\b/g, 'triceps'],
  [/\bbicep\b/g, 'biceps'],
  [/\blateral pulldown\b/g, 'lat pulldown'],
];
const DROPPED = new Set(['a', 'an', 'the', 'with', 'on', 'to', 'of', 'and', 'in', 'for', 'using']);
const KEEP_S = new Set(['triceps', 'biceps', 'press', 'cross', 'abs', 'lats', 'bus', 'glutes']);
const EQUIPMENT_WORDS = new Set(
  'barbell dumbbell kettlebell cable machine band banded resistance bodyweight body weight weighted'.split(
    ' '
  )
);

function words(text) {
  let t = text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!plain) for (const [from, to] of JOINED) t = t.replace(from, to);
  return t
    .split(' ')
    .filter((w) => w && !DROPPED.has(w))
    .map((w) =>
      w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !KEEP_S.has(w) ? w.slice(0, -1) : w
    );
}
const key = (list) => [...new Set(list)].sort().join(' ');
const bare = (list) => list.filter((w) => !EQUIPMENT_WORDS.has(w));

const byWords = new Map();
const byBare = new Map();
const add = (map, k, e) => k && map.set(k, [...(map.get(k) ?? []), e]);
for (const e of fit) {
  const w = words(e.label);
  add(byWords, key(w), e);
  add(byBare, `${e.equipment}|${key(bare(w))}`, e);
}

function categoryOf(list) {
  const have = new Set(list);
  const hits = [...categoryNames]
    .map(([id, name]) => [id, words(name)])
    .filter(([, w]) => w.length && w.every((x) => have.has(x)));
  return hits.sort((a, b) => b[1].length - a[1].length)[0]?.[0];
}

function place(record) {
  const names = [record.name, ...(record.aliases ?? [])].map(words);
  let several = null;
  for (const w of names) {
    const hit = byWords.get(key(w));
    if (hit?.length === 1) return { tier: 'exact', pairs: hit };
    several ??= hit;
  }
  if (several) return { tier: 'ambiguous', pairs: several };
  for (const w of names) {
    const pairs = [
      ...new Set((record.equipment ?? []).flatMap((q) => byBare.get(`${q}|${key(bare(w))}`) ?? [])),
    ];
    if (pairs.length === 1) return { tier: 'equipment', pairs };
    if (pairs.length) several ??= pairs;
  }
  if (several) return { tier: 'ambiguous', pairs: several };
  const category = names.map(categoryOf).find((c) => c !== undefined);
  return category === undefined
    ? { tier: 'none', pairs: [] }
    : { tier: 'category', pairs: [], category };
}

const args = process.argv.slice(2).filter((a) => a !== '--plain');
const at = args.indexOf('--list');
const list = at < 0 ? null : args.splice(at, 2)[1];
const strengthPairs = fit.filter((e) => e.strength).length;
const pct = (n, of) => `${n} (${of ? ((100 * n) / of).toFixed(1) : '0.0'} %)`;
console.log(`FIT pairs ${fit.length}, with a body region ${strengthPairs}`);
for (const file of args) {
  const records = JSON.parse(readFileSync(file, 'utf8'));
  const tiers = { exact: 0, equipment: 0, ambiguous: 0, category: 0, none: 0 };
  const reached = new Set();
  let settled = 0;
  let compared = 0;
  let agreed = 0;
  for (const r of records) {
    const p = place(r);
    tiers[p.tier] += 1;
    if (p.tier === list)
      console.log(`  ${r.name} -> ${p.pairs.map((e) => e.label).join(', ') || p.category}`);
    if (p.tier === 'ambiguous' && p.pairs.filter((e) => e.category <= 32).length === 1)
      settled += 1;
    if (p.tier !== 'exact' && p.tier !== 'equipment') continue;
    const [pair] = p.pairs;
    reached.add(pair);
    const ours = primaryOf.get(pair.category) ?? [];
    if (ours.length && r.muscles?.length) {
      compared += 1;
      if (r.muscles.some((m) => ours.includes(m))) agreed += 1;
    }
  }
  console.log(`${basename(file, '.json')}: ${records.length} records`);
  for (const [tier, n] of Object.entries(tiers))
    console.log(`  ${tier.padEnd(10)} ${pct(n, records.length)}`);
  console.log(`  one pair   ${pct(tiers.exact + tiers.equipment, records.length)}`);
  console.log(
    `  FIT reached ${pct(reached.size, fit.length)}, with a region ${pct([...reached].filter((e) => e.strength).length, strengthPairs)}`
  );
  console.log(`  a primary muscle shared ${pct(agreed, compared)} of ${compared}`);
  console.log(`  ambiguous, one movement category ${settled}`);
}
