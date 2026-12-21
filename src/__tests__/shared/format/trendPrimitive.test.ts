/**
 * Scenario: the summary card and the home widget draw the same five metrics,
 * and every threshold was written out twice with nothing asserting the two
 * agreed. They matched until the card's wellness baselines were fixed and the
 * widget's were not.
 *
 * Expected behaviour: one primitive, one threshold table, and a test that
 * fails the day a threshold is changed on one surface and not the other.
 */

import {
  trendDirection,
  trendGlyph,
  trendIcon,
  trendOfMetric,
  trendVerdict,
} from '@/shared/format/trend';

describe('trendDirection', () => {
  it('reads a move on the deadband as a move when float subtraction lands just under it', () => {
    // 70.3 - 70.0 is 0.29999999999999716 in binary floating point.
    expect(trendOfMetric('weight', 70.3, 70.0)).toBe('up');
    expect(trendOfMetric('weight', 70.6, 70.3)).toBe('up');
    expect(trendOfMetric('weight', 70.0, 70.3)).toBe('down');
    expect(trendOfMetric('weight', 70.29, 70.0)).toBe('flat');
    expect(trendOfMetric('weight', 70.0, 70.0)).toBe('flat');
  });

  it('reads a value that is not a number as flat', () => {
    expect(trendDirection(Number.NaN, 10, 1)).toBe('flat');
    expect(trendDirection(10, Number.POSITIVE_INFINITY, 1)).toBe('flat');
  });

  it('takes the metric its own threshold', () => {
    // Weight moves in tenths, so 0.4 kg is a move; FTP does not move on 1 W.
    expect(trendOfMetric('weight', 70.4, 70)).toBe('up');
    expect(trendOfMetric('ftp', 251, 250)).toBe('flat');
    expect(trendOfMetric('ftp', 253, 250)).toBe('up');
  });
});

/**
 * Scenario: a rising resting heart rate drew an up arrow, and a held FTP drew a
 * red down icon, because every surface read the number's direction and judged
 * it locally.
 *
 * Expected behaviour: one polarity table beside the deadbands, one verdict a
 * surface reads instead of a direction, and a flat state that is always drawn.
 */
describe('trend polarity', () => {
  it('reads a falling resting heart rate as improved and a rising one as declined', () => {
    expect(trendVerdict('rhr', 'down')).toBe('improved');
    expect(trendVerdict('rhr', 'up')).toBe('declined');
  });

  it('reads a rising FTP as improved and a slower pace as declined', () => {
    expect(trendVerdict('ftp', 'up')).toBe('improved');
    expect(trendVerdict('thresholdPace', 'up')).toBe('declined');
    expect(trendVerdict('css', 'down')).toBe('improved');
  });

  it('gives weight, fatigue and form a direction and no judgement', () => {
    // intervals.icu draws these as plain lines, so they move on the
    // neutral rung with the bare direction glyph.
    expect(trendVerdict('weight', 'down')).toBe('moved');
    expect(trendVerdict('fatigue', 'up')).toBe('moved');
    expect(trendVerdict('form', 'up')).toBe('moved');
  });
});

describe('trendGlyph and trendIcon', () => {
  it('points up for an improvement even when the number fell', () => {
    expect(trendGlyph('rhr', 'down')).toBe('↑');
    expect(trendIcon('rhr', 'down')).toBe('trending-up');
    expect(trendGlyph('rhr', 'up')).toBe('↓');
    expect(trendIcon('rhr', 'up')).toBe('trending-down');
  });
});
