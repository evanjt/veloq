/**
 * Scenario: a part's provenance is read by `ride_parts::origin_of`, and the guard counted it as a
 * second judge of a ride's source, so every new reader of a part's origin failed the landing.
 * Expected behaviour: a path-qualified `ride_parts::origin_of` is not a site, a bare key
 * `origin_of(` still is, and a migration holds its own ceiling.
 */
import { resolve } from 'node:path';

import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const GUARD = resolve(__dirname, '../../../scripts/check-ride-holder-sites.mjs');
const SRC = 'modules/veloqrs/rust/veloqrs/src';

afterAll(removeTrees);

function run(files: Record<string, string>, ceilings: Record<string, number>) {
  const root = writeTree(
    { 'config/suite-ceilings.json': JSON.stringify(ceilings), ...files },
    { prefix: 'ride-holder-' }
  );
  return runScript(GUARD, ['--root', root]);
}

describe('check-ride-holder-sites', () => {
  it('does not count a part provenance read as a source judge', () => {
    const result = run(
      {
        [`${SRC}/persistence/reader.rs`]:
          'fn f() {\n    let o = ride_parts::origin_of(conn, id, Part::Track);\n    let p = crate::persistence::ride_parts::origin_of(\n        conn, id, Part::Laps);\n}\n',
      },
      {}
    );
    expect(result.output).toBe('');
    expect(result.status).toBe(0);
  });

  it('does not count a bare origin_of imported from ride_parts', () => {
    const result = run(
      {
        [`${SRC}/persistence/reader.rs`]:
          'fn f() {\n    use crate::persistence::ride_parts::{Part, origin_of};\n    let o = origin_of(conn, id, Part::Track);\n}\n',
      },
      {}
    );
    expect(result.output).toBe('');
    expect(result.status).toBe(0);
  });

  it('still counts a bare key origin_of call', () => {
    const result = run(
      { [`${SRC}/persistence/reader.rs`]: 'fn f() {\n    let o = origin_of(id);\n}\n' },
      {}
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('reader.rs:2');
  });

  it('holds a migration at its own ceiling', () => {
    const file = `${SRC}/migrations/m20261223_000000_x.sql`;
    const body = "UPDATE t SET a = 1 WHERE k LIKE 'local-%' OR k LIKE 'src-%';\n";
    expect(run({ [file]: body }, {}).status).toBe(1);
    const held = run({ [file]: body }, { [`rideHolderSites:${file}`]: 2 });
    expect(held.output).toBe('');
    expect(held.status).toBe(0);
  });
});
