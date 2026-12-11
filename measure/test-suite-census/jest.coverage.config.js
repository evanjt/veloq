// Usage: COVERAGE_MODULES=MODULES.txt npx jest --config measure/test-suite-census/jest.coverage.config.js --coverage
// The suite's own config with coverage collected from the modules named in
// COVERAGE_MODULES (one path a line), components included, which the suite's
// own coverage leaves out.
const path = require('node:path');
const fs = require('node:fs');
const base = require('../../config/jest.config.js');
const only = fs.readFileSync(process.env.COVERAGE_MODULES, 'utf8').split('\n').filter(Boolean);
module.exports = {
  ...base,
  rootDir: path.resolve(__dirname, '../..'),
  collectCoverageFrom: only,
  projects: base.projects.map((p) => ({ ...p, collectCoverageFrom: only })),
};
