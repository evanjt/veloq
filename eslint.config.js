const expo = require('eslint-config-expo/flat');
const prettier = require('eslint-config-prettier');
const jest = require('eslint-plugin-jest');
const tseslint = require('typescript-eslint');
const globals = require('globals');

const hexSelector = {
  selector: 'Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]',
  message: 'Raw hex colour. Use a token from src/theme, or add one there.',
};
const templateHexSelector = {
  selector: 'TemplateElement[value.raw=/#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\\b/]',
  message: hexSelector.message,
};
const radiusKey = 'key.name=/^border(Top|Bottom)?(Left|Right|Start|End)?Radius$/';
const spacingKey =
  'key.name=/^((padding|margin)(Top|Bottom|Left|Right|Horizontal|Vertical|Start|End)?|gap|rowGap|columnGap)$/';
const radiusSelector = {
  selector: `Property[${radiusKey}] > Literal[raw=/^[0-9.]+$/]`,
  message:
    'Raw border radius. Use a layout.borderRadius* token from src/theme. A radius that is half the element is layout.borderRadiusFull.',
};
const conditionalRadiusSelector = {
  selector: `Property[${radiusKey}] > ConditionalExpression > Literal[raw=/^(?!0$)[0-9.]+$/]`,
  message: radiusSelector.message,
};
const spacingRadiusSelector = {
  selector: `Property[${radiusKey}] MemberExpression[object.name="spacing"]`,
  message:
    'Raw border radius, set from a spacing token. Use a layout.borderRadius* token from src/theme.',
};
// Padding and the tap target share a radius token's value today and drift from
// it the day either changes.
const layoutRadiusSelector = {
  selector: `Property[${radiusKey}] MemberExpression[object.name="layout"][property.name!=/^borderRadius/]`,
  message:
    'Raw border radius, set from a layout member that is not a radius. Use a layout.borderRadius* token from src/theme.',
};
const halfSizeRadiusSelector = {
  selector: `Property[${radiusKey}] BinaryExpression[operator="/"]`,
  message:
    'Raw border radius, computed as half a size. A radius that is half the element is layout.borderRadiusFull.',
};
const fontSizeSelector = {
  selector: 'Property[key.name="fontSize"] > Literal[raw=/^[0-9.]+$/]',
  message:
    'Raw font size. Spread a whole typography role from src/theme, which carries its weight and line height.',
};
// Arithmetic on a role's size, or a size held in a constant, draws a size the
// scale does not have.
const derivedFontSizeSelector = {
  selector:
    'ObjectExpression > Property[key.name="fontSize"]:matches([value.type="BinaryExpression"], [value.type="Identifier"])',
  message:
    'Font size computed or held in a constant. Spread a whole typography role from src/theme instead.',
};
const textShadowRadiusSelector = {
  selector: 'Property[key.name="textShadowRadius"] > Literal[raw=/^[0-9.]+$/]',
  message: 'Raw text shadow radius. Use mapTextShadow from src/theme.',
};
const textShadowOffsetSelector = {
  selector: 'Property[key.name="textShadowOffset"] > ObjectExpression',
  message: 'Raw text shadow offset. Use mapTextShadow from src/theme.',
};
const conditionalFontSizeSelector = {
  selector: 'Property[key.name="fontSize"] > ConditionalExpression > Literal[raw=/^[0-9.]+$/]',
  message: fontSizeSelector.message,
};
const spacingSelector = {
  selector: `Property[${spacingKey}] > Literal[raw=/^(?!0$)[0-9.]+$/]`,
  message: 'Raw spacing. Use a spacing.* token from src/theme: 2, 4, 6, 8, 12, 16, 24, 32 or 48.',
};
const conditionalSpacingSelector = {
  selector: `Property[${spacingKey}] > ConditionalExpression > Literal[raw=/^(?!0$)[0-9.]+$/]`,
  message: spacingSelector.message,
};
const negativeSpacingSelector = {
  selector: `Property[${spacingKey}] > UnaryExpression[operator="-"] > Literal[raw=/^[0-9.]+$/]`,
  message: 'Raw negative spacing. Use the negative of a spacing.* token from src/theme.',
};
const arithmeticSpacingSelector = {
  selector: `Property[${spacingKey}] BinaryExpression:matches([left.object.name="spacing"], [right.object.name="spacing"]):matches([left.type="Literal"], [right.type="Literal"], [left.object.name="spacing"][right.object.name="spacing"])`,
  message: 'Spacing arithmetic. Use a spacing.* token or a named layout constant.',
};
const italicSelector = {
  selector: 'Property[key.name="fontStyle"] Literal[value="italic"]',
  message:
    'Italic. The type face has no italic, so it draws a synthetic slant. Use colors.textSecondary for a hint or note, or a leading icon for a warning.',
};
// A raised preset spread by hand draws the light shadow in dark, where it does
// not read. `raised(level, isDark)` carries the dark edge.
const raisedSelector = {
  selector:
    'MemberExpression[object.name="shadows"][property.name=/^(card|elevated|modal|pill|mapOverlay|fab)$/]',
  message:
    'Shadow preset read by hand. Use raised(level, isDark) from src/theme, which adds the dark card edge.',
};
const scaleSelectors = [
  italicSelector,
  raisedSelector,
  textShadowRadiusSelector,
  textShadowOffsetSelector,
  radiusSelector,
  conditionalRadiusSelector,
  spacingRadiusSelector,
  layoutRadiusSelector,
  halfSizeRadiusSelector,
  fontSizeSelector,
  conditionalFontSizeSelector,
  derivedFontSizeSelector,
  spacingSelector,
  conditionalSpacingSelector,
  negativeSpacingSelector,
  arithmeticSpacingSelector,
];

// Type-aware rules (@typescript-eslint/no-unsafe-*) are deliberately absent: they
// need full project type information, which costs minutes on this tree. `tsc
// --noEmit` already runs in pre-commit and in CI.
const unusedVarsOptions = { argsIgnorePattern: '^_', varsIgnorePattern: '^_' };

module.exports = [
  {
    ignores: [
      'android/**',
      'ios/**',
      'node_modules/**',
      'modules/veloqrs/src/generated/**',
      '.tsbuild/**',
      'modules/veloqrs/rust/**',
      // Gradle's own output, including the HTML test report's bundled script,
      // which `npm run test:android` writes here.
      'modules/veloqrs/android/build/**',
      'src/features/maps/assets/*.generated.ts',
      // The vendored map renderer, written by scripts/fetch-maplibre-renderer.mjs.
      'modules/veloqrs/assets/basemap/renderer/**',
      // The connect page's QR encoder, vendored unchanged from its npm build.
      'web/connect/qr.ts',
      // The connect page's built, minified output, written by `npm run build:connect`.
      'docs/connect/**',
      // The connect page's screenshots, written by `npm run connect:screenshots`
      // and git-ignored, so they exist only in a checkout that has run it.
      'connect-screenshots/**',
      'coverage/**',
      'dist/**',
      '.expo/**',
      // Gems bundle installs for fastlane, some carrying their own scripts.
      'config/fastlane/vendor/**',
      // Agent worktrees are whole checkouts of this repo living inside it.
      // Linting them reports another branch's problems as this one's.
      '.claude/**',
      'src/features/maps/components/styles/liberty/**',
    ],
  },
  ...expo,
  prettier,
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      // The typescript-eslint rule reads typescript-eslint's scope analysis, so
      // under espree it reports every JavaScript binding as used only as a type.
      // JavaScript files take the core rule with the same options.
      'no-unused-vars': ['error', unusedVarsOptions],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'warn',

      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-debugger': 'error',
      'no-redeclare': 'off',
      '@typescript-eslint/no-redeclare': 'error',
      'no-self-assign': 'error',
      'no-empty': 'warn',
      'no-useless-escape': 'warn',
      'consistent-return': 'warn',

      // React Compiler readiness rules, on by default in the SDK 56 config.
      // Real signal, but a separate workstream from dead code: warn, do not block.
      'react-hooks/refs': 'warn',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/immutability': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/use-memo': 'warn',

      'react/jsx-key': 'error',
      // A JSX `&&` whose left side is a number renders a bare `0` when it is
      // zero, and under Fabric a string outside `<Text>` throws.
      'react/jsx-no-leaked-render': ['error', { validStrategies: ['ternary', 'coerce'] }],
      // Off because every report it made here was wrong. It cannot follow a
      // prop through `forwardRef`, through a `memo` comparator that reads it,
      // or into a `renderItem` callback, and it reads any inline destructured
      // object type as a props type.
      'react/no-unused-prop-types': 'off',
      'react/no-direct-mutation-state': 'error',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
    },
  },
  {
    // Token definitions declare the scale. Consumers in src/theme are linted.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      'src/__tests__/**',
      'src/theme/spacing.ts',
      'src/theme/layout.ts',
      'src/theme/typography.ts',
      'src/theme/colors.ts',
      'src/theme/colourTokens.generated.ts',
      'src/theme/tokens.generated.ts',
      // The drawing library's own part colours, copied as data.
      'src/features/strength/lib/bodyPaths.generated.ts',
      'src/theme/shadows.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', hexSelector, templateHexSelector, ...scaleSelectors],
    },
  },
  {
    // The engine module is imported by its package name. A relative path into
    // its source resolves to a different tree than 'veloqrs' in a worktree.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/__tests__/**', 'src/**/*.test.ts', 'src/**/*.test.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/modules/veloqrs/src/**'],
              message: "Import from 'veloqrs', not a relative path into its source.",
            },
          ],
        },
      ],
    },
  },
  {
    // These palettes serve external images or seeded data, outside the app theme.
    files: [
      // Basemap JSON uses source colour values.
      'src/features/maps/components/mapStyles.ts',
      // Imagery line ramps are measured against aerial tiles.
      'src/features/maps/lib/gradientLineColor.ts',
      // Demo curves are seeded source data.
      'src/shared/demo/fitness/**',
      // Default heart-rate zones await the C108 token decision.
      'src/features/fitness/stores/HRZonesStore.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...scaleSelectors],
    },
  },
  {
    // Node scripts and Jest setup run outside the app bundle.
    files: [
      'config/**/*.js',
      'scripts/**',
      'modules/veloqrs/scripts/**',
      'src/plugins/**',
      '*.config.js',
      'react-native.config.js',
    ],
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
      sourceType: 'commonjs',
    },
    rules: { '@typescript-eslint/no-require-imports': 'off', 'no-console': 'off' },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { sourceType: 'module' },
  },
  {
    // Measurement scripts run outside the app bundle, against the real API or a
    // device, and their result is the console output.
    files: ['measure/**'],
    languageOptions: { globals: { ...globals.node }, sourceType: 'module' },
    rules: { 'no-console': 'off' },
  },
  {
    // The connect page runs in a browser, outside the app bundle.
    files: ['web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser }, sourceType: 'module' },
  },
  {
    files: ['**/*.test.{js,jsx,ts,tsx}', 'src/__tests__/**'],
    plugins: { jest },
    rules: {
      'no-console': 'off',
      'jest/no-disabled-tests': 'warn',
      'jest/no-focused-tests': 'error',
      'jest/valid-describe-callback': 'error',
    },
  },
  {
    // A wrong `!` is worth catching where it is a crash on a device with no
    // stack anyone sees. In a test it is a TypeError that fails loudly in CI
    // with the line number, so the rule buys nothing the runner does not
    // already give. When this was set, all 337 remaining sites were test files,
    // and none has ever hidden a defect here.
    files: ['**/*.test.{js,jsx,ts,tsx}', 'src/__tests__/**'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    // A `jest.mock` factory may not reference anything outside its own scope,
    // so pulling the real module in with `require` inside it is jest's own
    // documented shape and there is no import form that works. Ninety test
    // files were carrying a per-line disable saying so, which is the same
    // decision written ninety times.
    files: ['**/*.test.{js,jsx,ts,tsx}', 'src/__tests__/**'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // The native binding and the native-only libraries, pulled in from inside a
    // function so a missing or failed module is caught where it is used rather
    // than thrown at import. A static import would take the whole screen down
    // on a build where the module is absent, which is what `getNativeModule`
    // and every `try` around these exists to prevent. `DevSettings` is
    // dev-only and AsyncStorage is deferred so a sign-out path does not pull
    // storage into every bundle that touches it.
    files: [
      'src/shared/native/engine.ts',
      'src/shared/storage/gpsStorage.ts',
      'src/shared/ui/GlobalErrorBoundary.tsx',
      'src/app/debug.tsx',
      'src/features/insights/lib/activityHighlight.ts',
      'src/features/routes/stores/RouteSettingsStore.ts',
      'src/features/sensors/lib/sensorManager.ts',
      'src/features/settings/components/DetectionIllustration.tsx',
      'src/features/settings/lib/autobackup/backends/icloudBackend.ts',
      'src/features/settings/lib/shareFile.ts',
      'src/features/settings/stores/DebugStore.ts',
    ],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // The stores require each other and push registration requires AuthStore.
    // Lazy calls keep these module initialization cycles out of the graph.
    files: [
      'src/shared/app/AuthStore.ts',
      'src/features/settings/stores/NotificationPreferencesStore.ts',
    ],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // The headless task and slide registry load these modules only when used.
    files: [
      'src/features/recording/lib/backgroundLocation.ts',
      'src/features/settings/components/whatsNew/slides.ts',
    ],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Demo fixtures. A live-mode session must never pay for them, and a static
    // import puts them in the bundle whether or not demo mode is ever entered.
    files: [
      'src/shared/app/seedDemoEngine.ts',
      'src/features/activity/lib/engineStreams.ts',
      'src/features/settings/stores/MapPreferencesContext.tsx',
      'src/features/routes/hooks/useGpsDataFetcher.ts',
    ],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // The headless background task. It runs with no React tree and no app
    // start behind it, so every module it needs is pulled in at the point of
    // use: an import at module scope would load the binding, i18n and the
    // widget bridge on every wake, including the wakes that do nothing.
    files: ['src/features/insights/backgroundInsightTask.ts'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Render instrumentation. `PERF_DEBUG` is `__DEV__`, and what these measure
    // IS the render, so moving the clock read out of render is the same as
    // deleting the instrument.
    files: [
      'src/app/(tabs)/(feed)/index.tsx',
      'src/features/routes/hooks/useSectionChartDataEnriched.ts',
    ],
    rules: { 'react-hooks/purity': 'off' },
  },
  {
    // Reanimated worklets, not render. Both reads are inside a
    // `Gesture.Pan().onUpdate` marked `'worklet'`, so they run on the UI thread
    // during a drag and the rule is reading them as a render body.
    files: ['src/features/routes/components/SectionTrimOverlay.tsx'],
    rules: { 'react-hooks/purity': 'off' },
  },
  {
    // A clock the screen is showing. `useTimer` renders the elapsed time and is
    // driven by its own one-second interval, `useActivitySummary` falls back to
    // now for a recording that has not stopped, and the marker fade in
    // `useMapGeoJSON` ages each activity against today. In all three the
    // current time is the value being rendered, so there is nothing to lift
    // out.
    files: [
      'src/features/recording/hooks/useTimer.ts',
      'src/features/recording/hooks/useActivitySummary.ts',
      'src/features/maps/components/regional/useMapGeoJSON.ts',
    ],
    rules: { 'react-hooks/purity': 'off' },
  },
  {
    // Reanimated shared values. `sharedValue.value = x` is the library's only
    // write API and every one of these is in a gesture handler, a worklet or a
    // layout callback, none of which is a render. The rule cannot tell a
    // `SharedValue` from an ordinary object, so it reads all of them as a
    // mutation. Nothing here can be written a way that satisfies it.
    files: [
      'src/features/home/components/SupportCard.tsx',
      'src/features/maps/components/timeline/TimelineSlider.tsx',
      'src/features/recording/components/StrengthExerciseCard.tsx',
      'src/features/recording/components/TrimSlider.tsx',
      'src/features/routes/components/SectionTrimOverlay.tsx',
      'src/features/settings/components/whatsNew/WhatsNewModal.tsx',
      'src/shared/charts/useChartGestures.ts',
      'src/shared/charts/useScrubPan.ts',
      'src/shared/ui/AnimatedPressable.tsx',
      'src/shared/ui/CollapsibleSection.tsx',
      'src/shared/ui/SwipeableTabs.tsx',
    ],
    rules: { 'react-hooks/immutability': 'off' },
  },
  {
    // The zoom level the map handlers read synchronously. It is a
    // `MutableRefObject` written from `onRegionIsChanging` and
    // `onRegionDidChange`, which are map events and not render, and a ref
    // written outside render is what a ref is for. The rule sees the handler as
    // a function that may mutate a variable after render and cannot tell that
    // the variable is a ref.
    files: ['src/features/maps/components/regional/useMapHandlers.ts'],
    rules: { 'react-hooks/immutability': 'off' },
  },
  {
    // i18next's default export is the singleton instance, and `use`,
    // `changeLanguage` and the rest are that instance's methods as well as
    // named exports bound to it. Calling them on the instance is the library's
    // own documented shape, so the caution has nothing to catch here.
    files: ['src/i18n/index.ts'],
    rules: { 'import/no-named-as-default-member': 'off' },
  },
  {
    // A read keyed on a route param or a record id. There is no mount value to
    // put in a `useState` initialiser, because the value the screen wants
    // depends on which id it was handed and changes when that id does: the
    // recording being viewed, the group whose consensus route is drawn, the
    // route's excluded activities, its custom name, the section's excluded
    // activities. Each effect reads for the current id and sets what it read.
    files: [
      // Escaped, because the brackets are glob character classes: an unescaped
      // `[id].tsx` matches neither the file nor anything else, and naming the
      // directory would scope `index.tsx` off with it.
      'src/app/recordings/\\[id\\].tsx',
      'src/features/routes/hooks/useEngine.ts',
      'src/features/routes/hooks/useExcludedActivities.ts',
      'src/features/routes/hooks/useRouteRenaming.ts',
      'src/features/routes/hooks/useSectionActions.ts',
    ],
    rules: { 'react-hooks/set-state-in-effect': 'off' },
  },
  {
    // A read keyed on a refresh signal rather than on render. The map trigger
    // is bumped by an `activities` subscription, the stream fetch is keyed on
    // its own `fetchKey` and the activity set, the rescan adopts a detection
    // that is already running, and the cache sizes are awaited from an async
    // estimate and re-read on two counts. None of the four has a synchronous
    // mount value, so an initialiser reaches nothing.
    files: [
      'src/features/maps/hooks/useEngineMapActivities.ts',
      'src/features/routes/hooks/useSectionPerformances.ts',
      'src/features/routes/hooks/useSectionRescan.ts',
      'src/features/settings/components/DataCacheSection.tsx',
    ],
    rules: { 'react-hooks/set-state-in-effect': 'off' },
  },
  {
    // State that arrives from outside React and has to be mirrored when it
    // does. The insights tab follows the URL params, the form zone chart
    // follows a sibling chart's selection, the donation hook waits for the IAP
    // connection, and `useSyncHealth` mounts before the root layout opens the
    // engine, so its first read reaches a null handle and the ready nonce is
    // what brings it back. In each case the effect exists for the arrival, not
    // for the mount.
    files: [
      'src/app/(tabs)/insights/index.tsx',
      'src/features/fitness/components/FormZoneChart.tsx',
      'src/shared/app/useDonation.ts',
      'src/shared/native/useSyncHealth.ts',
    ],
    rules: { 'react-hooks/set-state-in-effect': 'off' },
  },
  {
    // Render instrumentation. A render counter incremented in render, and the
    // `perfEndRef.current = logScreenRender(...)` line that starts a screen's
    // render timer, are both measurements OF the render, so moving them out of
    // it is the same as deleting the instrument. Both are `PERF_DEBUG`, which
    // is `__DEV__`.
    files: [
      'src/app/\\(tabs\\)/_layout.tsx',
      'src/app/\\(tabs\\)/insights/index.tsx',
      'src/app/\\(tabs\\)/map.tsx',
      'src/app/\\(tabs\\)/settings/index.tsx',
      'src/app/activity/\\[id\\].tsx',
      'src/features/routes/screens/RouteDetailCard.tsx',
      'src/features/routes/screens/SectionDetailCard.tsx',
      'src/shared/ui/BottomTabBar.tsx',
    ],
    rules: { 'react-hooks/refs': 'off' },
  },
  {
    // `useRef(new Animated.Value(x)).current`, which is the Animated API's own
    // documented shape for a value that must survive a render without being
    // recreated. The rule reads the `.current` as a render-time ref read, and
    // every `.interpolate` and every `panHandlers` spread that closes over one
    // is reported with it. There is no form that satisfies the rule and still
    // keeps one animated value per mount. Two files here also hand the map its
    // initial camera from a ref, `currentCenterRef` and `currentZoomRef`, which
    // is a mount-only prop read from the last viewport the surface reported.
    files: [
      'src/features/maps/components/BaseMapView.tsx',
      'src/features/maps/components/RegionalMapView.tsx',
      'src/features/maps/hooks/useMapCamera.ts',
      'src/features/recording/components/ControlBar.tsx',
      'src/features/recording/components/RpeSlider.tsx',
      'src/features/recording/components/UnlockTrack.tsx',
      'src/features/recording/hooks/useStatusPulseAnimation.ts',
    ],
    rules: { 'react-hooks/refs': 'off' },
  },
  {
    // The latest-value ref: `xRef.current = x` in the body, read later from a
    // gesture handler, a subscription callback or a worklet, none of which is a
    // render. It exists so the callback does not close over a stale prop and
    // does not have to be rebuilt when one changes, which is the whole point of
    // the pattern. The rule reports the assignment as a render-time write and
    // the handler that reads it as a render-time read.
    files: [
      'src/features/fitness/components/FormZoneChart.tsx',
      'src/features/home/hooks/useStartupData.ts',
      'src/features/maps/components/regional/useMapHandlers.ts',
      'src/features/maps/components/regional/useRegionalMapCamera.ts',
      'src/features/maps/hooks/useSectionAutoToggle.ts',
      'src/features/routes/hooks/useElevationBackfill.ts',
      'src/features/stats/components/SeasonComparison.tsx',
      'src/shared/charts/useChartGestures.ts',
      'src/shared/charts/useScrubPan.ts',
      'src/shared/native/useEngineSubscription.ts',
    ],
    rules: { 'react-hooks/refs': 'off' },
  },
  {
    // Lazy tab mounting. The visited set is added to during render on purpose,
    // because the JSX below it decides in the same pass whether a tab has ever
    // been shown and therefore whether to mount it. A set written after render
    // would mount every tab one render late.
    files: ['src/shared/ui/SwipeableTabs.tsx'],
    rules: { 'react-hooks/refs': 'off' },
  },
  {
    // A false positive on the `ref` prop. `editable.inputRef` is passed to a
    // `TextInput`'s `ref`, which is React handing the ref to the host component
    // rather than anybody reading `.current`, and the rule then reports every
    // other field of the same `editable` object read in that JSX block.
    files: ['src/shared/ui/DetailHero.tsx'],
    rules: { 'react-hooks/refs': 'off' },
  },
  {
    // The console's home. `debug` wraps it and `renderTimer` is the dev
    // instrument that prints frame and heap numbers, so neither can route
    // through a logger built on top of itself.
    files: ['src/shared/debug/**'],
    rules: { 'no-console': 'off' },
  },
  {
    // The auth worker reports faults through `faults.ts` alone, which takes a
    // kind and a code and no free text.
    files: ['oauth-proxy/**'],
    rules: { 'no-console': 'error' },
  },
  {
    // The fault module is the worker's one console: its lines are the log
    // stream, with no `__DEV__` to guard on and no bundle to keep them out of.
    files: ['oauth-proxy/src/faults.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // The Workers runtime provides `cloudflare:` modules, which no install holds.
    files: ['oauth-proxy/**'],
    rules: { 'import/no-unresolved': ['error', { ignore: ['^cloudflare:'] }] },
  },
  {
    // The FFI timing line is the one place a `debug` logger cannot go: this
    // module is what `debug` would be measuring, and it already guards on
    // `__DEV__` itself.
    files: ['modules/veloqrs/src/EngineClient.ts'],
    rules: { 'no-console': 'off' },
  },
];
