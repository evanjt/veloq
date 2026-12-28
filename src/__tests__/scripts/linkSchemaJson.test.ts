/**
 * Scenario: a client in another language reads the link's shapes from `schema.json`, written
 * beside `schema.d.ts` from the same method table and bindings.
 * Expected behaviour: every method's params and result resolve inside the document, the farewell
 * reasons are the engine's, and a reply the demo phone gives for `feed.page` validates against its
 * result under the 2020-12 validator.
 */

import Ajv from 'ajv/dist/2020';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { engineFarewellReasons } from '../__shared__/farewellReasons';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fileText } from '../__shared__/scriptFixture';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/generate-link-schema.mjs');
const METHODS = 'web/connect/methods.json';
const BINDINGS = 'modules/veloqrs/src/generated/veloqrs.ts';

let root: string;
let table: {
  protocol: number;
  minProtocol: number;
  askRecords: Record<string, Record<string, unknown>>;
  methods: {
    name: string;
    write: boolean;
    params: string;
    result: string;
    example: Record<string, unknown> | null;
  }[];
};
let schema: {
  protocol: number;
  minProtocol: number;
  farewells: { $ref: string };
  $defs: Record<
    string,
    { enum?: string[]; properties?: Record<string, unknown>; required?: string[] }
  >;
  methods: {
    name: string;
    write: boolean;
    item: { domain: string; argument: string } | null;
    params: { $ref: string };
    result: { $ref: string };
  }[];
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'link-schema-json-'));
  for (const file of [METHODS, BINDINGS]) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    cpSync(join(REPO, file), join(root, file));
  }
  execFileSync('node', [SCRIPT, '--root', root], { stdio: 'pipe' });
  table = JSON.parse(fileText(join(root, METHODS)));
  schema = JSON.parse(fileText(join(root, 'web/connect/schema.json')));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

it('lists every method with a params and result that resolve', () => {
  expect(schema.protocol).toBe(table.protocol);
  expect(schema.minProtocol).toBe(table.minProtocol);
  expect(schema.methods.map((m) => [m.name, m.write])).toEqual(
    table.methods.map((m) => [m.name, m.write])
  );
  for (const method of schema.methods) {
    for (const ref of [method.params.$ref, method.result.$ref]) {
      expect(ref).toMatch(/^#\/\$defs\//);
      expect(schema.$defs[ref.slice('#/$defs/'.length)]).toBeDefined();
    }
  }
});

it('compiles as a 2020-12 document and takes the demo feed page', () => {
  const { $schema, ...document } = schema as typeof schema & { $schema: string };
  expect($schema).toBe('https://json-schema.org/draft/2020-12/schema');
  // The document carries the protocol's own keywords (`protocol`, `units`, `unit`), which a JSON
  // Schema validator ignores by specification, so unknown keywords are not an error here.
  const ajv = new Ajv({ strictSchema: false });
  ajv.addSchema(document, 'link');
  const entry = schema.methods.find((m) => m.name === 'feed.page')!;
  const validate = ajv.getSchema(`link${entry.result.$ref}`)!;
  const reply = JSON.parse(JSON.stringify(demoResults()['feed.page']));
  expect(validate(reply)).toBe(true);
  expect(validate({ ...reply, cards: 'none' })).toBe(false);
});

/** The definitions a schema reaches through its `$ref`s, each visited once. */
function definitionsReachedFrom(
  node: unknown,
  defs: typeof schema.$defs,
  seen = new Set<string>()
): (typeof schema.$defs)[string][] {
  if (Array.isArray(node)) return node.flatMap((item) => definitionsReachedFrom(item, defs, seen));
  if (node === null || typeof node !== 'object') return [];
  const ref = (node as { $ref?: unknown }).$ref;
  if (typeof ref === 'string') {
    const name = ref.slice('#/$defs/'.length);
    if (seen.has(name)) return [];
    seen.add(name);
    return [defs[name]!, ...definitionsReachedFrom(defs[name], defs, seen)];
  }
  return Object.values(node).flatMap((child) => definitionsReachedFrom(child, defs, seen));
}

it('gives an answer about one item no figure read off the whole library', () => {
  const itemMethods = schema.methods.filter((m) => m.item !== null);
  expect(itemMethods.map((m) => m.name)).toEqual(
    expect.arrayContaining([
      'activity.detail',
      'activity.sections',
      'route.detail',
      'section.detail',
    ])
  );
  const carried: string[] = [];
  for (const method of itemMethods) {
    const root = schema.$defs[method.result.$ref.slice('#/$defs/'.length)]!;
    for (const name of ['activityCount', 'sectionCount']) {
      if (root.properties?.[name]) carried.push(`${method.name} carries ${name} at its top`);
    }
    for (const def of [root, ...definitionsReachedFrom(root, schema.$defs)]) {
      for (const name of ['rankScore', 'sportRankScore']) {
        if (def.properties?.[name]) carried.push(`${method.name} carries ${name}`);
      }
    }
  }
  expect(carried).toEqual([]);
});

it('takes the demo answers to the item reads, which carry none of the figures an item answer leaves out', () => {
  const { $schema: _schema, ...document } = schema as typeof schema & { $schema: string };
  const ajv = new Ajv({ strictSchema: false });
  ajv.addSchema(document, 'link');
  const demo = demoResults() as Record<string, unknown>;
  for (const name of ['activity.detail', 'activity.sections', 'route.detail', 'section.detail']) {
    const method = schema.methods.find((m) => m.name === name)!;
    const validate = ajv.getSchema(`link${method.result.$ref}`)!;
    const reply = JSON.parse(JSON.stringify(demo[name]));
    expect([name, validate(reply), validate.errors?.map((e) => e.instancePath)]).toEqual([
      name,
      true,
      undefined,
    ]);
  }
});

it('names the farewell reasons the engine declares, in the spelling the line carries', () => {
  const name = schema.farewells.$ref.slice('#/$defs/'.length);
  expect(schema.$defs[name]?.enum).toEqual(engineFarewellReasons());
});

describe('what an ask is required to carry', () => {
  const nameOf = (ref: string) => ref.slice('#/$defs/'.length);
  const validator = () => {
    const { $schema: _schema, ...document } = schema as typeof schema & { $schema: string };
    const ajv = new Ajv({ strictSchema: false });
    ajv.addSchema(document, 'link');
    return (name: string) => ajv.getSchema(`link#/$defs/${name}`)!;
  };
  const paramsOf = (method: string) =>
    nameOf(schema.methods.find((m) => m.name === method)!.params.$ref);

  it('requires nothing of an ask the engine takes as `{}`, and not what an optional field holds', () => {
    expect(schema.$defs.FfiRoutesScreenQuery?.required).toEqual([]);
    expect(schema.$defs.FfiRouteFilters?.required).toEqual([]);
    expect(schema.$defs.FfiSectionFilters?.required).toEqual([]);
    expect(Object.keys(schema.$defs.FfiRoutesScreenQuery?.properties ?? {}).length).toBeGreaterThan(
      10
    );
    expect(validator()(paramsOf('routes.screen'))({})).toBe(true);
  });

  it('requires the three fields a nearby ask is refused without, and no more', () => {
    const name = paramsOf('nearby.places');
    expect(schema.$defs[name]?.required).toEqual(['latitude', 'longitude', 'sport']);
    const validate = validator()(name);
    const ask = { latitude: 46, longitude: 7, sport: 'Ride' };
    expect(validate(ask)).toBe(true);
    expect(validate({ latitude: 46, longitude: 7 })).toBe(false);
    expect(validate({ ...ask, packed: true, maxPoints: 10 })).toBe(true);
  });

  it('requires of every params record the fields its method example names, in the record order', () => {
    const wrong: string[] = [];
    for (const method of table.methods) {
      const record = schema.$defs[method.params]!;
      if (!method.example || !record.properties) continue;
      const named = Object.keys(method.example);
      const expected = Object.keys(record.properties).filter((field) => named.includes(field));
      if (JSON.stringify(record.required) !== JSON.stringify(expected)) wrong.push(method.name);
    }
    expect(wrong).toEqual([]);
    expect(table.methods.filter((m) => !m.example).map((m) => m.name)).toEqual([]);
  });

  it('marks a record held in an ask, and in no answer, from its own fields', () => {
    for (const name of Object.keys(table.askRecords)) expect(schema.$defs[name]).toBeDefined();
    const answered = new Set(
      definitionsReachedFrom(
        schema.methods.map((m) => m.result),
        schema.$defs
      )
    );
    expect(schema.$defs.FfiFeedFilters?.required).toEqual([
      'figures',
      'sports',
      'devices',
      'flags',
    ]);
    for (const [name, example] of Object.entries(table.askRecords)) {
      const record = schema.$defs[name]!;
      if (answered.has(record) || !record.properties) continue;
      expect(record.required).toEqual(
        Object.keys(record.properties).filter((field) => field in example)
      );
    }
  });

  it('keeps every field of an answer record required, since the engine writes them all', () => {
    const answers = schema.methods.map((m) => schema.$defs[nameOf(m.result.$ref)]!);
    const reached = [...answers, ...definitionsReachedFrom(answers, schema.$defs)];
    const asked = new Set(table.methods.map((m) => m.params));
    for (const record of reached) {
      if (!record.properties) continue;
      const name = Object.keys(schema.$defs).find((key) => schema.$defs[key] === record)!;
      if (asked.has(name)) continue;
      expect([name, record.required]).toEqual([name, Object.keys(record.properties)]);
    }
  });
});

it('says a data-carrying enum whose field is a plain enum, as the engine writes it', () => {
  const answer = schema.$defs.FfiPlanAnswer as unknown as { anyOf: unknown[] };
  expect(JSON.stringify(answer.anyOf[0])).toContain('"$ref":"#/$defs/FfiPlanOwner"');
  expect(schema.$defs.FfiPlanOwner!.enum).toEqual(['source', 'athlete']);
});

vaultIt('takes a place fit with the field names and units the engine writes', () => {
  const ajv = new Ajv({ strictSchema: false });
  const { $schema: _, ...document } = schema as typeof schema & { $schema: string };
  ajv.addSchema(document, 'link');
  const validate = ajv.getSchema('link#/$defs/FfiPlaceFit')!;
  expect(validate({ distance: { plannedMeters: 12000, placeMeters: 11800 } })).toBe(true);
  expect(validate({ workTime: { plannedSeconds: 240, bestSeconds: 251 } })).toBe(true);
  expect(validate('nearest')).toBe(true);
  expect(validate({ distance: { planned_meters: 12000, place_meters: 11800 } })).toBe(false);
  const fit = JSON.stringify(schema.$defs.FfiPlaceFit);
  expect(fit).toContain('"plannedMeters":{"type":"number","unit":"metre"}');
  expect(fit).toContain('"bestSeconds":{"type":"number","unit":"second"}');
});

vaultIt('refuses a variant field it cannot say in JSON, naming the enum, variant and field', () => {
  const dir = mkdtempSync(join(tmpdir(), 'link-schema-refuse-'));
  try {
    for (const file of [METHODS, BINDINGS]) {
      mkdirSync(join(dir, file, '..'), { recursive: true });
      cpSync(join(REPO, file), join(dir, file));
    }
    const bindingsPath = join(dir, BINDINGS);
    const bindings = fileText(bindingsPath);
    const read = 'return new FfiMapEmptyReason.Filtered({\n            mapped:';
    expect(bindings).toContain(read);
    writeFileSync(bindingsPath, bindings.replace(read, read.replace('mapped:', 'mappedCount:')));
    const run = spawnSync('node', [SCRIPT, '--root', dir], { encoding: 'utf8' });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(
      'FfiMapEmptyReason.Filtered: cannot say the field `mappedCount: FfiConverterUInt32.readFromCursor(c)` in JSON'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
