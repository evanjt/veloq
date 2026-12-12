import { TESTS, linesMatching } from './shared.mjs';

/**
 * TypeScript sites that still write `activity_metrics` and are another item's
 * to remove. Like the ground baseline it only shrinks: an entry that has
 * stopped writing fails the rule rather than going quiet.
 */
const METRICS_WRITE_BASELINE = [];

// The engine derives every `activity_metrics` row from the body it stores,
// with one precedence per value. A row built in TypeScript beside it carries
// a rule of its own and replaces the engine's, which is how push ingest
// showed a second average power.
export default {
  catches:
    'a TypeScript activity_metrics write beside the engine writer, which replaces its row with a second precedence',
  pathspec: ['src'],
  check(sources) {
    const writers = new Map();
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      const lines = linesMatching(
        file,
        text,
        /^(?!\s*(?:\/\/|\*|\/\*)).*(?:\bsetActivityMetrics\w*\b|\.setMetrics\s*\()/
      );
      if (lines.length > 0) writers.set(file, lines);
    }
    const out = [...writers]
      .filter(([file]) => !METRICS_WRITE_BASELINE.includes(file))
      .flatMap(([, lines]) => lines);
    for (const file of METRICS_WRITE_BASELINE.filter((f) => !writers.has(f))) {
      out.push(
        `${file}  is fixed: take it off METRICS_WRITE_BASELINE in scripts/lib/sourceRules/metrics-one-writer.mjs`
      );
    }
    return out;
  },
  fix: 'store the body through the engine and let it write the metrics row',
};
