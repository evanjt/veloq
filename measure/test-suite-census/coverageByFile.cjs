// Usage: npx jest --config config/jest.config.js --coverage --reporters=default --reporters=./measure/test-suite-census/coverageByFile.cjs, with COVERAGE_BY_FILE naming the output file.
// A Jest reporter that writes, for each test file, the statements of the
// covered modules that it executed: one JSON line per test file and module,
// carrying the module's statement map the first time the module is seen.
// The output path is COVERAGE_BY_FILE.
const fs = require('node:fs');
const path = require('node:path');

class CoverageByFile {
  constructor(globalConfig) {
    this.root = globalConfig.rootDir;
    this.out = process.env.COVERAGE_BY_FILE;
    this.seen = new Set();
  }

  onTestResult(_test, result) {
    const test = path.relative(this.root, result.testFilePath);
    const map = result.coverage || {};
    for (const [abs, data] of Object.entries(map)) {
      const d = data.data || data;
      const hit = Object.entries(d.s || {}).filter(([, n]) => n > 0).map(([id]) => Number(id));
      if (!hit.length) continue;
      const file = path.relative(this.root, abs);
      const row = { test, file, hit, failing: result.numFailingTests, suiteFailed: Boolean(result.testExecError) };
      if (!this.seen.has(file)) {
        this.seen.add(file);
        row.statementMap = Object.fromEntries(
          Object.entries(d.statementMap).map(([id, loc]) => [id, [loc.start.line, loc.end.line]]),
        );
      }
      fs.appendFileSync(this.out, JSON.stringify(row) + '\n');
    }
  }
}

module.exports = CoverageByFile;
