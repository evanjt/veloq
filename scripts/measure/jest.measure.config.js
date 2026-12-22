// Runs the measurement scripts beside this file with the app project's
// transforms. They are not part of any suite.
const base = require('../../config/jest.config.js');

const app = base.projects.find((project) => project.displayName === 'app') ?? base.projects[0];

module.exports = {
  ...app,
  rootDir: '../..',
  displayName: 'measure',
  testMatch: ['<rootDir>/scripts/measure/*.measure.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
