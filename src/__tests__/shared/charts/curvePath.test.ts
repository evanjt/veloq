/**
 * Scenario: a drawn curve must not run backwards in time or past the samples it
 * joins. A natural spline overshoots between samples, and on unevenly spaced
 * samples its control points fall back in x, so a flat eFTP trend drew above
 * its own values and a heart rate stream folded back on itself.
 *
 * Expected behaviour: for every piece between two samples, its control points
 * stay inside the box those two samples make, so x never falls and y never
 * leaves the band between them. The series are seeded so a failure reproduces,
 * and each one is drawn both whole and thinned the way a long stream is.
 */

import * as fc from 'fast-check';

import { curveLineSvg } from '@/shared/charts/curvePath';
import { minMaxBuckets } from '@/shared/charts/minMaxBuckets';
import type { XY } from '@/shared/charts/svgPath';

const SEED = 20261223;
const EPS = 1e-6;

interface Piece {
  from: XY;
  c1: XY;
  c2: XY;
  to: XY;
}

/** The pieces an SVG path string draws, a straight line being a cubic with its control points at its ends. */
function piecesOf(d: string): Piece[] {
  const tokens = d.match(/[MLC]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const pieces: Piece[] = [];
  let at: XY = { x: NaN, y: NaN };
  let i = 0;
  const point = (): XY => {
    const x = Number(tokens[i++]);
    const y = Number(tokens[i++]);
    return { x, y };
  };
  while (i < tokens.length) {
    const command = tokens[i++];
    if (command === 'M') {
      at = point();
    } else if (command === 'L') {
      const to = point();
      pieces.push({ from: at, c1: at, c2: to, to });
      at = to;
    } else if (command === 'C') {
      const c1 = point();
      const c2 = point();
      const to = point();
      pieces.push({ from: at, c1, c2, to });
      at = to;
    } else {
      throw new Error(`unexpected path command ${String(command)} in ${d}`);
    }
  }
  return pieces;
}

/** Samples with uneven gaps in x: each step moves x by 1 to 50 and holds y between -100 and 100. */
const samples = fc
  .array(
    fc.record({
      step: fc.integer({ min: 1, max: 50 }),
      y: fc.integer({ min: -100, max: 100 }),
    }),
    { minLength: 2, maxLength: 80 }
  )
  .map((steps) => {
    let x = 0;
    return steps.map(({ step, y }) => {
      x += step;
      return { x, y };
    });
  });

function expectDrawnInsideItsSamples(points: readonly XY[]): void {
  const d = curveLineSvg(points);
  expect(d).not.toBeNull();
  const pieces = piecesOf(d!);
  expect(pieces).toHaveLength(points.length - 1);

  pieces.forEach((piece, k) => {
    const a = points[k]!;
    const b = points[k + 1]!;
    expect(piece.from).toEqual(a);
    expect(piece.to).toEqual(b);

    const lo = Math.min(a.y, b.y) - EPS;
    const hi = Math.max(a.y, b.y) + EPS;
    for (const c of [piece.c1, piece.c2]) {
      expect(c.x).toBeGreaterThanOrEqual(a.x - EPS);
      expect(c.x).toBeLessThanOrEqual(b.x + EPS);
      expect(c.y).toBeGreaterThanOrEqual(lo);
      expect(c.y).toBeLessThanOrEqual(hi);
    }
  });
}

describe('curveLineSvg', () => {
  it('draws every piece inside its two samples, whole and thinned, on uneven x', () => {
    fc.assert(
      fc.property(samples, fc.integer({ min: 2, max: 40 }), (whole, buckets) => {
        expectDrawnInsideItsSamples(whole);

        const xs = whole.map((p) => p.x);
        const ys = whole.map((p) => p.y);
        const thinned = minMaxBuckets(xs, ys, buckets).map((i) => whole[i]!);
        expectDrawnInsideItsSamples(thinned);
      }),
      { seed: SEED, numRuns: 300 }
    );
  });
});
