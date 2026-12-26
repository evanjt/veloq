// Names every property of a calendar event that the source publishes and the
// engine's field table lacks, so a new field is decided on before it is shown
// or sent. The published document is not in this repository: give its path,
// or let the script read it from the source.
//
//   node measure/calendar-event-fields.mjs [path to openapi.json]
//
// Exits 1 when the table lacks a published property, 0 when it holds them all.
// The table's own fields that the document does not publish are listed too,
// as a note: the source sends some it does not document.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TABLE = 'modules/veloqrs/rust/veloqrs/src/persistence/calendar_fields.rs';
const DOCUMENT = 'https://intervals.icu/api/v1/docs';
const SCHEMAS = ['Event', 'EventEx'];

/** The field names in `EVENT_FIELDS`, read from the Rust source. */
function tableFields() {
  const source = readFileSync(join(ROOT, TABLE), 'utf8');
  const start = source.indexOf('pub(crate) const EVENT_FIELDS');
  const end = source.indexOf('];', start);
  if (start < 0 || end < 0) throw new Error(`no EVENT_FIELDS table in ${TABLE}`);
  return new Set([...source.slice(start, end).matchAll(/field\("([^"]+)"/g)].map((m) => m[1]));
}

async function document(path) {
  if (path) return JSON.parse(readFileSync(path, 'utf8'));
  const answer = await fetch(DOCUMENT);
  if (!answer.ok) throw new Error(`${DOCUMENT} answered ${answer.status}`);
  return answer.json();
}

const table = tableFields();
const schemas = (await document(process.argv[2])).components?.schemas ?? {};
const published = new Set();
let lacking = 0;
for (const name of SCHEMAS) {
  const properties = Object.keys(schemas[name]?.properties ?? {});
  if (properties.length === 0) throw new Error(`the document has no ${name} schema`);
  properties.forEach((p) => published.add(p));
  const missing = properties.filter((p) => !table.has(p));
  lacking += missing.length;
  console.log(`${name}: ${properties.length} published, ${missing.length} not in the table`);
  for (const p of missing) console.log(`  missing: ${p}`);
}
const unpublished = [...table].filter((f) => !published.has(f));
if (unpublished.length) console.log(`In the table and not published: ${unpublished.join(', ')}`);
process.exit(lacking ? 1 : 0);
