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
const WIDGET_RS = `${RUST}/widget_snapshot.rs`;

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
    const own = new RegExp(`^${indent}(?:public )?let (\\w+):`, 'gm');
    const after = swift.slice(match.index + match[0].length);
    const body = after.slice(0, after.search(new RegExp(`^${match[1]}\\}`, 'm')));
    return [...body.matchAll(own)].map((m) => m[1]);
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
        const rust = read(WIDGET_RS);
        const body = /const SUMMARY_METRIC_IDS: \[&str; \d+\] = \[([^\]]*)\]/.exec(rust)?.[1] ?? '';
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
      ['HealthSessionPayload', 'HealthSession', ['samples', 'endUtcOffsetSecs']],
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
          .map((word) => word.toLowerCase());
      },
      b: () => {
        const rust = read(`${RUST}/persistence/health_session.rs`);
        const body = /pub fn sport_of\(kind: &str\)[\s\S]*?\n\}/.exec(rust)?.[0] ?? '';
        return [...body.matchAll(/"([a-z0-9]+)"(?= *(?:\||=>))/g)].map((m) => m[1]);
      },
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
