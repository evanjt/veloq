/**
 * Scenario: a client that does not run the page's formatting code reads each measurement's unit
 * from `schema.json`, which takes the unit the engine declares beside the field.
 * Expected behaviour: the feed card, activity summary, period stats, day load and wellness day
 * name the unit of every numeric field, and a unit removed from the engine leaves its field
 * unitless. The fields still without a unit are held by a guard, not by a count here.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/generate-link-schema.mjs');
const METHODS = 'web/connect/methods.json';
const BINDINGS = 'modules/veloqrs/src/generated/veloqrs.ts';
const COMMITTED = join(REPO, 'web/connect/schema.json');

/** The types whose every numeric field is a measurement the page draws. */
const MEASURED = [
  'FfiFeedCard',
  'FfiActivitySummary',
  'FfiPeriodStats',
  'FfiDayLoad',
  'FfiWellnessDay',
];

type Property = {
  type?: string;
  anyOf?: Property[];
  items?: Property;
  unit?: string | { $ref: string };
};

type Schema = {
  $defs: Record<string, { properties?: Record<string, Property> }>;
  unitless: string[];
};

function isNumeric(property: Property): boolean {
  if (property.type === 'number') return true;
  if (property.type === 'array') return property.items !== undefined && isNumeric(property.items);
  return (property.anyOf ?? []).some(isNumeric);
}

function generateFrom(bindings: string): Schema {
  const root = mkdtempSync(join(tmpdir(), 'link-units-'));
  try {
    mkdirSync(join(root, 'web/connect'), { recursive: true });
    mkdirSync(join(root, BINDINGS, '..'), { recursive: true });
    cpSync(join(REPO, METHODS), join(root, METHODS));
    writeFileSync(join(root, BINDINGS), bindings);
    execFileSync('node', [SCRIPT, '--root', root], { stdio: 'pipe' });
    return JSON.parse(readFileSync(join(root, 'web/connect/schema.json'), 'utf8'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The bindings with the unit line removed from one field's doc comment. */
function withoutUnit(bindings: string, type: string, field: string): string {
  const start = bindings.indexOf(`export type ${type} = {`);
  const fieldAt = start + bindings.slice(start).search(new RegExp(`^  ${field}\\??: `, 'm'));
  const docStart = bindings.lastIndexOf('/**', fieldAt);
  const doc = bindings.slice(docStart, fieldAt);
  const stripped = doc.replace(/^\s*\* Unit: .*\n/m, '');
  return bindings.slice(0, docStart) + stripped + bindings.slice(fieldAt);
}

const committed = JSON.parse(readFileSync(COMMITTED, 'utf8')) as Schema;

it('names the unit of every numeric field of the measured types', () => {
  const missing: string[] = [];
  for (const name of MEASURED) {
    for (const [field, property] of Object.entries(committed.$defs[name].properties ?? {})) {
      if (isNumeric(property) && property.unit === undefined) missing.push(`${name}.${field}`);
    }
  }
  expect(missing).toEqual([]);
});

it('takes each unit from the engine declaration beside the field', () => {
  const unitOf = (type: string, field: string) => committed.$defs[type].properties?.[field]?.unit;
  expect(unitOf('FfiFeedCard', 'distance')).toBe('metre');
  expect(unitOf('FfiFeedCard', 'movingTime')).toBe('second');
  expect(unitOf('FfiFeedCard', 'avgHr')).toBe('beat_per_minute');
  expect(unitOf('FfiFeedCard', 'averageWeatherTemp')).toBe('degree_celsius');
  expect(unitOf('FfiActivitySummary', 'averageSpeed')).toBe('metre_per_second');
  expect(unitOf('FfiActivitySummary', 'averageCadence')).toEqual({
    $ref: '#/$defs/FfiCadenceUnit',
  });
  expect(unitOf('FfiPeriodStats', 'totalTss')).toBe('tss');
  expect(unitOf('FfiDayLoad', 'date')).toBe('iso_date');
  expect(unitOf('FfiWellnessDay', 'weight')).toBe('kilogram');
});

it('leaves a field unitless when the engine no longer declares its unit', () => {
  const bindings = readFileSync(join(REPO, BINDINGS), 'utf8');
  const declared = generateFrom(bindings);
  expect(declared.$defs.FfiFeedCard.properties?.distance?.unit).toBe('metre');

  const undeclared = generateFrom(withoutUnit(bindings, 'FfiFeedCard', 'distance'));
  expect(undeclared.$defs.FfiFeedCard.properties?.distance?.unit).toBeUndefined();
  expect(undeclared.unitless).toContain('FfiFeedCard.distance');
});

describe('the unit guard', () => {
  const GUARD = join(REPO, 'scripts/check-link-schema-units.mjs');

  function run(unitless: string[], allowed: string[]) {
    const root = mkdtempSync(join(tmpdir(), 'link-unit-guard-'));
    try {
      mkdirSync(join(root, 'web/connect'), { recursive: true });
      mkdirSync(join(root, 'scripts/lib'), { recursive: true });
      writeFileSync(join(root, 'web/connect/schema.json'), JSON.stringify({ unitless }));
      writeFileSync(join(root, 'scripts/lib/linkSchemaUnitless.json'), JSON.stringify(allowed));
      return spawnSync('node', [GUARD, '--root', root], { encoding: 'utf8' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('passes when the unitless fields are the listed ones', () => {
    expect(run(['FfiLap.secs'], ['FfiLap.secs']).status).toBe(0);
  });

  it('names a numeric field that declares no unit and is not listed', () => {
    const result = run(['FfiLap.secs', 'FfiLap.gear'], ['FfiLap.secs']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FfiLap.gear');
  });

  it('names a listed field that has since declared a unit', () => {
    const result = run([], ['FfiLap.secs']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FfiLap.secs');
  });
});
