// jest-expo's preset transforms JS/TS with a babel-jest caller of
// { name: 'metro', bundler: 'metro' }, which makes babel-preset-expo preserve
// native ESM (metro handles ESM itself). Jest's CommonJS runtime then chokes on
// `import` from packages like expo-localization. Use a non-metro babel-jest
// caller so babel-preset-expo runs the modules-commonjs transform. The rootDir
// token isn't substituted inside transformer option objects, so extends needs
// an absolute path.
const babelTransform = [
  'babel-jest',
  {
    babelrc: false,
    configFile: false,
    caller: { name: 'babel-jest', supportsStaticESM: false },
    presets: ['babel-preset-expo'],
    plugins: [['module-resolver', { alias: { '@': './src' } }]],
  },
];

// The main checkout must ignore agent worktrees under .claude/worktrees/, but a
// jest run started INSIDE one of those worktrees would then match nothing at all
// (every file path contains the ignored component). Apply the ignore only when
// running from the main checkout.
const inWorktree = __dirname.includes(`${require('path').sep}.claude${require('path').sep}`);
const worktreeIgnores = inWorktree ? [] : ['/.claude/worktrees/'];

// A browser suite drives the built map pages in a headless Chromium, which the
// build container does not carry. `npm run test:map-pages` sets VELOQ_BROWSER
// and is the only run that collects them, in CI and by hand.
const browserIgnores = process.env.VELOQ_BROWSER === '1' ? [] : ['\\.browser\\.test\\.'];

// Jest's default cache directory is the system temp directory, which on this
// machine is a tmpfs, so every transform cache and haste map was resident
// memory. The path is keyed on the project root, so each worktree gets its own
// and a removed worktree leaves its cache behind: five sessions reached 8.4 GB
// across 354 directories and three of them died with /tmp full. Under the repo
// it is on disk, still per worktree, and `.jest-cache/` is git-ignored.
//
// `VELOQ_JEST_CACHE` moves the cache to an absolute directory outside the tree.
// A landing gate sets it beside its worktree, since the job clean removes
// `.jest-cache` when the disk is short and the next run then starts cold.
// An empty value is unset.
const cacheDirectory = process.env.VELOQ_JEST_CACHE
  ? require('path').resolve(process.env.VELOQ_JEST_CACHE)
  : require('path').join(__dirname, '..', '.jest-cache');

// Jest's default is cores-1, which is 31 on the 16-core box this is developed
// on. The pre-commit hook runs `npm test` as one of five parallel gates, and
// several agent sessions run the suite at once, so the default multiplies. The
// global OOM on 2026-09-05 killed processes across the machine, with 74
// `node-MainThread` workers holding 15.0 GB between them.
//
// The number is a ceiling that protects the shared box, not a fraction of its
// cores, so a CI runner's four cores say nothing about it. Outside a gate lane
// it is 4. A gate lane sizes it from the free memory in
// scripts/gate-lane-env.sh, and CI and the job gate pass their own number
// through JEST_WORKERS.
//
// The width's effect depends on the suite's size. Measured warm on the app and
// dom projects at 1,624 files, on a shared host: 4 workers took 400 s, 8 took
// 200 s and 16 took 86 s, with CPU flat at about 1,100 to 1,200 CPU-s, so wall
// time scales with the worker count up to 16. A run that takes more workers
// takes a larger share of a contended box rather than saving CPU, which is
// worth knowing when reading any timing taken on a shared machine. At 358
// suites the same flags measured the other way round, with 4 workers faster
// than 31.
//
// Peak memory was 0.65 to 0.9 GB per worker, and 5.9 GB across 8 workers.
//
// An interactive run on an otherwise idle machine can have the cores back with
// JEST_WORKERS, which is also how CI passes its own number.
const maxWorkers = Number(process.env.JEST_WORKERS) || 4;

// Test code is not what the number measures. Jest leaves out the suites a run
// selects, but the other project's suites and the shared helpers are only
// files under src/ to it, and counted as untested source they cost fifteen
// points of statements.
const collectCoverageFrom = [
  'src/**/*.{ts,tsx}',
  '!src/**/__tests__/**',
  '!src/**/*.d.ts',
  '!src/**/index.ts',
  '!src/i18n/**',
  '!src/theme/**',
  '!src/types/**',
  '!src/features/**/components/**',
  '!src/shared/ui/**',
  '!src/features/**/types.ts',
  '!src/features/**/constants.ts',
];

const { toolingDirectories, toolingSuites } = require('./jest.tooling.js');

// A vault suite is named `*.vault.test.ts(x)` in place, so its imports stay as they are.
const vaultSuites = '\\.vault\\.test\\.tsx?$';

const ignored = ['/node_modules/', '/__tests__/e2e/', ...browserIgnores, ...worktreeIgnores];
// A DOM suite renders into jsdom, which the React Native preset's setup file cannot share a
// global object with, so it is named `*.dom.test.tsx` and only the `dom` project collects it.
const domSuites = '\\.dom\\.test\\.tsx?$';
const escape = (path) => path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Jest reads these per project, so both projects carry them. The options on
// the exported object are read once per run.
const project = {
  preset: 'jest-expo',
  cacheDirectory,
  testEnvironment: 'node',
  // Absolute: a project's rootDir resolves against the top-level one, so
  // '..' here would name the directory above the repository.
  rootDir: require('path').join(__dirname, '..'),
  collectCoverageFrom,
  // react-native-worklets and react-native-reanimated ship .native.ts entry
  // points that assert the native module is installed. Reanimated's resolver
  // strips the native extensions from both, so a component importing
  // reanimated can be rendered under Jest.
  resolver: 'react-native-reanimated/jest/resolver',
  modulePathIgnorePatterns: worktreeIgnores,
  moduleNameMapper: {
    // jest-expo registers its native-module mocks against the expo-modules-core this tree
    // resolves. A package linked from another checkout resolves its own copy, which the mocks
    // never reach, so its requireNativeModule runs unmocked and throws "Cannot find native
    // module". Pinning the name to this tree's copy keeps the mocks on the one module.
    '^expo-modules-core$': '<rootDir>/node_modules/expo-modules-core/build/index.js',
    '^@/(.*)$': '<rootDir>/src/$1',
    // The auth worker's Durable Object base, which only the Workers runtime provides.
    '^cloudflare:workers$': '<rootDir>/src/__tests__/__mocks__/cloudflareWorkers.js',
  },
  transformIgnorePatterns: [
    // `uuid` resolves its `.` export through the `node` condition to an ESM
    // build, and `xcode` requires it, so a test that touches the iOS config
    // plugins fails to parse rather than to assert.
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|@react-navigation/.*|standard-navigation|react-native-svg|react-native-paper|@shopify/react-native-skia|d3-shape|d3-path|uuid)',
  ],
  transform: {
    '\\.[jt]sx?$': babelTransform,
  },
  setupFilesAfterEnv: ['<rootDir>/config/jest.setup.js'],
  // A suite's own `jest.useFakeTimers()` starts on the same known day as the rest.
  fakeTimers: { now: require('./jest.clock').FIXED_NOW },
};

module.exports = {
  rootDir: '..',
  cacheDirectory,
  maxWorkers,
  // A worker that has grown past this is recycled after its file rather than
  // held to the end of the run. The limit sits above the measured per-worker
  // peak of 0.65 to 0.9 GB: at 512MB, below that peak, workers were respawned
  // after most files. It does not govern the main process.
  workerIdleMemoryLimit: '1024MB',
  silent: true,
  // A wait that gives up at four seconds needs a test budget above it, or Jest
  // reports its own timeout instead of the library's, which names nothing.
  //
  // The budget covers hooks too, and the runner is the slowest machine the
  // suite meets: two workers on four cores, and weekly with every file
  // instrumented for coverage. Three tests in one suite spent the old 15 s in the library's
  // own cleanup on 2026-09-08 and none of them reproduced here, on a run
  // taking the same flags. Thirty seconds is still short enough that a wait
  // which will never settle fails inside it.
  testTimeout: 30000,
  collectCoverageFrom,
  // Four projects. `npm test` selects `app` and `dom`, and `npm run test:tooling` selects
  // `tooling`, split in config/jest.tooling.js. `vault` holds the suites that
  // guard nothing an athlete would lose: edge cases, copy, layout and tooling
  // checks. They run on demand and before a release (`npm run test:vault`),
  // never on every change, which ran about 19,000 tests per landing.
  // `test:changed` selects app and tooling, so a commit never runs the vault.
  projects: [
    {
      ...project,
      displayName: 'app',
      testMatch: ['**/__tests__/**/*.test.ts', '**/__tests__/**/*.test.tsx'],
      testPathIgnorePatterns: [
        ...ignored,
        vaultSuites,
        domSuites,
        ...toolingDirectories.map((dir) => `/${escape(dir)}`),
        ...toolingSuites.map((suite) => `/${escape(suite)}$`),
      ],
    },
    {
      ...project,
      displayName: 'tooling',
      testMatch: [
        ...toolingDirectories.map((dir) => `<rootDir>/${dir}**/*.test.{ts,tsx}`),
        ...toolingSuites.map((suite) => `<rootDir>/${suite}`),
      ],
      testPathIgnorePatterns: [...ignored, vaultSuites, domSuites],
    },
    {
      // The connect page's component kit portals menus, popovers and modals, which a
      // react-test-renderer tree cannot show. No React Native preset: its setup file redefines
      // `window`, which jsdom owns.
      displayName: 'dom',
      cacheDirectory,
      testEnvironment: 'jsdom',
      rootDir: project.rootDir,
      modulePathIgnorePatterns: worktreeIgnores,
      moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
      transform: { '\\.[jt]sx?$': babelTransform },
      // The chart kit draws through d3-shape, which ships ES modules only.
      transformIgnorePatterns: ['node_modules/(?!(d3-shape|d3-path)/)'],
      setupFiles: ['<rootDir>/config/jest.dom.setup.js'],
      setupFilesAfterEnv: ['<rootDir>/config/jest.vaultGlobals.js'],
      testMatch: ['**/__tests__/**/*.dom.test.tsx'],
      testPathIgnorePatterns: ignored,
    },
    {
      ...project,
      displayName: 'vault',
      testMatch: ['**/__tests__/**/*.vault.test.ts', '**/__tests__/**/*.vault.test.tsx'],
      testPathIgnorePatterns: ignored,
    },
  ],
  // Ratchet policy: thresholds sit a point below what the app project measures,
  // so the gate is real. Raise them as coverage climbs; never lower them. The
  // screens under src/app count: 40 files at a quarter covered are the largest
  // gap in the tree and the number has to be able to show it. Instrumenting
  // every file costs a run about half as much again, so the weekly Jest
  // Coverage workflow holds these rather than every push, and
  // `npm run test:coverage` is the same check by hand. Measured 2026-09-27:
  // statements 72.43, branches 63.19, functions 70.22, lines 73.71.
  coverageThreshold: {
    global: {
      branches: 62,
      functions: 69,
      lines: 72,
      statements: 71,
    },
  },
};
