/**
 * Scenario: the same thirteen thresholds decide a trend arrow on the summary
 * card, on the widget and, once the wellness verdicts move, in Rust. They were
 * written out twice once before and drifted the moment one copy was corrected.
 *
 * Expected behaviour: Rust owns the table and TypeScript is generated from it,
 * the way the detector defaults already are, with a `--check` that fails on a
 * table edited on the TypeScript side.
 */

import { readRustTrendMetrics } from '@/../scripts/lib/trendTable';

describe('the trend table is read out of Rust', () => {
  vaultIt('parses every metric, its deadband and which way is better', () => {
    const metrics = readRustTrendMetrics(
      `
pub const TREND_METRICS: &[TrendMetric] = &[
    // A comment the generator carries across.
    TrendMetric { name: "fitness", deadband: 1.0, polarity: Polarity::Higher },
    TrendMetric { name: "weight", deadband: 0.3, polarity: Polarity::None },
    TrendMetric { name: "rhr", deadband: 1.0, polarity: Polarity::Lower },
];
`
    );

    expect(metrics).toEqual([
      {
        name: 'fitness',
        deadband: 1,
        polarity: 'higher',
        docs: 'A comment the generator carries across.',
      },
      { name: 'weight', deadband: 0.3, polarity: 'none', docs: null },
      { name: 'rhr', deadband: 1, polarity: 'lower', docs: null },
    ]);
  });

  vaultIt('refuses a source it cannot find the table in, rather than writing an empty one', () => {
    // An empty table reads as "no metric has a threshold", which makes every
    // move a move. Failing loudly is the only safe answer.
    expect(() => readRustTrendMetrics('fn unrelated() {}')).toThrow();
  });
});
