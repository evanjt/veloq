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
 * no claims, when a claim cites a path or symbol that is gone, and when a page types a figure with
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
      const tiers = [...body.matchAll(/\bd\s+if\s+d\s*<\s*([\d_.]+)\s*=>\s*(\d+)/g)];
      const block = /\bbase\b[^=]*=\s*match[^{]*\{([\s\S]*?)\}\s*;/.exec(body)?.[1] ?? '';
      const rest = /\b_\s*=>\s*(\d+)/.exec(block);
      const bonus = /\b\d+\s*\.\.=\s*(\d+)\s*=>\s*0\s*,\s*_\s*=>\s*(\d+)/.exec(body);
      const fallback = rest?.[1];
      if (tiers.length === 0 || fallback === undefined || !bonus) {
        throw new Error(`fn ${name} is not a length tier rule`);
      }
      const out: Record<string, number> = {};
      tiers.forEach((tier, index) => {
        out[`edge${index + 1}`] = Number(tier[1]!.replace(/_/g, ''));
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
const MATCHING_RS = `${RUST}/tracematch/src/matching.rs`;
const EDITING = `${ENGINE}/persistence/sections/editing.rs`;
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
    const text = statSync(file).isFile() ? readFileSync(file, 'utf8') : '';
    if (!new RegExp(`(^|[^\\w])${escapeRegExp(symbol)}($|[^\\w])`).test(text)) {
      problems.push(
        `${page.path}: claim ${index + 1} cites ${claim.proof}, and ${path} no longer has ${symbol}`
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
