/**
 * The figures the docs state, read from the tree that owns them, and the check that holds the docs
 * to the tree.
 *
 * A figure the code owns (a constant, a default, a host, a table, the oldest OS a build installs
 * on, the command's help) is listed once in FACTS with the file and symbol it is read from, and
 * written into FACTS_FILE. A page takes it as `{{fact ID}}`, and the docs build puts the value in
 * its place (site/src/facts.ts), so the page cannot state an older figure than the code.
 *
 * Whatever a page says that no fact carries is a claim, listed in the page's front matter with the
 * file, or the file and symbol, that proves it:
 *
 *   claims:
 *     - says: Every connection renews a link.
 *       proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
 *
 * Every page lists its claims, an empty list when it makes none. `checkDocs` fails when the facts
 * file no longer matches the tree, when a page names a fact that does not exist, when a page lists
 * no claims, when a claim cites a path that is gone or a symbol its file's code does not use (a
 * comment or a string does not count), and when a page types a figure with
 * a unit instead of taking it from a fact. `changedCitations` lists the
 * pages whose cited files changed after the page was last committed, for a person to read again.
 *
 * The command's help is read by the command line's own test, which compares every `cli.` entry of
 * the facts file with the help clap draws, so this module keeps those entries as written.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { load as loadYaml } from 'js-yaml';

import { FACTS_FILE, FACT_TOKEN, factValue, writtenFact, type Facts } from '../../site/src/facts';

export { FACTS_FILE, substituteFacts, type Facts } from '../../site/src/facts';

/** The pages, every language's under its own folder. */
export const PAGES_DIR = 'site/src/content/docs';

/** The prefix of the entries the command line's test owns. */
export const CLI_PREFIX = 'cli.';

interface Scale {
  /** A factor the value is multiplied by: seconds to days, a ratio to a percentage. */
  times?: number;
  /** A table the value is looked up in, such as an Android API level to its version. */
  lookup?: Record<string, string>;
}

/** Reads a value out of one file's text. */
interface TextReader {
  symbol: string;
  /** `file` reads another file of the tree by its path from the root, for a value two files give. */
  read(text: string, file: (path: string) => string): unknown;
}

/** Reads a value out of a TypeScript module's exports. */
interface ModuleReader {
  symbol: string;
  read(module: Record<string, unknown>): unknown;
}

export type FactSpec =
  | ({ id: string; from: string; kind: 'text'; reader: TextReader } & Scale)
  | ({ id: string; from: string; kind: 'module'; reader: ModuleReader } & Scale);

export function textFact(
  id: string,
  from: string,
  reader: TextReader,
  scale: Scale = {}
): FactSpec {
  return { id, from, kind: 'text', reader, ...scale };
}

export function moduleFact(
  id: string,
  from: string,
  reader: ModuleReader,
  scale: Scale = {}
): FactSpec {
  return { id, from, kind: 'module', reader, ...scale };
}

// The value readers.

/**
 * The value of a Rust constant expression written with literals alone: integers and floats with
 * underscores or a type suffix, `+ - * / <<` and brackets, or one string literal. Anything naming
 * another item is refused, since only the compiler can read it.
 */
export function evalRustExpr(expr: string): number | string {
  const text = expr.trim();
  const string = /^"((?:[^"\\]|\\.)*)"$/.exec(text);
  if (string) return JSON.parse(`"${string[1]}"`) as string;
  const tokens = text.match(
    /\d[\d_]*(?:\.\d[\d_]*)?(?:_?(?:[iu](?:8|16|32|64|128|size)|f32|f64))?|<<|[-+*/()]|\S/g
  );
  if (!tokens) throw new Error(`cannot read ${expr}`);
  let at = 0;
  const peek = () => tokens[at];
  const number = (token: string): number => {
    const bare = token.replace(/_?(?:[iu](?:8|16|32|64|128|size)|f32|f64)$/, '').replace(/_/g, '');
    if (!/^\d+(?:\.\d+)?$/.test(bare)) throw new Error(`cannot read ${expr}: ${token}`);
    return Number(bare);
  };
  const primary = (): number => {
    const token = tokens[at++];
    if (token === undefined) throw new Error(`cannot read ${expr}: it ends early`);
    if (token === '(') {
      const value = shift();
      if (tokens[at++] !== ')') throw new Error(`cannot read ${expr}: an unclosed bracket`);
      return value;
    }
    if (token === '-') return -primary();
    return number(token);
  };
  const product = (): number => {
    let value = primary();
    while (peek() === '*' || peek() === '/') {
      value = tokens[at++] === '*' ? value * primary() : value / primary();
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (peek() === '+' || peek() === '-') {
      value = tokens[at++] === '+' ? value + product() : value - product();
    }
    return value;
  };
  const shift = (): number => {
    let value = sum();
    while (peek() === '<<') {
      at += 1;
      value *= 2 ** sum();
    }
    return value;
  };
  const value = shift();
  if (at !== tokens.length) throw new Error(`cannot read ${expr}: ${tokens.slice(at).join(' ')}`);
  return value;
}

/** A `const NAME: T = value;` at any visibility. */
export function rustConst(name: string): TextReader {
  return {
    symbol: name,
    read(text) {
      const found = new RegExp(
        `^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?const\\s+${name}\\s*:[^=]+=\\s*([^;]+);`,
        'm'
      ).exec(text);
      const expr = found?.[1];
      if (expr === undefined) throw new Error(`no const ${name}`);
      return evalRustExpr(expr);
    },
  };
}

/** A field's value in `impl Default for TYPE`. */
export function rustDefault(type: string, field: string): TextReader {
  return {
    symbol: `${type}.${field}`,
    read(text) {
      const start = text.search(new RegExp(`impl\\s+Default\\s+for\\s+${type}\\s*\\{`));
      if (start === -1) throw new Error(`no impl Default for ${type}`);
      const found = new RegExp(`\\b${field}\\s*:\\s*([^,\\n]+),`).exec(text.slice(start));
      const expr = found?.[1];
      if (expr === undefined) throw new Error(`no field ${field} in the default ${type}`);
      return evalRustExpr(expr);
    },
  };
}

/** The body of `fn NAME`, from its opening brace to the matching close. */
function rustFnBody(text: string, name: string): string {
  const start = text.search(new RegExp(`\\bfn\\s+${name}\\b`));
  if (start === -1) throw new Error(`no fn ${name}`);
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === '{') depth += 1;
    else if (text[at] === '}' && --depth === 0) return text.slice(open + 1, at);
  }
  throw new Error(`fn ${name} is not closed`);
}

/** A function whose body is one literal. */
export function rustFnLiteral(name: string): TextReader {
  return {
    symbol: name,
    read(text) {
      return evalRustExpr(rustFnBody(text, name).trim());
    },
  };
}

/**
 * The visit rule of a function with a `match` on length that gives each tier's visits, and a
 * `match` on the library's size that gives the bonus: each tier's upper edge and visits, and the
 * library size past which the bonus is added.
 */
export function rustTiers(name: string): TextReader {
  return {
    symbol: name,
    read(text) {
      const body = rustFnBody(text, name);
      // Anchored on `let base`: a comment earlier in the body may name `base` too, and the
      // length arms are read from this block only, so a block with none of them throws.
      const block = /\blet\s+base\b[^=]*=\s*match[^{]*\{([\s\S]*?)\}\s*;/.exec(body)?.[1] ?? '';
      const tiers = [...block.matchAll(/\bd\s+if\s+d\s*<\s*([\d_.]+)\s*=>\s*(\d+)/g)];
      const rest = /\b_\s*=>\s*(\d+)/.exec(block);
      const bonus = /\b\d+\s*\.\.=\s*(\d+)\s*=>\s*0\s*,\s*_\s*=>\s*(\d+)/.exec(body);
      const fallback = rest?.[1];
      if (tiers.length === 0 || fallback === undefined || !bonus) {
        throw new Error(`fn ${name} is not a length tier rule`);
      }
      const out: Record<string, number> = {};
      tiers.forEach((tier, index) => {
        out[`edge${index + 1}`] = Number((tier[1] ?? '').replace(/_/g, ''));
      });
      tiers.forEach((tier, index) => {
        out[`visits${index + 1}`] = Number(tier[2]);
      });
      out[`visits${tiers.length + 1}`] = Number(fallback);
      out.libraryOver = Number(bonus[1]);
      out.libraryExtra = Number(bonus[2]);
      return out;
    },
  };
}

/** The first integer literal of a function body that follows `needle`. */
export function rustLiteralIn(fn: string, needle: RegExp): TextReader {
  return {
    symbol: `${fn}`,
    read(text) {
      const found = needle.exec(rustFnBody(text, fn));
      const expr = found?.[1];
      if (expr === undefined) throw new Error(`fn ${fn} has no ${needle}`);
      return evalRustExpr(expr);
    },
  };
}

/**
 * The numbers of a Rust constant array, each multiplied by `times`. An item that is not a number
 * (the name of another constant, such as a zone's open top) is left out.
 */
export function rustNumberList(name: string, times = 1): TextReader {
  return {
    symbol: name,
    read(text) {
      const found = new RegExp(`const\\s+${name}\\s*:[^=]+=\\s*\\[([^\\]]*)\\]`).exec(text);
      const items = found?.[1];
      if (items === undefined) throw new Error(`no const array ${name}`);
      return items
        .split(',')
        .map((item) => item.trim())
        .filter((item) => /^-?\d[\d_]*(?:\.\d+)?(?:_?(?:[iu](?:8|16|32|64)|f32|f64))?$/.test(item))
        .map((item) => Number(((evalRustExpr(item) as number) * times).toPrecision(12)));
    },
  };
}

/** A TypeScript `const NAME = expr;`, typed or not, at any visibility, with literals alone. */
export function tsConst(name: string): TextReader {
  return {
    symbol: name,
    read(text) {
      const found = new RegExp(
        `^\\s*(?:export\\s+)?const\\s+${name}\\s*(?::[^=]+)?=\\s*([^;]+);`,
        'm'
      ).exec(text);
      const expr = found?.[1];
      if (expr === undefined) throw new Error(`no const ${name}`);
      return evalRustExpr(expr);
    },
  };
}

/** The numeric entries of a TypeScript object constant, each times `times`. */
export function tsNumberObject(name: string, times = 1): TextReader {
  return {
    symbol: name,
    read(text) {
      const found = new RegExp(`const\\s+${name}\\b[^=]*=\\s*\\{([^}]*)\\}`).exec(text);
      const body = found?.[1];
      if (body === undefined) throw new Error(`no object ${name}`);
      const out: Record<string, number> = {};
      for (const [, key = '', value = ''] of body.matchAll(/(\w+)\s*:\s*(-?\d[\d_]*(?:\.\d+)?)/g)) {
        out[key] = Number((Number(value.replace(/_/g, '')) * times).toPrecision(12));
      }
      return out;
    },
  };
}

/** The numbers of a TypeScript array constant, each times `times`. */
export function tsNumberList(name: string, times = 1): TextReader {
  return {
    symbol: name,
    read(text) {
      const found = new RegExp(`const\\s+${name}\\b[^=]*=\\s*\\[([^\\]]*)\\]`).exec(text);
      const items = found?.[1];
      if (items === undefined) throw new Error(`no list ${name}`);
      return items
        .split(',')
        .map((item) => item.trim())
        .filter((item) => /^-?\d[\d_]*(?:\.\d+)?$/.test(item))
        .map((item) => Number((Number(item.replace(/_/g, '')) * times).toPrecision(12)));
    },
  };
}

/** The ends of a Rust `const NAME: RangeInclusive<T> = a..=b;`. */
export function rustRange(name: string): TextReader {
  return {
    symbol: name,
    read(text) {
      const found = new RegExp(
        `const\\s+${name}\\s*:[^=]+=\\s*(-?[\\d_.]+)\\s*\\.\\.=\\s*(-?[\\d_.]+)\\s*;`
      ).exec(text);
      if (!found) throw new Error(`no range ${name}`);
      return {
        min: Number((found[1] ?? '').replace(/_/g, '')),
        max: Number((found[2] ?? '').replace(/_/g, '')),
      };
    },
  };
}

/** The fitness and fatigue days an athlete with none set gets, as a `(u32, u32)` pair. */
const fitnessDays: TextReader = {
  symbol: 'DEFAULT_FITNESS_DAYS',
  read(text) {
    const found = /const\s+DEFAULT_FITNESS_DAYS\s*:[^=]+=\s*\((\d+)\s*,\s*(\d+)\)/.exec(text);
    if (!found) throw new Error('no const DEFAULT_FITNESS_DAYS');
    return { fitness: Number(found[1]), fatigue: Number(found[2]) };
  },
};

/** The four form zone edges, named for the zone that starts at or below each. */
const formEdges: TextReader = {
  symbol: 'FORM_ZONE_BOUNDS',
  read(text) {
    const list = rustNumberList('FORM_ZONE_BOUNDS').read(text, () => '') as number[];
    if (list.length !== 4) throw new Error('FORM_ZONE_BOUNDS is not four edges');
    const [highRisk, optimal, greyZone, fresh] = list as [number, number, number, number];
    return { highRisk, optimal, greyZone, fresh };
  },
};

/** A value out of a JSON file. */
export function jsonValue(symbol: string, read: (json: unknown) => unknown): TextReader {
  return {
    symbol,
    read(text) {
      const value = read(JSON.parse(text));
      if (value === undefined) throw new Error(`no ${symbol}`);
      return value;
    },
  };
}

/** A module export, or a key under it, by a dotted path such as `OAUTH.PROXY_URL`. */
export function tsExport(path: string): ModuleReader {
  return {
    symbol: path,
    read(module) {
      const value = path
        .split('.')
        .reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), module);
      if (value === undefined) throw new Error(`no export ${path}`);
      return value;
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** An option of the Expo build properties plugin in app.json. */
function buildProperty(platform: 'android' | 'ios', key: string): TextReader {
  return jsonValue(`expo-build-properties.${platform}.${key}`, (json) => {
    const plugins = isRecord(json) && isRecord(json.expo) ? json.expo.plugins : undefined;
    if (!Array.isArray(plugins)) return undefined;
    const entry = plugins.find(
      (plugin): plugin is [string, Record<string, Record<string, unknown>>] =>
        Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
    );
    return entry?.[1]?.[platform]?.[key];
  });
}

/** The Android version each API level a floor may name first shipped in. */
const ANDROID_VERSION_OF_API: Record<string, string> = {
  '24': '7.0',
  '25': '7.1',
  '26': '8.0',
  '27': '8.1',
  '28': '9',
  '29': '10',
  '30': '11',
  '31': '12',
  '32': '12L',
  '33': '13',
  '34': '14',
  '35': '15',
  '36': '16',
};

/** Each sign-in method's source and what it can do, from the app's one table of them. */
const SIGN_IN_METHODS = ['oauth', 'apiKey', 'garmin', 'files', 'demo'] as const;

function sourceTable(module: Record<string, unknown>): Record<string, unknown> {
  const sourceFor = module.sourceFor;
  if (typeof sourceFor !== 'function') throw new Error('no export sourceFor');
  return Object.fromEntries(
    SIGN_IN_METHODS.map((authMethod) => {
      const source = (sourceFor as (inputs: { authMethod: string }) => unknown)({ authMethod });
      if (!isRecord(source) || !isRecord(source.can)) {
        throw new Error(`sourceFor names no source for ${authMethod}`);
      }
      return [authMethod, { source: source.id, sitePages: source.links !== null, ...source.can }];
    })
  );
}

// The facts.

const RUST = 'modules/veloqrs/rust';
const ENGINE = `${RUST}/veloqrs/src`;
const LINK = `${RUST}/veloq-link/src`;
const MATCHING = `${RUST}/tracematch/src/lib.rs`;
const SECTIONS = `${RUST}/tracematch/src/sections/mod.rs`;
const UNIFIED = `${RUST}/tracematch/src/sections/unified.rs`;
const IDENTITY = `${RUST}/tracematch/src/sections/identity.rs`;
const MATCHING_RS = `${RUST}/tracematch/src/matching.rs`;
const EDITING = `${ENGINE}/persistence/sections/editing.rs`;
const GPS_CONFIG = 'src/features/recording/lib/gpsConfig.ts';
const RECORDING_PREFERENCES = 'src/features/recording/stores/RecordingPreferencesStore.ts';
const DETECTION_PARAMS = 'src/features/routes/lib/detectionParams.ts';

/**
 * The detector's grid cell, from the rule that sets it: the share of the proximity distance it is
 * set to, held between a floor and a ceiling, applied to the default proximity.
 */
const sectionCell: TextReader = {
  symbol: 'cluster_cell_size',
  read(text, file) {
    const found =
      /fn\s+cluster_cell_size[^{]*\{[^}]*?proximity_threshold\s*\*\s*([\d.]+)\)\.clamp\(([\d.]+),\s*([\d.]+)\)/.exec(
        text
      );
    if (!found) throw new Error('no cluster_cell_size rule');
    const proximity = rustDefault('SectionConfig', 'proximity_threshold').read(
      file(SECTIONS),
      file
    );
    if (typeof proximity !== 'number') throw new Error('the default proximity is not a number');
    return Math.min(Math.max(proximity * Number(found[1]), Number(found[2])), Number(found[3]));
  },
};

/**
 * Every figure a page may take by id. An id names what the figure is in the page's terms, with the
 * unit it is scaled to, so a page reads the same when the code is reworded.
 */
export const FACTS: FactSpec[] = [
  // The oldest OS each build installs on.
  textFact('os.androidMinSdk', 'app.json', buildProperty('android', 'minSdkVersion')),
  textFact('os.androidMin', 'app.json', buildProperty('android', 'minSdkVersion'), {
    lookup: ANDROID_VERSION_OF_API,
  }),
  textFact('os.iosMin', 'app.json', buildProperty('ios', 'deploymentTarget')),

  // The languages the app is in.
  moduleFact('app.locales', 'src/i18n/types.ts', tsExport('SUPPORTED_LOCALES')),

  // The hosts the app and the command reach.
  textFact('hosts.intervals', `${ENGINE}/net/intervals/mod.rs`, rustConst('BASE_URL')),
  textFact('hosts.garmin', `${ENGINE}/net/garmin/endpoints.rs`, rustConst('BASE_URL')),
  moduleFact('hosts.authProxy', 'src/features/auth/constants.ts', tsExport('OAUTH.PROXY_URL')),
  textFact('hosts.relay', `${LINK}/lib.rs`, rustConst('RELAY')),
  textFact('hosts.stun', `${LINK}/stun.rs`, rustConst('SERVER')),

  // What each way in can do.
  moduleFact('sources', 'src/shared/app/source/index.ts', {
    symbol: 'sourceFor',
    read: sourceTable,
  }),

  // The link and the method table.
  textFact(
    'link.protocol',
    'web/connect/methods.json',
    jsonValue('protocol', (json) => (isRecord(json) ? json.protocol : undefined))
  ),
  textFact(
    'link.methodCount',
    'web/connect/methods.json',
    jsonValue('methods', (json) =>
      isRecord(json) && Array.isArray(json.methods) ? json.methods.length : undefined
    )
  ),
  textFact('link.pairingSeconds', `${LINK}/pairing.rs`, rustConst('PAIRING_TTL_SECS')),
  textFact('link.idleDays', `${LINK}/pairing.rs`, rustConst('LINK_TTL_SECS'), {
    times: 1 / 86_400,
  }),
  textFact(
    'link.removedKeepDays',
    `${ENGINE}/persistence/link/devices.rs`,
    rustConst('REMOVED_KEEP_DAYS')
  ),
  textFact(
    'link.exploreMostActivities',
    `${ENGINE}/persistence/fitness/activity_columns.rs`,
    rustConst('MAX_ROWS')
  ),
  textFact(
    'connect.port',
    'modules/veloqrs/rust/veloq-cli/src/serve.rs',
    rustConst('DEFAULT_PORT')
  ),
  textFact('link.oldestProtocol', `${LINK}/request.rs`, rustConst('MIN_PROTOCOL_VERSION')),
  textFact('link.asksOutstanding', `${LINK}/request.rs`, rustConst('MAX_OUTSTANDING')),
  textFact('link.pageRows', `${ENGINE}/remote/protocol/params.rs`, rustConst('MAX_PAGE')),
  textFact('dash.copyAnswers', 'modules/veloqrs/rust/veloq-cli/src/copy.rs', rustConst('MOST')),
  textFact(
    'agent.activities',
    'modules/veloqrs/rust/veloq-link-client/src/tools.rs',
    rustConst('MAX_ACTIVITIES')
  ),
  textFact('link.curveWindows', `${ENGINE}/remote/curve_set.rs`, rustConst('MAX_WINDOWS')),
  textFact('link.chordSeconds', 'web/connect/palette.ts', tsConst('CHORD_WINDOW_MS'), {
    times: 1 / 1000,
  }),
  textFact('import.exportMaxGiB', `${ENGINE}/remote/import.rs`, rustConst('MAX_BYTES'), {
    times: 1 / 2 ** 30,
  }),

  // Uploads.
  textFact(
    'uploads.automaticRetries',
    `${ENGINE}/persistence/ride_uploads.rs`,
    rustConst('MAX_AUTO_RETRIES')
  ),
  textFact(
    'uploads.firstRetrySeconds',
    `${ENGINE}/persistence/ride_uploads.rs`,
    rustConst('BACKOFF_BASE_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'uploads.longestWaitMinutes',
    `${ENGINE}/persistence/ride_uploads.rs`,
    rustConst('BACKOFF_CAP_MS'),
    { times: 1 / 60_000 }
  ),

  // Rides from several sources.
  textFact(
    'rides.sameStartSeconds',
    `${ENGINE}/persistence/ride_identity.rs`,
    rustConst('START_TOLERANCE_SECS')
  ),

  // How each source brings rides and days in.
  textFact('sync.activityDays', `${ENGINE}/net/sync/steps.rs`, rustConst('ACTIVITY_DAYS')),
  textFact('sync.wellnessDays', `${ENGINE}/net/sync/steps.rs`, rustConst('WELLNESS_DAYS')),
  textFact(
    'sync.wellnessRefreshDays',
    `${ENGINE}/net/sync/bodies.rs`,
    rustConst('WELLNESS_REFRESH_DAYS')
  ),
  textFact('garmin.overlapDays', `${ENGINE}/net/garmin/pull.rs`, rustConst('OVERLAP_DAYS')),
  textFact(
    'garmin.firstWindowDays',
    `${ENGINE}/net/garmin/pull.rs`,
    rustConst('FIRST_WINDOW_DAYS')
  ),
  textFact(
    'garmin.wellnessTrailingDays',
    `${ENGINE}/net/garmin/pull.rs`,
    rustConst('WELLNESS_TRAILING_DAYS')
  ),
  textFact('garmin.skipsToGiveUp', `${ENGINE}/net/garmin/pull.rs`, rustConst('SKIPS_TO_GIVE_UP')),

  // Maps and charts.
  moduleFact(
    'maps.smartReliefMetres',
    'src/features/maps/lib/cameraAngle.ts',
    tsExport('SMART_3D_MIN_RELIEF_M')
  ),
  moduleFact(
    'maps.smartReliefParts',
    'src/features/maps/lib/cameraAngle.ts',
    tsExport('SMART_3D_RELIEF_PARTS')
  ),
  moduleFact(
    'maps.tileBudgetDefaultMb',
    'src/features/maps/lib/tileCacheBudget.ts',
    tsExport('DEFAULT_TILE_CACHE_BUDGET_MB')
  ),
  moduleFact(
    'maps.tileBudgetChoicesMb',
    'src/features/maps/lib/tileCacheBudget.ts',
    tsExport('TILE_CACHE_BUDGET_CHOICES_MB')
  ),
  textFact('maps.groundSeedMb', `${ENGINE}/basemap/preseed.rs`, rustConst('GROUND_BUDGET_BYTES'), {
    times: 1 / 2 ** 20,
  }),
  textFact('maps.newGroundZoom', `${ENGINE}/persistence/new_ground.rs`, rustConst('GROUND_ZOOM')),
  textFact(
    'zones.defaultMaxHr',
    `${ENGINE}/persistence/screens/zones.rs`,
    rustConst('DEFAULT_MAX_HR')
  ),

  // Routes and sections.
  textFact('matching.closeMetres', MATCHING, rustDefault('MatchConfig', 'perfect_threshold')),
  textFact('matching.farMetres', MATCHING, rustDefault('MatchConfig', 'zero_threshold')),
  textFact(
    'matching.minMatchPercent',
    MATCHING,
    rustDefault('MatchConfig', 'min_match_percentage')
  ),
  textFact('matching.minRouteMetres', MATCHING, rustDefault('MatchConfig', 'min_route_distance')),
  textFact(
    'matching.lengthDifferencePercent',
    MATCHING,
    rustDefault('MatchConfig', 'max_distance_diff_ratio'),
    { times: 100 }
  ),
  textFact('matching.partialPercent', MATCHING_RS, rustConst('PARTIAL_MATCH_PERCENTAGE')),
  textFact(
    'matching.reverseMarginMetres',
    MATCHING_RS,
    rustLiteralIn('determine_direction_by_endpoints', /min_direction_diff\s*=\s*([\d_.]+)/)
  ),
  textFact('matching.endpointMetres', MATCHING, rustDefault('MatchConfig', 'endpoint_threshold')),
  textFact(
    'routes.turnDegrees',
    `${ENGINE}/persistence/routes/follower.rs`,
    rustConst('TURN_MIN_ANGLE_DEG')
  ),
  textFact(
    'routes.turnWindowMetres',
    `${ENGINE}/persistence/routes/follower.rs`,
    rustConst('TURN_WINDOW_M')
  ),
  textFact('routes.joinMetres', `${ENGINE}/persistence/routes/follower.rs`, rustConst('JOIN_M')),
  textFact(
    'routes.offRouteMetres',
    `${ENGINE}/persistence/routes/follower.rs`,
    rustConst('OFF_ROUTE_M')
  ),
  textFact(
    'routes.offRouteFixes',
    `${ENGINE}/persistence/routes/follower.rs`,
    rustConst('OFF_ROUTE_FIXES')
  ),
  textFact(
    'routes.returnMetres',
    `${ENGINE}/persistence/routes/follower.rs`,
    rustConst('RETURN_M')
  ),
  textFact(
    'routes.directionMetres',
    `${ENGINE}/persistence/routes/follower.rs`,
    rustConst('DIRECTION_M')
  ),
  textFact(
    'routes.recordBandPercent',
    `${ENGINE}/persistence/records.rs`,
    rustConst('ROUTE_BAND_CYCLING_RUNNING'),
    { times: 100 }
  ),
  textFact(
    'routes.recordBandOtherPercent',
    `${ENGINE}/persistence/records.rs`,
    rustConst('ROUTE_BAND_OTHER'),
    { times: 100 }
  ),
  textFact('routes.trendReachDays', `${ENGINE}/stats/trend.rs`, rustConst('TREND_REACH_DAYS')),
  textFact(
    'sections.proximityMetres',
    SECTIONS,
    rustDefault('SectionConfig', 'proximity_threshold')
  ),
  textFact(
    'sections.minLengthMetres',
    SECTIONS,
    rustDefault('SectionConfig', 'min_section_length')
  ),
  textFact('sections.minVisits', SECTIONS, rustDefault('SectionConfig', 'min_activities')),
  textFact(
    'sections.maxLengthMetres',
    SECTIONS,
    rustDefault('SectionConfig', 'max_section_length')
  ),
  textFact('sections.divergenceShare', SECTIONS, rustFnLiteral('default_divergence_threshold')),
  textFact('sections.divergencePercent', SECTIONS, rustFnLiteral('default_divergence_threshold'), {
    times: 100,
  }),
  textFact('sections.cellMetres', UNIFIED, sectionCell),
  textFact('sections.sidewaysWaitMetres', IDENTITY, rustConst('RECUT_SIDEWAYS_M')),
  textFact('sections.endWaitMetres', IDENTITY, rustConst('RECUT_END_M')),
  textFact('sections.changeConfirmations', IDENTITY, rustConst('DEFAULT_K')),
  textFact('sections.splitShedPercent', IDENTITY, rustConst('SPLIT_SHED_SHARE'), { times: 100 }),
  textFact('sections.returnArrivals', IDENTITY, rustConst('TOMBSTONE_HORIZON_STEPS')),
  textFact('sections.visitTiers', UNIFIED, rustTiers('required_visits_for_length')),
  textFact(
    'sections.minTrimPoints',
    EDITING,
    rustLiteralIn('trimmed_line', /end\s*-\s*start\s*\+\s*1\s*<\s*(\d+)/)
  ),
  moduleFact('detection.ranges', DETECTION_PARAMS, tsExport('DETECTION_PARAM_RANGES')),
  textFact(
    'sections.bestEfforts',
    `${ENGINE}/persistence/sections/progress.rs`,
    rustConst('BEST_EFFORTS')
  ),
  textFact(
    'sections.estimatedFromMetres',
    `${ENGINE}/persistence/sections/lap_timing.rs`,
    rustConst('ESTIMATED_FROM_PROJECTED_M')
  ),
  textFact(
    'sections.correlationMinPairs',
    `${ENGINE}/persistence/sections/correlations.rs`,
    rustConst('MIN_PAIRS')
  ),

  // Fitness science.
  textFact(
    'rideScore.holdSeconds',
    `${ENGINE}/persistence/fitness/ride_metrics.rs`,
    rustConst('MAX_HOLD_SECONDS')
  ),
  textFact(
    'rideScore.rollingSeconds',
    `${ENGINE}/persistence/fitness/ride_metrics.rs`,
    rustConst('ROLLING_WINDOW')
  ),
  textFact(
    'rideScore.zoneSlots',
    `${ENGINE}/persistence/fitness/ride_metrics.rs`,
    rustConst('ZONE_SLOTS')
  ),
  textFact(
    'rideScore.pageSize',
    `${ENGINE}/persistence/fitness/ride_metrics.rs`,
    rustConst('PAGE')
  ),
  textFact('fitness.defaultDays', `${ENGINE}/persistence/screens/zones.rs`, fitnessDays),
  textFact('form.edges', `${ENGINE}/form.rs`, formEdges),
  textFact(
    'curves.maxRideHours',
    `${ENGINE}/persistence/fitness/curves_local.rs`,
    rustConst('MAX_RIDE_S'),
    { times: 1 / 3600 }
  ),
  textFact(
    'thresholds.assumedMaxHr',
    `${ENGINE}/persistence/screens/zones.rs`,
    rustConst('DEFAULT_MAX_HR')
  ),
  textFact(
    'zones.power',
    `${ENGINE}/persistence/fitness/zone_settings.rs`,
    rustNumberList('DEFAULT_POWER_ZONE_PERCENTS')
  ),
  textFact(
    'zones.pace',
    `${ENGINE}/persistence/fitness/zone_settings.rs`,
    rustNumberList('DEFAULT_PACE_ZONE_PERCENTS')
  ),
  textFact(
    'zones.heartRate',
    `${ENGINE}/persistence/screens/zones.rs`,
    rustNumberList('DEFAULT_HR_ZONE_UPPER_FRACTIONS', 100)
  ),
  textFact(
    'insights.asked',
    'src/features/insights/lib/insightsAsk.json',
    jsonValue('limits', (json) => (isRecord(json) ? json.limits : undefined))
  ),
  textFact(
    'insights.efficiencyMinHrChangeBpm',
    `${ENGINE}/persistence/insights/efficiency.rs`,
    rustConst('MIN_HR_CHANGE_BPM')
  ),
  textFact(
    'insights.hrvWindowDays',
    `${ENGINE}/persistence/insights/hrv.rs`,
    rustConst('WINDOW_DAYS')
  ),
  textFact(
    'insights.recentPrMinOutings',
    `${ENGINE}/persistence/insights/section_pr.rs`,
    rustConst('MIN_OUTINGS')
  ),
  textFact(
    'insights.recentPrWindowDays',
    `${ENGINE}/persistence/insights/section_pr.rs`,
    rustConst('RECENT_WINDOW_DAYS')
  ),
  textFact(
    'insights.sectionChangeWindowDays',
    `${ENGINE}/persistence/insights/section_changed.rs`,
    rustConst('WINDOW_DAYS')
  ),
  textFact(
    'insights.staleCrossingWindowDays',
    `${ENGINE}/persistence/fitness/stale_pr.rs`,
    rustConst('CROSSING_WINDOW_DAYS')
  ),
  textFact(
    'insights.staleMinGainPercent',
    `${ENGINE}/persistence/insights/stale_pr.rs`,
    rustConst('MIN_GAIN_PERCENT')
  ),
  textFact(
    'insights.staleMinTraversals',
    `${ENGINE}/persistence/insights/stale_pr.rs`,
    rustConst('MIN_TRAVERSALS')
  ),
  textFact(
    'insights.staleRecordMaxAgeDays',
    `${ENGINE}/persistence/fitness/stale_pr.rs`,
    rustConst('MAX_RECORD_AGE_DAYS')
  ),
  textFact(
    'insights.staleThresholdDays',
    `${ENGINE}/persistence/insights/stale_pr.rs`,
    rustConst('THRESHOLD_DAYS')
  ),
  textFact(
    'insights.priorityStep',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('PRIORITY_STEP')
  ),
  textFact(
    'insights.confidenceWeight',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('CONFIDENCE_WEIGHT')
  ),
  textFact(
    'insights.rankingWeight',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('RANKING_WEIGHT')
  ),
  textFact(
    'insights.temporalSelfBonus',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('TEMPORAL_SELF')
  ),
  textFact('insights.maxTotal', `${ENGINE}/persistence/insights/rank.rs`, rustConst('MAX_TOTAL')),
  textFact(
    'insights.maxPerCategory',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('MAX_PER_CATEGORY')
  ),
  textFact(
    'insights.sectionStories',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('MAX_STORIES')
  ),
  textFact(
    'insights.volumeChangePercent',
    `${ENGINE}/persistence/insights/period_comparison.rs`,
    rustConst('VOLUME_CHANGE_PERCENT')
  ),
  textFact(
    'insights.ftpRiseWatts',
    `${ENGINE}/persistence/insights/fitness_milestone.rs`,
    rustConst('MIN_FTP_RISE_WATTS')
  ),
  textFact(
    'insights.ftpFallWatts',
    `${ENGINE}/persistence/insights/fitness_milestone.rs`,
    rustConst('MIN_FTP_FALL_WATTS')
  ),
  textFact(
    'insights.paceFallPercent',
    `${ENGINE}/persistence/insights/fitness_milestone.rs`,
    rustConst('MIN_PACE_FALL_PERCENT')
  ),
  textFact(
    'insights.signalFloor',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('SIGNAL_FLOOR')
  ),
  textFact(
    'insights.signalCeiling',
    `${ENGINE}/persistence/insights/rank.rs`,
    rustConst('SIGNAL_CEILING')
  ),
  textFact(
    'insights.strengthMinSets',
    `${ENGINE}/persistence/insights/strength.rs`,
    rustConst('MIN_SETS')
  ),
  textFact(
    'curves.durations',
    `${ENGINE}/persistence/fitness/curves_local.rs`,
    rustNumberList('POWER_DURATIONS')
  ),
  textFact(
    'curves.distances',
    `${ENGINE}/persistence/fitness/curves_local.rs`,
    rustNumberList('PACE_DISTANCES')
  ),
  textFact(
    'insights.efficiencyDirectionEfforts',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('MIN_EFFICIENCY_DIRECTION_EFFORTS')
  ),
  textFact(
    'insights.efficiencyComparisonActivities',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('EFFICIENCY_COMPARISON_MIN')
  ),
  textFact(
    'insights.efficiencyRecentBlock',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('EFFICIENCY_RECENT_BLOCK')
  ),
  textFact(
    'insights.efficiencyBaselineBlock',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('EFFICIENCY_BASELINE_BLOCK')
  ),
  textFact(
    'insights.efficiencyOldestDays',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('EFFICIENCY_COMPARISON_OLDEST_DAYS')
  ),
  textFact(
    'insights.efficiencyMargins',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('EFFICIENCY_COMPARISON_MARGINS')
  ),
  textFact(
    'insights.efficiencyNewClaimDays',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('EFFICIENCY_NEW_CLAIM_DAYS')
  ),
  textFact(
    'insights.efficiencyChangePercent',
    `${ENGINE}/persistence/fitness/derivations.rs`,
    rustConst('MIN_EFFICIENCY_CHANGE'),
    { times: 100 }
  ),
  textFact(
    'strength.minBalanceSets',
    `${ENGINE}/strength/aggregate.rs`,
    rustConst('MIN_BALANCE_SIGNAL')
  ),
  textFact('strength.watchRatio', `${ENGINE}/strength/aggregate.rs`, rustConst('WATCH_RATIO')),
  textFact(
    'strength.imbalancedRatio',
    `${ENGINE}/strength/aggregate.rs`,
    rustConst('IMBALANCED_RATIO')
  ),
  textFact(
    'strength.diagramShades',
    `${ENGINE}/strength/aggregate.rs`,
    rustConst('DIAGRAM_SHADES')
  ),

  // Recording.
  textFact('recording.gpsIntervals', GPS_CONFIG, {
    symbol: 'GPS_MODE_OPTIONS',
    read(text) {
      const found = [...text.matchAll(/timeInterval:\s*(\d+)/g)].map((m) => Number(m[1]) / 1000);
      const [high, balanced, batterySaver] = found;
      if (found.length !== 3) throw new Error('GPS_MODE_OPTIONS is not three presets');
      return { high, balanced, batterySaver };
    },
  }),
  textFact(
    'recording.gpsGoodMetres',
    'src/features/recording/lib/gpsQuality.ts',
    tsConst('GPS_GOOD_ACCURACY_M')
  ),
  textFact(
    'recording.accuracyDefaultMetres',
    RECORDING_PREFERENCES,
    tsConst('DEFAULT_ACCURACY_REJECT_THRESHOLD_M')
  ),
  textFact(
    'recording.accuracyBoundsMetres',
    RECORDING_PREFERENCES,
    tsNumberObject('ACCURACY_REJECT_BOUNDS_M')
  ),
  textFact(
    'recording.autoPauseWaitSeconds',
    RECORDING_PREFERENCES,
    tsConst('DEFAULT_AUTO_PAUSE_DURATION_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'recording.autoPauseWaitBoundsSeconds',
    RECORDING_PREFERENCES,
    tsNumberObject('AUTO_PAUSE_DURATION_BOUNDS_MS', 1 / 1000)
  ),
  textFact(
    'recording.autoPauseSpeedBoundsKmh',
    RECORDING_PREFERENCES,
    tsNumberObject('AUTO_PAUSE_THRESHOLD_BOUNDS_KMH')
  ),
  textFact(
    'recording.autoPauseKmh',
    'src/features/recording/lib/sportCategoryDetector.ts',
    tsNumberObject('DEFAULT_AUTO_PAUSE_KMH')
  ),
  textFact(
    'recording.autoPauseResumeFactor',
    'src/features/recording/lib/autoPause.ts',
    tsConst('RESUME_HYSTERESIS_FACTOR')
  ),
  textFact(
    'recording.teleportMetresPerSecond',
    'src/features/recording/lib/sportCategoryDetector.ts',
    tsNumberObject('MAX_PLAUSIBLE_SPEED_MS')
  ),
  textFact(
    'recording.reanchorFixes',
    'src/features/recording/stores/RecordingStore.ts',
    tsConst('REANCHOR_AFTER')
  ),
  textFact(
    'recording.gpsWarningSeconds',
    'src/features/recording/lib/constants.ts',
    tsConst('GPS_WARNING_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'recording.gpsAlertSeconds',
    'src/features/recording/lib/constants.ts',
    tsConst('GPS_ALERT_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'recording.backupSeconds',
    'src/features/recording/lib/constants.ts',
    tsConst('BACKUP_INTERVAL_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'recording.liveActivityRefreshSeconds',
    'src/features/recording/lib/constants.ts',
    tsConst('LIVE_ACTIVITY_REFRESH_MS'),
    { times: 1 / 1000 }
  ),
  textFact('recording.liveActivityStaleSeconds', 'src/features/recording/lib/constants.ts', {
    symbol: 'LIVE_ACTIVITY_STALE_MS',
    read(text) {
      const refresh = tsConst('LIVE_ACTIVITY_REFRESH_MS').read(text, () => '') as number;
      const found = /LIVE_ACTIVITY_STALE_MS\s*=\s*LIVE_ACTIVITY_REFRESH_MS\s*\*\s*(\d+)\s*;/.exec(
        text
      );
      if (!found) throw new Error('no const LIVE_ACTIVITY_STALE_MS');
      return (refresh * Number(found[1])) / 1000;
    },
  }),
  textFact(
    'recording.liveActivityEndedMinutes',
    'src/features/recording/lib/constants.ts',
    tsConst('LIVE_ACTIVITY_ENDED_DISMISS_MS'),
    { times: 1 / 60_000 }
  ),
  textFact(
    'recording.sensorStaleSeconds',
    'src/features/recording/lib/sensorSamples.ts',
    tsConst('SENSOR_STALE_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'recording.elevationGainMetres',
    'src/features/recording/lib/elevationChange.ts',
    tsConst('ELEVATION_GAIN_HYSTERESIS_M')
  ),
  textFact(
    'recording.restPresetsSeconds',
    'src/features/recording/lib/strengthRest.ts',
    tsNumberList('REST_PRESETS_SECS')
  ),
  textFact(
    'recording.setConfirmSeconds',
    'src/features/recording/screens/StrengthSetSheet.tsx',
    tsConst('ENDING_COUNTDOWN_SECS')
  ),
  textFact(
    'recording.forgottenHours',
    `${ENGINE}/strength/live_edit.rs`,
    rustConst('FORGOTTEN_AFTER_SECS'),
    {
      times: 1 / 3600,
    }
  ),
  textFact(
    'recording.assumedSaveHours',
    `${ENGINE}/strength/recording.rs`,
    rustConst('ASSUMED_SAVE_AFTER_SECS'),
    {
      times: 1 / 3600,
    }
  ),
  textFact(
    'watch.gettingReadySeconds',
    'src/features/settings/lib/watchImportLines.ts',
    tsConst('PREPARING_SLOW_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'recording.watchKeepDays',
    `${ENGINE}/persistence/strength/watch_press.rs`,
    rustConst('KEEP_FOR_WATCH_SECS'),
    {
      times: 1 / 86_400,
    }
  ),
  textFact(
    'recording.watchPlanDays',
    `${ENGINE}/persistence/watch_plan.rs`,
    rustConst('WINDOW_DAYS')
  ),
  textFact(
    'recording.watchPlanEntries',
    `${ENGINE}/persistence/watch_plan.rs`,
    rustConst('MOST_ENTRIES')
  ),
  textFact(
    'sync.calendarDaysBack',
    `${ENGINE}/net/sync/calendar.rs`,
    rustConst('CALENDAR_DAYS_BACK')
  ),
  textFact('sync.calendarDaysOn', `${ENGINE}/net/sync/calendar.rs`, rustConst('CALENDAR_DAYS_ON')),
  textFact('plan.exchangeBrake', `${ENGINE}/net/exchange.rs`, rustConst('BRAKE')),
  textFact('plan.exchangeDayLimit', `${ENGINE}/net/exchange.rs`, rustConst('DAY_LIMIT')),
  textFact('plan.exchangeUndoSeconds', `${ENGINE}/net/exchange.rs`, rustConst('UNDO_SECONDS')),
  textFact(
    'recording.inferredRestSeconds',
    `${ENGINE}/strength/live_edit/from_rows.rs`,
    rustRange('INFERRED_REST_RANGE')
  ),
  textFact(
    'recording.inferredRestStepSeconds',
    `${ENGINE}/strength/live_edit/from_rows.rs`,
    rustConst('INFERRED_REST_STEP_SECS')
  ),
  textFact(
    'recording.supersetRestSeconds',
    `${ENGINE}/strength/live_edit/from_rows.rs`,
    rustConst('SUPERSET_REST_SECS')
  ),
  textFact(
    'recording.plateToleranceGrams',
    `${ENGINE}/strength/loading.rs`,
    rustConst('ROUNDING'),
    {
      times: 1 / 1_000_000,
    }
  ),
  textFact(
    'recording.notificationBodyMax',
    `${ENGINE}/notifications.rs`,
    rustConst('NOTIFICATION_BODY_MAX')
  ),
  textFact(
    'recording.notificationPlaceMax',
    `${ENGINE}/notifications.rs`,
    rustConst('MAX_PLACE_NAME')
  ),
  textFact(
    'recording.newSectionMinutes',
    `${ENGINE}/notifications/pooled.rs`,
    rustConst('NEW_SECTION_WINDOW_SECS'),
    { times: 1 / 60 }
  ),
  textFact(
    'recording.notificationUsualDeadbandPercent',
    `${ENGINE}/persistence/sections/ranking.rs`,
    rustConst('TREND_DEADBAND'),
    { times: 100 }
  ),
  textFact(
    'recording.notificationFtpWatts',
    `${ENGINE}/notifications/pooled.rs`,
    rustConst('MIN_FTP_STEP_WATTS')
  ),
  textFact('recording.pulledRideHours', `${ENGINE}/push/pulled.rs`, {
    symbol: 'ANNOUNCE_WITHIN',
    read(text) {
      const found = /const\s+ANNOUNCE_WITHIN\s*:[^=]+=\s*Duration::hours\((\d+)\)/.exec(text);
      if (!found) throw new Error('no const ANNOUNCE_WITHIN');
      return Number(found[1]);
    },
  }),
  textFact(
    'recording.deviceTokenDays',
    'oauth-proxy/src/devices.ts',
    tsConst('DEVICE_TOKEN_TTL_SECONDS'),
    { times: 1 / 86_400 }
  ),
  textFact(
    'recording.devicesPerAthlete',
    'oauth-proxy/src/devices.ts',
    tsConst('MAX_TOKENS_PER_ATHLETE')
  ),
  textFact(
    'recording.uploadRetries',
    `${ENGINE}/persistence/ride_uploads.rs`,
    rustConst('MAX_AUTO_RETRIES')
  ),
  textFact(
    'recording.uploadBackoffSeconds',
    `${ENGINE}/persistence/ride_uploads.rs`,
    rustConst('BACKOFF_BASE_MS'),
    {
      times: 1 / 1000,
    }
  ),
  textFact(
    'recording.uploadBackoffCapMinutes',
    `${ENGINE}/persistence/ride_uploads.rs`,
    rustConst('BACKOFF_CAP_MS'),
    {
      times: 1 / 60_000,
    }
  ),
  textFact('recording.uploadRestMinutes', `${ENGINE}/net/upload_schedule.rs`, {
    symbol: 'RESTING_WAIT',
    read(text) {
      const found = /const\s+RESTING_WAIT\s*:[^=]+=\s*Duration::from_secs\(([^)]+)\)/.exec(text);
      if (!found) throw new Error('no const RESTING_WAIT');
      return (evalRustExpr(found[1] ?? '') as number) / 60;
    },
  }),
  textFact('recording.workoutImportMaxSteps', `${ENGINE}/fit/workout.rs`, rustConst('MAX_PLAYED')),

  // Sealed backups.
  textFact('seal.memoryMiB', `${ENGINE}/persistence/seal/mod.rs`, rustConst('KDF_M_KIB'), {
    times: 1 / 1024,
  }),
  textFact('seal.passes', `${ENGINE}/persistence/seal/mod.rs`, rustConst('KDF_T')),
  textFact('seal.lanes', `${ENGINE}/persistence/seal/mod.rs`, rustConst('KDF_P')),
  textFact('seal.mostMemoryMiB', `${ENGINE}/persistence/seal/layout.rs`, rustConst('MAX_M_KIB'), {
    times: 1 / 1024,
  }),
  textFact('seal.mostPasses', `${ENGINE}/persistence/seal/layout.rs`, rustConst('MAX_T')),
  textFact('seal.mostLanes', `${ENGINE}/persistence/seal/layout.rs`, rustConst('MAX_P')),
  textFact(
    'debug.unlockTaps',
    'src/features/settings/components/DeveloperSection.tsx',
    tsConst('UNLOCK_TAPS')
  ),
  textFact(
    'debug.unlockSeconds',
    'src/features/settings/components/DeveloperSection.tsx',
    tsConst('UNLOCK_WINDOW_MS'),
    { times: 1 / 1000 }
  ),
  textFact(
    'backup.keepNewest',
    'src/features/settings/lib/autobackup/backends/retention.ts',
    tsConst('KEEP_RECENT')
  ),
  textFact(
    'backup.keepWeeks',
    'src/features/settings/lib/autobackup/backends/retention.ts',
    tsConst('KEEP_WEEKS')
  ),
  textFact(
    'backup.keepMonths',
    'src/features/settings/lib/autobackup/backends/retention.ts',
    tsConst('KEEP_MONTHS')
  ),
];

// Reading and writing the facts.

/** A value scaled and rounded, so a factor such as 1/60 leaves no binary fraction behind. */
function scaled(spec: FactSpec, value: unknown): unknown {
  let out = value;
  if (spec.times !== undefined) {
    if (typeof out !== 'number') throw new Error(`${spec.reader.symbol} is not a number`);
    out = Number((out * spec.times).toPrecision(12));
  }
  if (spec.lookup) {
    const key = String(out);
    out = spec.lookup[key];
    if (out === undefined)
      throw new Error(`${spec.reader.symbol} is ${key}, which no table row names`);
  }
  return out;
}

/** Every fact the specs name, read from the files under `root`, and why any could not be read. */
export async function readFacts(
  root: string,
  specs: FactSpec[] = FACTS
): Promise<{ facts: Facts; problems: string[] }> {
  const facts: Facts = {};
  const problems: string[] = [];
  for (const spec of specs) {
    const where = `${spec.id}: ${spec.from} ${spec.reader.symbol}`;
    try {
      let raw: unknown;
      if (spec.kind === 'text') {
        const path = join(root, spec.from);
        if (!existsSync(path)) throw new Error('the file is gone');
        raw = spec.reader.read(readFileSync(path, 'utf8'), (other) =>
          readFileSync(join(root, other), 'utf8')
        );
      } else {
        const module = (await import(pathToFileURL(join(root, spec.from)).href)) as Record<
          string,
          unknown
        >;
        raw = spec.reader.read(module);
      }
      facts[spec.id] = { value: scaled(spec, raw), from: spec.from, symbol: spec.reader.symbol };
    } catch (error) {
      problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { facts, problems };
}

function sorted(facts: Facts): Facts {
  return Object.fromEntries(Object.entries(facts).sort(([a], [b]) => a.localeCompare(b)));
}

/** The facts file's text: every entry by id, sorted, so a change is one hunk. */
export function factsText(facts: Facts): string {
  return `${JSON.stringify(sorted(facts), null, 2)}\n`;
}

export function readFactsFile(root: string): Facts | undefined {
  const path = join(root, FACTS_FILE);
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, 'utf8')) as Facts;
}

/** Writes the facts, keeping the command help entries the file already holds. */
export function writeFacts(root: string, facts: Facts, cli?: Facts): void {
  const kept = Object.fromEntries(
    Object.entries(cli ?? readFactsFile(root) ?? {}).filter(([id]) => id.startsWith(CLI_PREFIX))
  );
  writeFileSync(join(root, FACTS_FILE), factsText({ ...facts, ...kept }));
}

// Pages.

interface Claim {
  says?: unknown;
  proof?: unknown;
}

interface Page {
  path: string;
  claims: Claim[] | undefined;
  body: string;
  /** The lines before the body, so a problem names the line in the file. */
  bodyStart: number;
}

function readPage(path: string, text: string): Page {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const [, frontText, body] = match ?? [];
  if (frontText === undefined || body === undefined)
    return { path, claims: undefined, body: text, bodyStart: 0 };
  const front = loadYaml(frontText);
  const claims = isRecord(front) ? front.claims : undefined;
  return {
    path,
    claims: Array.isArray(claims) ? (claims as Claim[]) : undefined,
    body,
    bodyStart: text.slice(0, text.length - body.length).split('\n').length - 1,
  };
}

function pageFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) visit(path);
      else if (/\.mdx?$/.test(entry)) out.push(relative(root, path).split(sep).join('/'));
    }
  };
  visit(join(root, PAGES_DIR));
  return out;
}

function pages(root: string): Page[] {
  return pageFiles(root).map((path) => readPage(path, readFileSync(join(root, path), 'utf8')));
}

/** A proof as `path` or `path#symbol`. */
function splitProof(proof: string): { path: string; symbol?: string } {
  const at = proof.indexOf('#');
  return at === -1 ? { path: proof } : { path: proof.slice(0, at), symbol: proof.slice(at + 1) };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Rust comments and strings. A lifetime such as `'a` is no literal, so it stays code. */
const RUST_NOISE =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[^'\n]{1,10}|[^'\\\n])'/g;

/** Comments and string literals in the braced languages, TypeScript and its neighbours. */
const BRACED_NOISE =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;

/** Comments and string literals in Python. */
const PYTHON_NOISE = /#[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;

/** The braced languages whose comments and strings are blanked. */
const BRACED_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|kt|swift|java)$/;

/**
 * A file's text with its comments and string literals blanked, so a symbol is found only where the
 * code uses it. A symbol said in a comment or a string is not in the code. A data file is read as
 * it is, since a key of a JSON file is a string.
 */
function codeOf(path: string, text: string): string {
  if (path.endsWith('.rs')) return text.replace(RUST_NOISE, ' ');
  if (BRACED_FILE.test(path)) return text.replace(BRACED_NOISE, ' ');
  if (path.endsWith('.py')) return text.replace(PYTHON_NOISE, ' ');
  return text;
}

function claimProblems(root: string, page: Page): string[] {
  if (!page.claims) {
    return [`${page.path}: lists no claims (write claims: [] when it makes none)`];
  }
  const problems: string[] = [];
  page.claims.forEach((claim, index) => {
    if (typeof claim.proof !== 'string' || claim.proof.trim() === '') {
      problems.push(`${page.path}: claim ${index + 1} names no proof`);
      return;
    }
    const { path, symbol } = splitProof(claim.proof.trim());
    const file = join(root, path);
    if (!existsSync(file)) {
      problems.push(`${page.path}: claim ${index + 1} cites ${claim.proof}, and ${path} is gone`);
      return;
    }
    if (symbol === undefined) return;
    const text = statSync(file).isFile() ? codeOf(path, readFileSync(file, 'utf8')) : '';
    if (!new RegExp(`(^|[^\\w])${escapeRegExp(symbol)}($|[^\\w])`).test(text)) {
      problems.push(
        `${page.path}: claim ${index + 1} cites ${claim.proof}, and ${path} has no ${symbol} outside its comments and strings`
      );
    }
  });
  return problems;
}

function tokenProblems(page: Page, facts: Facts): string[] {
  const problems: string[] = [];
  for (const [, token = ''] of page.body.matchAll(FACT_TOKEN)) {
    try {
      writtenFact(token, factValue(token, facts));
    } catch (error) {
      problems.push(`${page.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

const NUMBER_WORDS = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const FIGURE_UNITS = 'metres?|meters?|m|km|percent|degrees?|visits?|points?|activities|seconds?';

/** A numeral or a number word with a unit after it, or a numeral with a percent sign. */
const TYPED_FIGURE = new RegExp(
  `(?<![\\w.])(?:\\d[\\d,]*(?:\\.\\d+)?|${NUMBER_WORDS})\\s*(?:%|(?:${FIGURE_UNITS})(?![\\w]))`,
  'gi'
);

/** A deliberate exception: a comment giving the reason the figure is typed. */
const FIGURE_REASON = /<!--\s*figure:\s*(\S[^]*?)\s*-->/;

/**
 * The figures a page types by hand: a number with a unit in its prose, outside code, front matter
 * and fact tokens. Each is a figure the tree owns or a figure the page may keep only with a reason.
 */
function figureProblems(page: Page): string[] {
  const problems: string[] = [];
  let fenced = false;
  page.body.split('\n').forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced || FIGURE_REASON.test(line)) return;
    const prose = line
      .replace(/<!--[^]*?-->/g, ' ')
      .replace(/`[^`]*`/g, ' ')
      .replace(/\{\{[^}]*\}\}/g, ' FACT ');
    for (const found of prose.matchAll(TYPED_FIGURE)) {
      problems.push(
        `${page.path}:${page.bodyStart + index + 1}: types the figure "${found[0]}": take it from a fact, or mark the line <!-- figure: why it is typed -->`
      );
    }
  });
  return problems;
}

/** The command that writes the facts file. */
export const REGENERATE = 'npx tsx scripts/docs-facts.ts';

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Everything wrong between the docs and the tree: the facts file against the facts read now, each
 * page's fact names against the file, and each page's claims against the files they cite.
 */
export async function checkDocs(root: string, specs: FactSpec[] = FACTS): Promise<string[]> {
  const { facts, problems } = await readFacts(root, specs);
  const committed = readFactsFile(root);
  if (!committed) {
    problems.push(`${FACTS_FILE} is missing: run ${REGENERATE}`);
  } else {
    for (const [id, fact] of Object.entries(facts)) {
      const held = committed[id];
      if (!held) problems.push(`${id}: not in ${FACTS_FILE}: run ${REGENERATE}`);
      else if (!same(held, fact)) {
        problems.push(
          `${id}: ${FACTS_FILE} holds ${JSON.stringify(held.value)}, the tree ${JSON.stringify(fact.value)}: run ${REGENERATE}`
        );
      }
    }
    const read = new Set(specs.map((spec) => spec.id));
    for (const id of Object.keys(committed)) {
      if (!id.startsWith(CLI_PREFIX) && !read.has(id)) {
        problems.push(`${id}: in ${FACTS_FILE} but read from nowhere: run ${REGENERATE}`);
      }
    }
  }
  for (const page of pages(root)) {
    problems.push(...claimProblems(root, page));
    problems.push(...figureProblems(page));
    if (committed) problems.push(...tokenProblems(page, committed));
  }
  return problems;
}

// The sweep.

/** Git against `root` alone: a hook's exported repository pointers are left out. */
function git(root: string, args: string[]): string {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  return execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim();
}

/**
 * The pages whose cited files changed in a commit after the page's own last commit, with those
 * files. A page leaves the list when it is next committed, which is the record that it was read
 * against the change. A page never committed has nothing to compare with and is left out.
 */
export function changedCitations(root: string): { page: string; files: string[] }[] {
  const out: { page: string; files: string[] }[] = [];
  for (const page of pages(root)) {
    const last = git(root, ['log', '-1', '--format=%H', '--', page.path]);
    if (last === '') continue;
    const cited = [
      ...new Set(
        (page.claims ?? [])
          .map((claim) =>
            typeof claim.proof === 'string' ? splitProof(claim.proof.trim()).path : ''
          )
          .filter((path) => path !== '')
      ),
    ].sort();
    const files = cited.filter(
      (path) => git(root, ['log', '-1', '--format=%H', `${last}..HEAD`, '--', path]) !== ''
    );
    if (files.length > 0) out.push({ page: page.path, files });
  }
  return out;
}
