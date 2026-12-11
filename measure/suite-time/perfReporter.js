// Writes one JSON line per test file with Jest's own per-file timings, which --json leaves out.
// Usage: --reporters=default --reporters=<this file>, with PERF_OUT naming the output file.
const fs = require('fs');
class PerfReporter {
  onTestResult(test, result) {
    fs.appendFileSync(
      process.env.PERF_OUT,
      JSON.stringify({
        name: result.testFilePath,
        perfStats: result.perfStats,
        assertionResults: result.testResults.map((t) => ({ status: t.status, duration: t.duration })),
      }) + '\n',
    );
  }
}
module.exports = PerfReporter;
