// The suites whose subject is the repository's tooling rather than the app:
// the guard scripts, the hooks, the workflows, the Maestro flow files, the Jest
// config and the test tree itself. `npm test` leaves them out and
// `npm run test:tooling` runs them, because the whole-tree lint and git
// fixture runs among them were a third of the suite's CPU and none of them can
// fail because the app changed.
//
// The rule is that a suite naming a path under scripts/, config/, .husky/,
// .github/ or .maestro/ in its code belongs here, and
// src/__tests__/scripts/jestProjects.vault.test.ts refuses one left in `app`.
// A suite that names none of those paths is listed by its repository path too.
// A file listed here that no longer exists fails the same suite, so a rename
// cannot quietly move a guard back into `app`.

/** Every suite under these directories is tooling. */
const toolingDirectories = ['src/__tests__/scripts/'];

/** Tooling suites that sit beside app suites, by repository path. */
const toolingSuites = [
  'src/__tests__/androidHealthConnectDeclaration.test.ts',
  'src/__tests__/bindings/ffiBindingValidation.test.ts',
  'src/__tests__/web/connectScreenshotsLint.test.ts',
  'src/__tests__/plugins/withIosPushExtension.test.ts',
  'src/__tests__/plugins/withStoreKitConfiguration.test.ts',
  // The installed router package, which changes only with an install.
  'src/__tests__/shared/app/expoRouterRouteMatch.test.ts',
  // The headless browser launchers of the test tree itself.
  'src/__tests__/web/headlessLaunchers.test.ts',
  // The committed gallery catalogue under scripts/lib.
  'src/__tests__/shared/gallery/registry.test.tsx',
  // Reads the Apple Health declaration under config/fastlane, which the App Review notes repeat.
  'src/__tests__/plugins/withIosHealth.test.ts',
];

const toolingRoots = 'scripts|config|\\.husky|\\.github|\\.maestro';

/**
 * A path under a tooling directory, written as code rather than prose: at the
 * repository root, reached through `../`, or inside a module as
 * `modules/<name>/scripts/`.
 */
const toolingPath = new RegExp(
  `(\\.\\./|['"\`])(${toolingRoots})(/|['"\`])|modules/[\\w-]+/scripts/`
);

/** Whether a suite's code (comments already removed) names a tooling path. */
function namesToolingDirectory(source) {
  return toolingPath.test(source);
}

module.exports = { toolingDirectories, toolingSuites, namesToolingDirectory };
