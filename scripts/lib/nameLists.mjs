// Name lists that are written once in each of two languages, read from the sources as text.
//
// A name renamed on one side compiles on both and fails on a device: a push never enriched, a
// widget that never decodes, a bridge call that answers undefined. Each set reads two lists out of
// the tree under `root` and says how they must relate. `equal` means the lists match, `within`
// means every name in `a` is in `b`. Sets whose one side is a TypeScript value, or a Jest stub,
// are held by the contracts suite instead, because this module reads files and runs no TypeScript.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';

const RUST = 'modules/veloqrs/rust/veloqrs/src';
const GENERATED = 'modules/veloqrs/src/generated/veloqrs.ts';
const PUSH = 'push/ios/VeloqPushExtension';
const PUSH_RS = `${RUST}/push`;
const TILE_ANDROID = 'modules/veloqrs/android/src/main/java/com/veloq';
const LIVE_ACTIVITY = 'widget/ios/VeloqWidget/RecordingActivityAttributes.swift';
const HEALTH_IOS = 'modules/veloq-health/ios';
const WIDGET_RS = `${RUST}/widget_snapshot/types.rs`;
const WIDGET_SUMMARY_RS = `${RUST}/widget_snapshot/summary.rs`;
const IMPACT_SWIFT = 'widget/ios/VeloqWidget/WidgetSnapshotModel.swift';
const WIDGET_KOTLIN = 'widget/android/java/WidgetSnapshot.kt';

// The form change's fields the Android Last activity widget leaves out, each with its reason. A
// name here is one the engine writes and WidgetSnapshot.kt does not read; reading it later makes
// the check fail until the entry is removed.
/** A label as the engine compares it: letters and digits only, lower case. */
const labelKey = (label) => label.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

// Words the Apple Health reader writes that the engine maps to no sport, so they read as Other by
// design. A word listed here that gains a sport is a name the check then asks to be removed.
const HEALTH_WORDS_WITHOUT_SPORT = [
  'americanfootball',
  'archery',
  'australianfootball',
  'barre',
  'baseball',
  'basketball',
  'bowling',
  'boxing',
  'cardiodance',
  'cooldown',
  'coretraining',
  'cricket',
  'crosstraining',
  'curling',
  'discsports',
  'equestriansports',
  'fencing',
  'fishing',
  'fitnessgaming',
  'flexibility',
  'gymnastics',
  'handball',
  'hockey',
  'hunting',
  'jumprope',
  'kickboxing',
  'lacrosse',
  'martialarts',
  'mindandbody',
  'mixedcardio',
  'play',
  'preparationandrecovery',
  'rugby',
  'skatingsports',
  'snowsports',
  'socialdance',
  'softball',
  'swimbikerun',
  'taichi',
  'trackandfield',
  'transition',
  'underwaterdiving',
  'volleyball',
  'waterfitness',
  'waterpolo',
  'watersports',
  'wrestling',
];

const KOTLIN_IMPACT_UNREAD = {
  ctlDelta:
    'the fitness delta is decoded by the iOS widget and read by no widget line, so the form row has nothing to draw from it',
  atlDelta:
    'the fatigue delta is decoded by the iOS widget and read by no widget line, so the form row has nothing to draw from it',
  dateLabel:
    'the impact date is decoded by the iOS widget and read by no widget line, so the form row has nothing to draw from it',
};

const WIDGET_SWIFT = 'widget/ios/VeloqWidget';
const SNAPSHOT_SWIFT = `${WIDGET_SWIFT}/WidgetSnapshotModel.swift`;
const STRENGTH_SWIFT = `${WIDGET_SWIFT}/StrengthWidgetModel.swift`;

/**
 * Each object nested in the widget snapshot: the engine struct that writes it, the Swift struct
 * that decodes it, and the functions of `WidgetSnapshot.kt` that read it with the variables
 * holding it. A field a platform leaves out is named in `swiftLeftOut` or `kotlinLeftOut` with
 * the reason, so a field one side reads and the other never writes, or one the engine writes and
 * a platform drops without saying so, fails.
 */
const NESTED_OBJECTS = [
  {
    label: 'metrics',
    rust: 'Metrics',
    swift: [SNAPSHOT_SWIFT, 'WidgetMetrics'],
    kotlin: [['parse', ['metrics']]],
  },
  {
    label: 'metric value',
    rust: 'MetricValue',
    swift: [SNAPSHOT_SWIFT, 'SnapshotMetric'],
    kotlin: [['metric', ['o']]],
  },
  {
    label: 'ramp rate',
    rust: 'RampRate',
    swift: [SNAPSHOT_SWIFT, 'WidgetRamp'],
    kotlin: [['parse', ['metrics\\.optJSONObject\\("rampRate"\\)\\??']]],
  },
  {
    label: 'sparklines',
    rust: 'Sparklines',
    swift: [SNAPSHOT_SWIFT, 'WidgetSparklines'],
    kotlin: [['parse', ['sparklines']]],
  },
  {
    label: 'form history',
    rust: 'FormHistory',
    swift: [SNAPSHOT_SWIFT, 'WidgetFormHistory'],
    kotlin: [['parseFormHistory', ['h']]],
  },
  {
    label: 'weekly',
    rust: 'Weekly',
    swift: [SNAPSHOT_SWIFT, 'WidgetWeekly'],
    kotlin: [['parse', ['weeklyObj']]],
    kotlinLeftOut: {
      distanceM: 'the widget draws distanceLabel, which the engine formats in the athlete’s unit',
      durationS: 'the widget draws durationLabel, which the engine formats',
    },
  },
  {
    label: 'latest activity',
    rust: 'Latest',
    swift: [SNAPSHOT_SWIFT, 'WidgetLatest'],
    kotlin: [
      ['parseLatest', ['l']],
      ['parseHeadline', ['latest']],
      ['parseRoutePreview', ['latest']],
    ],
    swiftLeftOut: {
      distanceM: 'drawn from distanceLabel, which the engine formats in the athlete’s unit',
      movingTimeS: 'drawn from durationLabel, which the engine formats',
      date: 'drawn from dateLabel, which the engine words',
      sectionPrs: 'drawn from sectionPrsText, which the engine words',
      loadVsTypical: 'drawn from loadText, which the engine words',
      route: 'drawn from routeLabel, which the engine words',
      stats: 'the sport stat rows are not drawn on iOS',
    },
    kotlinLeftOut: {
      distanceM: 'drawn from distanceLabel, which the engine formats in the athlete’s unit',
      movingTimeS: 'drawn from durationLabel, which the engine formats',
      date: 'drawn from dateLabel, which the engine words',
      sectionPrs: 'drawn from sectionPrsText, which the engine words',
      loadVsTypical: 'drawn from loadText, which the engine words',
      route: 'drawn from routeLabel, which the engine words',
      stats: 'the sport stat rows are not drawn on Android',
      sportType: 'the tint comes from tintHex, so the sport is not read',
    },
  },
  {
    label: 'headline',
    rust: 'Headline',
    swift: [SNAPSHOT_SWIFT, 'WidgetHeadline'],
    kotlin: [['parseHeadline', ['h']]],
  },
  {
    label: 'attempt dot',
    rust: 'AttemptDot',
    swift: [SNAPSHOT_SWIFT, 'WidgetAttemptDot'],
    kotlin: [['parseHeadline', ['d']]],
  },
  {
    label: 'route preview',
    rust: 'RouteOutline',
    swift: [SNAPSHOT_SWIFT, 'WidgetRoutePreview'],
    kotlin: [['parseRoutePreview', ['p']]],
  },
  {
    label: 'impact',
    rust: 'Impact',
    swift: [SNAPSHOT_SWIFT, 'WidgetImpact'],
    kotlin: [['parseImpact', ['i']]],
    kotlinLeftOut: {
      ctlDelta: 'the widget words the change as impactLine, which the engine composes',
      atlDelta: 'the widget words the change as impactLine, which the engine composes',
      dateLabel: 'the widget draws the latest activity date label instead',
    },
  },
  {
    label: 'summary entry',
    rust: 'SummaryEntry',
    swift: [SNAPSHOT_SWIFT, 'WidgetSummaryEntry'],
    kotlin: [['parseSummaryEntry', ['o']]],
  },
  {
    label: 'summary card',
    rust: 'SummaryCard',
    swift: [SNAPSHOT_SWIFT, 'WidgetSummaryCard'],
    kotlin: [['parseSummaryCard', ['s']]],
    swiftLeftOut: {
      heroSparkline:
        'the iOS card draws the sparkline series the snapshot carries under sparklines',
    },
  },
  {
    label: 'display',
    rust: 'Display',
    swift: [SNAPSHOT_SWIFT, 'WidgetDisplay'],
    kotlin: [
      ['parse', ['display']],
      ['parseChartLabels', ['display']],
      ['parseChartSpans', ['display']],
      ['parsePeriodLabels', ['display']],
    ],
    swiftLeftOut: {
      refreshLabel: 'iOS words its refresh link as openToRefreshLabel',
      refreshingLabel: 'iOS has no in-widget refreshing state',
    },
    kotlinLeftOut: {
      openToRefreshLabel: 'Android words its refresh control as refreshLabel and refreshingLabel',
    },
  },
  {
    label: 'plots',
    rust: 'Plots',
    swift: [SNAPSHOT_SWIFT, 'WidgetPlots'],
    kotlin: [['parsePlots', ['plots']]],
  },
  {
    label: 'plot',
    rust: 'Plot',
    swift: [SNAPSHOT_SWIFT, 'WidgetPlot'],
    kotlin: [['parsePlot', ['plot']]],
    // An older snapshot carries the month's scale and change on the plot itself, which the Swift
    // decode still reads and the engine no longer writes.
    swiftOlder: ['scale', 'change'],
  },
  {
    label: 'plot window',
    rust: 'PlotWindow',
    swift: [SNAPSHOT_SWIFT, 'WidgetPlotWindow'],
    kotlin: [['parsePlot', ['window', 'source']]],
  },
  {
    label: 'plot scale',
    rust: 'FfiPlotScale',
    rustFile: 'modules/veloqrs/rust/veloqrs/src/ffi_types/activity_pattern.rs',
    swift: [SNAPSHOT_SWIFT, 'WidgetPlotScale'],
    kotlin: [['parseScale', ['scale', 'it']]],
  },
  {
    label: 'plot change',
    rust: 'Change',
    swift: [SNAPSHOT_SWIFT, 'WidgetPlotChange'],
    kotlin: [['parseChange', ['change', 'it']]],
  },
  {
    label: 'period label',
    rust: 'PeriodLabel',
    swift: [SNAPSHOT_SWIFT, 'WidgetPeriodLabel'],
    kotlin: [['parsePeriodLabels', ['o']]],
  },
  {
    label: 'metric labels',
    rust: 'MetricLabels',
    swift: [SNAPSHOT_SWIFT, 'WidgetMetricLabels'],
    kotlin: [['parse', ['labels']]],
  },
  {
    label: 'chart labels',
    rust: 'ChartLabels',
    swift: [SNAPSHOT_SWIFT, 'WidgetChartLabels'],
    kotlin: [['parseChartLabels', ['c']]],
  },
  {
    label: 'chart spans',
    rust: 'ChartSpans',
    swift: [SNAPSHOT_SWIFT, 'WidgetChartSpans'],
    kotlin: [['parseChartSpans', ['c']]],
  },
  {
    label: 'strength',
    rust: 'StrengthWidget',
    swift: [STRENGTH_SWIFT, 'WidgetStrength'],
    kotlin: [['parseStrength', ['s']]],
  },
  {
    label: 'strength windows',
    rust: 'StrengthWindows',
    swift: [STRENGTH_SWIFT, 'WidgetStrengthWindows'],
    kotlin: [['parseStrength', ['windows']]],
  },
  {
    label: 'strength window',
    rust: 'StrengthWindow',
    swift: [STRENGTH_SWIFT, 'WidgetStrengthWindow'],
    kotlin: [['parseStrengthWindow', ['w']]],
    swiftLeftOut: {
      activityCount: 'the count is not drawn; emptyText says when there are no sessions',
      totalSets: 'the total is not drawn; the top muscles carry their own sets text',
      owedCount: 'emptyText words the sessions whose sets are owed',
      maxWeightedSets: 'the engine has already turned it into each muscle shade',
    },
    kotlinLeftOut: {
      activityCount: 'the count is not drawn; emptyText says when there are no sessions',
      totalSets: 'the total is not drawn; the top muscles carry their own sets text',
      owedCount: 'emptyText words the sessions whose sets are owed',
      maxWeightedSets: 'the engine has already turned it into each muscle shade',
    },
  },
  {
    label: 'strength muscle',
    rust: 'StrengthMuscle',
    swift: [STRENGTH_SWIFT, 'WidgetStrengthMuscle'],
    kotlin: [['parseStrengthWindow', ['m']]],
  },
  {
    label: 'strength top muscle',
    rust: 'StrengthTopMuscle',
    swift: [STRENGTH_SWIFT, 'WidgetStrengthTopMuscle'],
    kotlin: [['parseStrengthWindow', ['t']]],
    swiftLeftOut: {
      sessionCount: 'frequencyText words how often the muscle was trained',
    },
    kotlinLeftOut: {
      sessionCount: 'frequencyText words how often the muscle was trained',
    },
  },
  {
    label: 'insight',
    rust: 'SnapshotInsight',
    swift: [`${WIDGET_SWIFT}/InsightsWidgetModel.swift`, 'WidgetInsight'],
    kotlin: [['parseInsights', ['o']]],
  },
  {
    label: 'record shortcut',
    rust: 'RecordShortcut',
    swift: [SNAPSHOT_SWIFT, 'WidgetRecordShortcut'],
    kotlin: [['parseShortcuts', ['o']]],
    swiftLeftOut: {
      glyph: 'iOS draws the shortcut from its type',
    },
    kotlinLeftOut: {
      glyph: 'Android draws the shortcut from its type',
    },
  },
];

const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/**
 * Every set, read from the tree under `root`. Nothing is read until a set's `a` or `b` is called,
 * so a fixture tree needs only the files of the sets it runs.
 * @param {string} root
 * @returns {{ agree: string, mode: 'equal' | 'within', atLeast?: number, a: () => string[], b: () => string[] }[]}
 */
export function nameListSets(root) {
  const texts = new Map();
  const readAbs = (file) => {
    let text = texts.get(file);
    if (text === undefined) {
      text = readFileSync(file, 'utf8');
      texts.set(file, text);
    }
    return text;
  };
  const read = (rel) => readAbs(join(root, rel));
  const walk = (dir, ext) =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return walk(full, ext);
      return full.endsWith(ext) ? [full] : [];
    });
  const nativeStrings = () =>
    createRequire(join(root, 'package.json'))('./src/plugins/nativeStrings.js');
  const androidWidgetPlugin = () =>
    createRequire(join(root, 'package.json'))('./src/plugins/with-android-widget.js');

  /** Property names a Swift struct declares directly, not those of a type nested in it. */
  const swiftProperties = (swift, structName) => {
    const header = new RegExp(`^([ ]*)(?:public )?struct ${structName}\\b`, 'm');
    const match = header.exec(swift);
    if (!match) throw new Error(`no struct ${structName}`);
    const indent = ' '.repeat(match[1].length + 2);
    const own = new RegExp(`^${indent}(?:public )?(?:let|var) (\\w+):`, 'gm');
    const after = swift.slice(match.index + match[0].length);
    const body = after.slice(0, after.search(new RegExp(`^${match[1]}\\}`, 'm')));
    return [...body.matchAll(own)].map((m) => m[1]);
  };

  /** Every label `sport::from_type_key` maps to a sport, as the engine compares labels. */
  const engineSportWords = () => {
    const rust = read(`${RUST}/sport.rs`);
    const labels = /pub const TYPE_LABELS[\s\S]*?\n\];/.exec(rust)?.[0] ?? '';
    const labelWords = [...labels.matchAll(/^\s*\("(\w+)",/gm)].map((m) => m[1]);
    const lists = [...rust.matchAll(/^pub const \w+: &\[&str\] = &\[([\s\S]*?)\];/gm)];
    const familyWords = lists.flatMap((m) => [...m[1].matchAll(/"(\w+)"/g)].map((w) => w[1]));
    return [...labelWords, ...familyWords].map(labelKey);
  };

  /** The stored properties, `let` or `var`, of a Swift struct in the Apple Health join. */
  const healthPayloadFields = (structName) => {
    const swift = read(`${HEALTH_IOS}/HealthSessionJoin.swift`);
    const body =
      new RegExp(`^struct ${structName}\\b[^{]*\\{([\\s\\S]*?)^\\}`, 'm').exec(swift)?.[1] ?? '';
    return [...body.matchAll(/^ {2}(?:let|var) (\w+):/gm)].map((m) => m[1]);
  };

  /** The engine's serde fields of a health session struct, camelCased as it reads them. */
  const healthSessionFields = (structName) => {
    const rust = read(`${RUST}/persistence/health_session.rs`);
    const body = new RegExp(`pub struct ${structName} \\{([\\s\\S]*?)\\n\\}`).exec(rust)?.[1] ?? '';
    return [...body.matchAll(/^ {4}pub (\w+):/gm)].map((m) => camel(m[1]));
  };

  /** Every `Java_pkg_Class_method` the crate exports. */
  const rustJniSymbols = () =>
    walk(join(root, RUST), '.rs').flatMap((file) =>
      [...readAbs(file).matchAll(/pub extern "system" fn (Java_[A-Za-z0-9_]+)/g)].map((m) => m[1])
    );

  /** The symbol the JVM looks up for every `native` method a Java class declares. */
  const javaNativeSymbols = () =>
    walk(join(root, 'modules/veloqrs/android/src/main/java'), '.java').flatMap((file) => {
      const body = readAbs(file);
      const pkg = /package ([\w.]+);/.exec(body)?.[1];
      const cls = /class (\w+)/.exec(body)?.[1];
      if (!pkg || !cls) return [];
      const prefix = `Java_${pkg.replace(/\./g, '_')}_${cls}`;
      return [...body.matchAll(/\bnative\s+[\w[\]<>.]+\s+(\w+)\s*\(/g)].map(
        (m) => `${prefix}_${m[1]}`
      );
    });

  /**
   * The name each call to `requireOptionalNativeModule` or `requireNativeModule` under `src`
   * asks for. A first argument that is not a string literal is kept as its file and text, which
   * no native side declares, so every name stays one this read can check.
   */
  const requestedNativeModules = () => {
    const dir = join(root, 'src');
    return [...walk(dir, '.ts'), ...walk(dir, '.tsx')]
      .filter((file) => !file.includes(`${sep}__tests__${sep}`))
      .flatMap((file) =>
        [
          ...readAbs(file).matchAll(
            /\brequire(?:Optional)?NativeModule(?:<[^>()]*>)?\(\s*([^,)]*?)\s*[,)]/g
          ),
        ].map((m) => /^'(\w+)'$/.exec(m[1])?.[1] ?? `${relative(root, file)}: ${m[1]}`)
      );
  };

  /** The Swift and Kotlin sources of every local Expo module, without build output. */
  const nativeModuleSources = () => {
    const modules = join(root, 'modules');
    return readdirSync(modules).flatMap((pkg) => {
      const ios = join(modules, pkg, 'ios');
      const android = join(modules, pkg, 'android/src/main');
      return [
        ...(existsSync(ios) ? walk(ios, '.swift') : []),
        ...(existsSync(android) ? walk(android, '.kt') : []),
      ].map((file) => ({ file, text: readAbs(file) }));
    });
  };

  const declaredNativeModules = () =>
    nativeModuleSources().flatMap(({ text }) =>
      [...text.matchAll(/^\s*Name\("(\w+)"\)/gm)].map((m) => m[1])
    );

  /** Every class that subclasses an Expo `Module`, as its package's config names it. */
  const nativeModuleClasses = () =>
    nativeModuleSources().flatMap(({ file, text }) => {
      if (file.endsWith('.swift')) {
        return [...text.matchAll(/\bclass (\w+): Module\b/g)].map((m) => m[1]);
      }
      const pkg = /^package ([\w.]+)/m.exec(text)?.[1];
      return [...text.matchAll(/\bclass (\w+) : Module\(\)/g)].map((m) => `${pkg}.${m[1]}`);
    });

  const registeredNativeModuleClasses = () => {
    const modules = join(root, 'modules');
    return readdirSync(modules).flatMap((pkg) => {
      const config = join(modules, pkg, 'expo-module.config.json');
      if (!existsSync(config)) return [];
      const parsed = JSON.parse(readAbs(config));
      return ['apple', 'ios', 'android'].flatMap((platform) => parsed[platform]?.modules ?? []);
    });
  };

  /** The top-level keys the engine's composer writes, as serde names them. */
  const snapshotKeys = () => {
    const body = /pub struct WidgetSnapshot \{([^}]*)\}/.exec(read(WIDGET_RS))?.[1] ?? '';
    return [...body.matchAll(/^\s*pub (\w+):/gm)].map((m) => camel(m[1]));
  };

  /** The keys the engine's `Impact`, the form change in the widget snapshot, serialises as. */
  const impactKeys = () => {
    const body = /pub struct Impact \{([^}]*)\}/.exec(read(WIDGET_RS))?.[1] ?? '';
    return [...body.matchAll(/^\s*pub (\w+):/gm)].map((m) => camel(m[1]));
  };

  /** The keys `parseImpact` reads from the impact object, the local `i` it reads them through. */
  const kotlinImpactReads = () => {
    const source = read(WIDGET_KOTLIN);
    const body =
      /private fun parseImpact\(root: JSONObject\): Impact\? \{([\s\S]*?)\n {4}\}/.exec(
        source
      )?.[1] ?? '';
    return [...body.matchAll(/\bi\.(?:opt\w+|isNull)\("(\w+)"\)|optText\(i, "(\w+)"\)/g)].map(
      (m) => m[1] ?? m[2]
    );
  };

  /**
   * The keys the engine writes for one struct of the widget snapshot, as serde names them: the
   * container's `rename_all`, a field's own `rename`, and a flattened struct's fields in place.
   */
  const engineStructKeys = (structName, file = WIDGET_RS) => {
    const rust = read(file);
    const header = new RegExp(
      `((?:^[ ]*(?:#\\[[^\\n]*\\]|///[^\\n]*)\\n)*)pub struct ${structName} \\{`,
      'm'
    );
    const match = header.exec(rust);
    if (!match) throw new Error(`no engine struct ${structName}`);
    const camelCase = /rename_all = "camelCase"/.test(match[1]);
    const after = rust.slice(match.index + match[0].length);
    const body = after.slice(0, after.search(/^\}/m));
    const keys = [];
    let attrs = '';
    for (const line of body.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#[')) {
        attrs += trimmed;
        continue;
      }
      const field = /^pub (?:r#)?(\w+): (.+?),?$/.exec(trimmed);
      if (!field) continue;
      const renamed = /rename = "(\w+)"/.exec(attrs)?.[1];
      if (/flatten/.test(attrs)) keys.push(...engineStructKeys(field[2], file));
      else keys.push(renamed ?? (camelCase ? camel(field[1]) : field[1]));
      attrs = '';
    }
    return keys;
  };

  /**
   * The keys the named functions of `WidgetSnapshot.kt` read from the JSON objects held in the
   * given variables, through `optX`, `isNull`, `optText` or `metric`.
   */
  const kotlinObjectReads = (reads) => {
    const kotlin = read('widget/android/java/WidgetSnapshot.kt');
    return reads.flatMap(([fn, vars]) => {
      const start = kotlin.search(new RegExp(`fun ${fn}\\(`));
      if (start < 0) throw new Error(`no Kotlin function ${fn}`);
      const rest = kotlin.slice(start + 1);
      const end = rest.search(/\n {4}(?:private |internal )?fun /);
      const body = end < 0 ? rest : rest.slice(0, end);
      const names = vars.join('|');
      const direct = new RegExp(`\\b(?:${names})\\??\\.(?:opt\\w+|isNull|get\\w+)\\("(\\w+)"`, 'g');
      const helper = new RegExp(
        `\\b(?:optText|metric|parsePlotOrNull)\\((?:${names}), "(\\w+)"`,
        'g'
      );
      return [...body.matchAll(direct), ...body.matchAll(helper)].map((m) => m[1]);
    });
  };

  /** The Swift and Kotlin side of each nested object, as two sets: the engine's keys, per platform. */
  const nestedObjectSets = () =>
    NESTED_OBJECTS.flatMap(
      ({
        label,
        rust,
        rustFile,
        swift,
        kotlin,
        swiftLeftOut = {},
        kotlinLeftOut = {},
        swiftOlder = [],
      }) => [
        {
          agree: `widget snapshot ${label}: the Swift decode names each field the engine writes, or says why not`,
          mode: 'equal',
          a: () => [
            ...swiftProperties(read(swift[0]), swift[1]).filter(
              (name) => !swiftOlder.includes(name)
            ),
            ...Object.keys(swiftLeftOut),
          ],
          b: () => engineStructKeys(rust, rustFile),
        },
        {
          agree: `widget snapshot ${label}: the Kotlin reads name each field the engine writes, or say why not`,
          mode: 'equal',
          a: () => [...kotlinObjectReads(kotlin), ...Object.keys(kotlinLeftOut)],
          b: () => engineStructKeys(rust, rustFile),
        },
      ]
    );

  /** The Swift sources both widget-facing targets compile, comment lines dropped. */
  const widgetSwift = () =>
    ['widget/ios/VeloqWidget', 'widget/ios/shared'].flatMap((dir) =>
      walk(join(root, dir), '.swift').map((file) =>
        readAbs(file)
          .split('\n')
          .filter((line) => !/^\s*\/\//.test(line))
          .join('\n')
      )
    );

  /**
   * Every literal the widget Swift hands an API that looks it up in the `Localizable` table. An
   * interpolated literal is keyed by its format rather than its text, and the brand name is not
   * translated, so neither is listed.
   */
  const swiftLocalisedLiterals = () => {
    const position =
      /(?:\bText|\bLabel|\bNSLocalizedString|\.configurationDisplayName|\.description|\.displayName|IntentDescription|\b(?:title|name|shortTitle):|LocalizedStringResource =)\s*\(?\s*"((?:[^"\\]|\\.)*)"/g;
    return widgetSwift()
      .flatMap((swift) => [...swift.matchAll(position)].map((m) => m[1]))
      .filter((text) => !text.includes('\\(') && text !== 'Veloq');
  };

  /** The App Shortcut phrases, written as their catalogue keys. */
  const swiftShortcutPhrases = () => {
    const swift = read('widget/ios/shared/VeloqAppShortcuts.swift');
    return [...swift.matchAll(/phrases: \[([^\]]*)\]/g)].flatMap((block) =>
      [...block[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) =>
        m[1]
          .replace(/\\\(\.applicationName\)/g, '${applicationName}')
          .replace(/\\\(\\\.\$(\w+)\)/g, '${$1}')
      )
    );
  };

  const androidInsightKinds = () => {
    const block = /val KINDS =\s*listOf\(([^)]*)\)/.exec(
      read('widget/android/java/InsightsWidgetModel.kt')
    );
    return [...(block?.[1] ?? '').matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  };

  /** The kinds the iOS Insights widget offers: its model's list, and the picker's cases. */
  const iosInsightKinds = () => {
    const model = /static let kinds = \[([^\]]*)\]/.exec(
      read('widget/ios/VeloqWidget/InsightsWidgetModel.swift')
    );
    return {
      model: [...(model?.[1] ?? '').matchAll(/"([a-z_]+)"/g)].map((m) => m[1]),
      picker: [
        ...read('widget/ios/VeloqWidget/WidgetInsightsIntent.swift').matchAll(
          /^\s*case \w+ = "([a-z_]+)"/gm
        ),
      ].map((m) => m[1]),
    };
  };

  /** The categories the app ranks insights in, as `InsightCategory` declares them. */
  const insightCategories = () => {
    const source = read('src/features/insights/types.ts');
    const block = /export type InsightCategory =([^;]*);/.exec(source);
    return [...(block?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  };

  const engineStrengthWindows = () => {
    const block = /pub struct StrengthWindows \{([^}]*)\}/.exec(read(WIDGET_RS));
    return [...(block?.[1] ?? '').matchAll(/pub (\w+):/g)].map((m) => m[1]);
  };

  const iosStrengthWindows = () => {
    const block = /struct WidgetStrengthWindows: Codable \{([^}]*)\}/.exec(
      read('widget/ios/VeloqWidget/StrengthWidgetModel.swift')
    );
    return [...(block?.[1] ?? '').matchAll(/let (\w+):/g)].map((m) => m[1]);
  };

  /** Every string resource the widget and the channel poster read, but the app's own name. */
  const androidStringReads = () => {
    const widget = [
      ...walk(join(root, 'widget/android'), '.kt'),
      ...walk(join(root, 'widget/android'), '.xml'),
    ]
      .map((file) => readAbs(file))
      .flatMap((text) => [...text.matchAll(/(?:R\.string\.|@string\/)(\w+)/g)].map((m) => m[1]));
    const channels = read(`${TILE_ANDROID}/ActivityChannels.kt`);
    const types = /val TYPES = listOf\(([^)]*)\)/.exec(channels)?.[1] ?? '';
    const poster = [...types.matchAll(/"(\w+)"/g)].map((m) => `notification_channel_${m[1]}_name`);
    const app = { receiver: [] };
    androidWidgetPlugin().applyReceivers(app);
    const manifest = app.receiver.flatMap((r) =>
      (r.$['android:label'] ?? '').startsWith('@string/')
        ? [r.$['android:label'].replace('@string/', '')]
        : []
    );
    return [...widget, ...poster, ...manifest].filter((name) => name !== 'app_name');
  };

  /** The methods of the one `#[uniffi::export(with_foreign)]` trait, camel-cased. */
  const observerMethodsInRust = () => {
    const source = read(`${RUST}/observer.rs`);
    const start = source.indexOf('#[uniffi::export(with_foreign)]');
    if (start === -1) return [];
    const body = source.slice(start, source.indexOf('\n}\n', start));
    return [...body.matchAll(/^\s*fn\s+(\w+)\s*\(/gm)].map((m) => camel(m[1]));
  };

  const observerMethodsInBindings = () => {
    const source = read(GENERATED);
    const start = source.indexOf('export interface EngineObserver {');
    if (start === -1) return [];
    const body = source.slice(start, source.indexOf('\n}', start));
    return [...body.matchAll(/^ {2}(\w+)\(/gm)].map((m) => m[1]);
  };

  const strings = (key, field) => () => nativeStrings()[key].map((entry) => entry[field]);

  return [
    ...nestedObjectSets(),
    {
      // An undeclared name is not an error: `requireOptionalNativeModule` answers null and the
      // feature behind it is quietly gone.
      agree: 'every native module name the app asks for is one a Swift or Kotlin module declares',
      mode: 'within',
      atLeast: 10,
      a: requestedNativeModules,
      b: declaredNativeModules,
    },
    {
      agree: 'every native module class is the one its package registers for autolinking',
      mode: 'equal',
      atLeast: 10,
      a: nativeModuleClasses,
      b: registeredNativeModuleClasses,
    },
    {
      agree: 'the push extension declares only C symbols the crate exports',
      mode: 'within',
      a: () =>
        [
          ...read(`${PUSH}/VeloqPushExtension-Bridging-Header.h`).matchAll(
            /\b(veloq_[a-z_]+)\s*\(/g
          ),
        ].map((m) => m[1]),
      b: () =>
        [...read(`${PUSH_RS}/c.rs`).matchAll(/extern "C" fn (veloq_[a-z_]+)\(/g)].map((m) => m[1]),
    },
    {
      agree: 'every Java native method has the JNI symbol the crate exports, and back',
      mode: 'equal',
      a: javaNativeSymbols,
      b: rustJniSymbols,
    },
    {
      agree: 'the Live Activity attributes TypeScript sends are the ones Swift decodes',
      mode: 'equal',
      a: () => {
        const ts = read('src/features/recording/lib/liveActivity/controller.ts');
        const body = /interface LiveActivityAttributes \{([^}]*)\}/.exec(ts)?.[1] ?? '';
        return [...body.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
      },
      b: () => swiftProperties(read(LIVE_ACTIVITY), 'VeloqRecordingAttributes'),
    },
    {
      agree: 'every widget snapshot field Swift decodes is one the engine writes',
      mode: 'within',
      a: () =>
        swiftProperties(read('widget/ios/VeloqWidget/WidgetSnapshotModel.swift'), 'WidgetSnapshot'),
      b: snapshotKeys,
    },
    {
      agree: 'Edit Widget offers each metric the engine writes an entry for, in the picker’s order',
      mode: 'equal',
      atLeast: 10,
      a: () => {
        const swift = read('widget/ios/VeloqWidget/WidgetMetricIntent.swift');
        const body = /enum SummaryMetric: String, AppEnum \{([^}]*)\}/.exec(swift)?.[1] ?? '';
        return [...body.matchAll(/^\s*case (\w+)/gm)].map((m) => m[1]);
      },
      b: () => {
        const rust = read(WIDGET_SUMMARY_RS);
        const body =
          /(?:pub\(super\) )?const SUMMARY_METRIC_IDS: \[&str; \d+\] = \[([^\]]*)\]/.exec(
            rust
          )?.[1] ?? '';
        return [...body.matchAll(/"(\w+)"/g)].map((m) => m[1]);
      },
    },
    {
      agree: 'every widget snapshot field Kotlin reads is one the engine writes',
      mode: 'within',
      a: () =>
        [...read('widget/android/java/WidgetSnapshot.kt').matchAll(/\broot\.\w+\("(\w+)"/g)].map(
          (m) => m[1]
        ),
      b: snapshotKeys,
    },
    {
      agree: 'every form change field Swift decodes is one the engine writes',
      mode: 'within',
      a: () => swiftProperties(read(IMPACT_SWIFT), 'WidgetImpact'),
      b: impactKeys,
    },
    {
      agree:
        'every form change field the engine writes is read by Kotlin, or left out with its reason',
      mode: 'equal',
      a: kotlinImpactReads,
      b: () => impactKeys().filter((name) => !Object.hasOwn(KOTLIN_IMPACT_UNREAD, name)),
    },
    {
      agree: 'every text the widget Swift localises is a key of the generated catalogue',
      mode: 'equal',
      atLeast: 20,
      a: swiftLocalisedLiterals,
      b: strings('APPLE_STRINGS', 'key'),
    },
    {
      agree: 'every text the push extension Swift localises is a key of its generated catalogue',
      mode: 'equal',
      atLeast: 1,
      a: () =>
        walk(join(root, PUSH), '.swift').flatMap((file) =>
          [...readAbs(file).matchAll(/String\(localized:\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
        ),
      b: strings('PUSH_EXTENSION_STRINGS', 'key'),
    },
    {
      agree: 'every Siri phrase the Swift declares is a key of the generated phrase catalogue',
      mode: 'equal',
      atLeast: 5,
      a: swiftShortcutPhrases,
      b: strings('APP_SHORTCUT_PHRASES', 'key'),
    },
    {
      agree:
        'every string resource the widget and the channel poster read is one prebuild generates',
      mode: 'equal',
      atLeast: 5,
      a: androidStringReads,
      b: strings('ANDROID_STRINGS', 'name'),
    },
    {
      agree: 'the kinds the Android Insights widget offers are the categories the app ranks',
      mode: 'equal',
      atLeast: 11,
      a: androidInsightKinds,
      b: insightCategories,
    },
    {
      agree: 'the kinds the iOS Insights widget filters on are the categories the app ranks',
      mode: 'equal',
      atLeast: 11,
      a: () => iosInsightKinds().model,
      b: insightCategories,
    },
    {
      agree:
        'the kinds the iOS Insights widget offers in Edit Widget are the categories the app ranks',
      mode: 'equal',
      atLeast: 11,
      a: () => iosInsightKinds().picker,
      b: insightCategories,
    },
    {
      agree: 'the windows the iOS Strength widget reads are the windows the engine writes',
      mode: 'equal',
      atLeast: 1,
      a: iosStrengthWindows,
      b: engineStrengthWindows,
    },
    {
      agree: 'every category the app ranks has a name in the Android Insights picker',
      mode: 'within',
      atLeast: 11,
      a: () => insightCategories().map((kind) => `widget_insight_kind_${kind}`),
      b: strings('ANDROID_STRINGS', 'name'),
    },
    {
      agree: 'every EngineObserver callback Rust declares is in the committed bindings',
      mode: 'within',
      atLeast: 6,
      a: observerMethodsInRust,
      b: observerMethodsInBindings,
    },
    ...[
      // The engine's `samples` is the joined shape, which the reader no longer sends, the store
      // holds no zone offset for a workout's end, and a lap's distance is worked out by the
      // engine from the series.
      // `changed` is added by the TypeScript reader before the payload reaches the engine.
      [
        'HealthSessionPayload',
        'HealthSession',
        ['samples', 'endUtcOffsetSecs', 'changed', 'byApp'],
      ],
      ['HealthDevicePayload', 'HealthDevice', []],
      ['HealthRoutePointPayload', 'HealthRoutePoint', []],
      ['HealthReadingPayload', 'HealthReading', []],
      ['HealthCadencePayload', 'HealthCadenceReading', []],
      ['HealthDistancePayload', 'HealthDistance', []],
      ['HealthLapPayload', 'HealthLap', ['distance']],
    ].map(([swift, rust, unsent]) => ({
      agree: `every field of the Apple Health ${swift} Swift encodes is a ${rust} field the engine reads, and every ${rust} field but ${unsent.join(', ') || 'none'} is sent`,
      mode: 'equal',
      a: () => healthPayloadFields(swift),
      b: () => healthSessionFields(rust).filter((field) => !unsent.includes(field)),
    })),
    {
      agree: 'no Apple Health word allowed to read as Other has gained a sport in the engine',
      mode: 'within',
      atLeast: 0,
      a: () => engineSportWords().filter((word) => HEALTH_WORDS_WITHOUT_SPORT.includes(word)),
      b: () => ['none'],
    },
    {
      agree: 'every sport word the Apple Health reader writes is one the engine maps to a sport',
      mode: 'within',
      atLeast: 10,
      a: () => {
        const swift = read(`${HEALTH_IOS}/HealthPageReader.swift`);
        const body =
          /static func kind\(of type: HKWorkoutActivityType[\s\S]*?\n {2}\}/.exec(swift)?.[0] ?? '';
        return [...body.matchAll(/"(\w+)"/g)]
          .map((m) => m[1])
          .filter((word) => word !== 'other')
          .map(labelKey)
          .filter((word) => !HEALTH_WORDS_WITHOUT_SPORT.includes(word));
      },
      b: engineSportWords,
    },
  ];
}

/**
 * What each set's two lists disagree on, one line per failing set. An empty read is a broken
 * extractor, not an agreement. A set whose files cannot be read fails with the reason.
 * @param {ReturnType<typeof nameListSets>} sets
 * @returns {string[]}
 */
export function nameListFailures(sets) {
  return sets.flatMap((set) => {
    try {
      const a = [...new Set(set.a())].sort();
      const b = [...new Set(set.b())].sort();
      if (a.length < (set.atLeast ?? 1)) {
        return [`${set.agree}: the first list holds ${a.length} names, a broken extractor`];
      }
      if (b.length === 0) return [`${set.agree}: the second list is empty, a broken extractor`];
      const onlyA = a.filter((name) => !b.includes(name));
      const onlyB = set.mode === 'equal' ? b.filter((name) => !a.includes(name)) : [];
      if (onlyA.length === 0 && onlyB.length === 0) return [];
      const parts = [
        onlyA.length ? `only in the first list: ${onlyA.join(', ')}` : '',
        onlyB.length ? `only in the second list: ${onlyB.join(', ')}` : '',
      ].filter(Boolean);
      return [`${set.agree}: ${parts.join('; ')}`];
    } catch (error) {
      return [`${set.agree}: ${error.message}`];
    }
  });
}
