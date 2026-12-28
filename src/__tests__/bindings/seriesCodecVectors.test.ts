/**
 * Scenario: the engine answers a chart series in the store's quantised
 * encoding and the link page decodes it. The vectors are the file the Rust
 * codec suite encodes to, byte for byte, so a change to the encoding on either
 * side fails both suites.
 *
 * Expected behaviour: every vector decodes to its samples with a gap as NaN, a
 * series cut short or with a wrong frame decodes to nothing, and a packed
 * stream answer draws the chart the float answer draws.
 */

import fs from 'fs';
import path from 'path';

import { chartDataOf, packedOf } from '../../../web/connect/activity';
import { decodeSeries } from '../../../modules/veloqrs/src/series';
import { encodeSeries } from '../__shared__/seriesBytes';

interface Vector {
  name: string;
  scale: number;
  values: (number | null)[];
  bytes: number[];
}

const VECTORS: Vector[] = JSON.parse(
  fs.readFileSync(
    path.join(
      __dirname,
      '../../../modules/veloqrs/rust/veloqrs/tests/fixtures/series_codec_vectors.json'
    ),
    'utf-8'
  )
).cases;

const base64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
const floats = (values: number[]) => {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return Buffer.from(view.buffer).toString('base64');
};

describe('the series stream the engine writes', () => {
  it('has vectors to read', () => {
    expect(VECTORS.length).toBeGreaterThan(0);
  });

  it.each(VECTORS.map((v) => [v.name, v] as const))('decodes %s', (_name, vector) => {
    const decoded = decodeSeries(new Uint8Array(vector.bytes));
    expect(decoded).toHaveLength(vector.values.length);
    decoded?.forEach((sample, at) => {
      const expected = vector.values[at];
      if (expected === null) expect(sample).toBeNaN();
      else expect(sample).toBeCloseTo(expected, 6);
    });
  });

  it.each(VECTORS.map((v) => [v.name, v] as const))(
    'refuses %s with any bit flipped',
    (_n, vector) => {
      for (let bit = 0; bit < vector.bytes.length * 8; bit++) {
        const bytes = new Uint8Array(vector.bytes);
        bytes[bit >> 3] ^= 1 << (bit & 7);
        expect(decodeSeries(bytes)).toBeNull();
      }
    }
  );

  it.each(VECTORS.map((v) => [v.name, v] as const))('refuses %s cut short', (_name, vector) => {
    for (let cut = 0; cut < vector.bytes.length; cut++) {
      expect(decodeSeries(new Uint8Array(vector.bytes.slice(0, cut)))).toBeNull();
    }
  });

  it.each(VECTORS.map((v) => [v.name, v] as const))(
    'writes %s as the demo phone does',
    (_name, vector) => {
      expect(Array.from(encodeSeries(vector.values, vector.scale))).toEqual(vector.bytes);
    }
  );

  it('refuses bytes that are not a series', () => {
    expect(decodeSeries(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(decodeSeries(new Uint8Array([]))).toBeNull();
  });

  it('reads an absent series as no samples', () => {
    expect(packedOf('')).toEqual([]);
  });

  it('draws a packed answer as the float answer of the same samples', () => {
    const whole = VECTORS.find((v) => v.name === 'whole numbers') as Vector;
    const samples = whole.values as number[];
    const timeVector = VECTORS.find((v) => v.name === 'a step larger than one byte') as Vector;
    const empty = '';
    const answer = (time: string, heartrate: string) => ({
      latlng: empty,
      time,
      altitude: empty,
      heartrate,
      watts: empty,
      cadence: empty,
      velocitySmooth: empty,
      distance: empty,
      gradeSmooth: empty,
      temp: empty,
      weatherTemp: empty,
      feelsLike: empty,
      windSpeed: empty,
      windGust: empty,
      windDeg: empty,
      wbal: empty,
      gap: empty,
      noElevation: false,
      elevationOwed: false,
    });
    const packed = chartDataOf(answer(base64(timeVector.bytes), base64(whole.bytes)), true);
    const asFloats = chartDataOf(
      answer(floats(timeVector.values as number[]), floats(samples)),
      false
    );
    expect(packed).not.toBeNull();
    expect(packed?.time).toEqual(asFloats?.time);
    expect(packed?.series.heartrate).toEqual(asFloats?.series.heartrate);
  });
});
