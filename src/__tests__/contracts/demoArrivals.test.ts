/**
 * Scenario: the demo staging lands a first sync on its reference day, and the Rust test that proves
 * the re-cut replays a stored copy of those tracks. A staging change that is not stored again
 * leaves the engine proving a start the demo no longer makes.
 *
 * Expected behaviour: the stored tracks are the ones the staging lands.
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

import { stagedDemoArrivals } from '../__shared__/demoArrivals';

const ROOT = path.join(__dirname, '../../..');

describe('the engine replays the demo start the staging lands', () => {
  // The Rust test that proves the re-cut reads these tracks, so they must be
  // what the demo staging lands. UPDATE_DEMO_ARRIVALS=1 writes them afresh.
  const FIXTURE = path.join(
    ROOT,
    'modules/veloqrs/rust/veloqrs/tests/fixtures/demo_arrivals.json.gz'
  );
  const REFERENCE_NOW = '2026-12-26T15:37:00';

  it('holds the first sync of its reference day, both arrivals', () => {
    const staged = stagedDemoArrivals(REFERENCE_NOW);
    if (process.env.UPDATE_DEMO_ARRIVALS === '1') {
      fs.writeFileSync(FIXTURE, zlib.gzipSync(JSON.stringify(staged), { level: 9 }));
    }
    const stored = JSON.parse(zlib.gunzipSync(fs.readFileSync(FIXTURE)).toString('utf8'));
    expect(stored).toEqual(staged);
  });
});
