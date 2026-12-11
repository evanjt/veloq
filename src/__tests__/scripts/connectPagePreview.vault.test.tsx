/**
 * Scenario: the connect page draws a track from the preview line the phone sends.
 *
 * Expected behaviour: the line is fit to the thumbnail's box, north up, and an empty or
 * single-point line draws nothing. A sport names its family.
 */

import { THUMB, sportMark, trackShape } from '../../../web/connect/preview';
import vectors from '../../../modules/veloqrs/rust/veloqrs/tests/fixtures/track_codec_vectors.json';

type Case = { name: string; bytes: number[] };

function previewOf(name: string): string {
  const found = (vectors.cases as Case[]).find((c) => c.name === name);
  if (!found) throw new Error(`no vector ${name}`);
  return Buffer.from(found.bytes).toString('base64');
}

const ELEVATED = 'every point carries elevation';

function numbersIn(path: string): number[] {
  return (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
}

describe('trackShape', () => {
  it('fits the line inside the thumbnail', () => {
    const shape = trackShape(previewOf(ELEVATED));
    expect(shape).not.toBeNull();
    const numbers = numbersIn(shape!.path);
    expect(numbers.length).toBe(6);
    for (const n of numbers) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(THUMB);
    }
    expect(shape!.path.startsWith('M')).toBe(true);
    expect(shape!.start).toEqual([numbers[0], numbers[1]]);
    expect(shape!.end).toEqual([numbers[4], numbers[5]]);
  });

  it('fills the box along its longer side and keeps north up', () => {
    const shape = trackShape(previewOf(ELEVATED))!;
    const [startX, startY] = shape.start;
    const [endX, endY] = shape.end;
    expect(endY).toBeLessThan(startY);
    expect(endX).toBeGreaterThan(startX);
    const ys = numbersIn(shape.path).filter((_, at) => at % 2 === 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(THUMB - 8, 0);
  });

  it('draws nothing for an empty or single-point line', () => {
    expect(trackShape(previewOf('empty'))).toBeNull();
    expect(trackShape(previewOf('single point without elevation'))).toBeNull();
  });
});

describe('sportMark', () => {
  it('names the family of a sport', () => {
    expect(sportMark('VirtualRide').family).toBe('ride');
    expect(sportMark('Hike').family).toBe('walk');
    expect(sportMark(null).family).toBe('other');
  });
});
