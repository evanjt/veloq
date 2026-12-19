/**
 * The check that holds every docs walk (site/src/walks.ts) to the app's source.
 *
 * The source is parsed, not searched as text. Each testID a walk taps is found on the JSX element,
 * or the object a list renders, that carries it, and the step's label must be one that element
 * shows: a `t('key')` call inside it, or the header title of the screen it opens, since a hub row
 * is titled from the header of its screen (src/shared/app/screenHeaders.ts). The tab a walk
 * starts on is titled from `TAB_TITLE_KEYS`, and the screen it reaches must be a route under
 * src/app. Every label must resolve in English, where every locale's fallback chain ends.
 *
 * A problem names each page that uses the walk, or the walks file when no page does yet, so a
 * removed testID, a deleted screen or a header that lost its title fails the landing and says
 * which page shows the stale path.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';

import {
  WALK_TOKEN,
  WALKS_FILE,
  type AppWalk,
  type ConnectWalk,
  type Walks,
} from '../../site/src/walks';
import { GALLERY_TOKEN } from './docsGallery';
import {
  LABEL_TOKEN,
  LOCALES_DIR,
  readBundles,
  readPages,
  resolveLabel,
  type DocPage,
  type LabelBundles,
} from './docsLabels';

/** The app's source, which every testID and screen is read from. */
export const SOURCE_DIR = 'src';

/** The router's screens: a route is a file's path under here, without its extension. */
export const APP_DIR = 'src/app';

/** The table of every screen's header and every tab's title. */
export const HEADERS_FILE = 'src/shared/app/screenHeaders.ts';

/** The bottom tab bar, whose items name each tab's button by key and route. */
export const TAB_BAR_FILE = 'src/shared/ui/BottomTabBar.tsx';

/** The heading component, and the level at which it heads a group of rows. */
const HEADING_ELEMENT = 'SectionTitle';
const GROUP_LEVEL = 'group';

/** A source file: its path from the repository root, and its text. */
export interface SourceFile {
  path: string;
  text: string;
}

/** A JSX element, or an object a list renders, that carries a testID. */
interface Carrier {
  path: string;
  /** The label keys it shows: the literal first argument of each `t(...)` call inside it. */
  keys: Set<string>;
  /** The routes it opens: a literal `route` or `href`, or a literal path it navigates to. */
  opens: Set<string>;
}

interface Header {
  titleKey?: string;
  title?: string;
}

export interface SourceIndex {
  /** Carriers by the literal testID they carry. */
  exact: Map<string, Carrier[]>;
  /** Carriers whose testID is a template with a literal head, as a pattern over the whole id. */
  patterns: { pattern: RegExp; carrier: Carrier }[];
  /** Every route the router serves, with the tab group's folder dropped and `/index` too. */
  screens: Set<string>;
  /** `TAB_TITLE_KEYS`: each tab's name to the key of its title. */
  tabs: Map<string, string>;
  /** `SCREEN_HEADERS` and `TAB_HEADERS`: each route to its header, null for one with none. */
  headers: Map<string, Header | null>;
  /** The literal testIDs of every group heading, the headings a row sits under on screen. */
  groups: Set<string>;
  /** Each tab's name to the key of its item in the tab bar. */
  tabKeys: Map<string, string>;
  /** Each route to the file under APP_DIR that serves it. */
  routeFiles: Map<string, string>;
}

/** The bundle every English label resolves in at the end of its fallback chain. */
const ENGLISH_BUNDLE = `${LOCALES_DIR}/en-GB.json`;

const NAVIGATING_CALLS = new Set(['navigateTo', 'push', 'navigate', 'replace']);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nameOf(name: ts.Node): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

/** A literal string an expression always is, or undefined. */
function literalOf(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isJsxExpression(node)) return literalOf(node.expression);
  if (ts.isParenthesizedExpression(node)) return literalOf(node.expression);
  return undefined;
}

/** What a testID can be: each literal it may take, and each template with a literal head. */
function testIdForms(node: ts.Node | undefined): { exact?: string; pattern?: RegExp }[] {
  if (!node) return [];
  const literal = literalOf(node);
  if (literal !== undefined) return [{ exact: literal }];
  if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node)) {
    return testIdForms(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...testIdForms(node.whenTrue), ...testIdForms(node.whenFalse)];
  }
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    return [...testIdForms(node.left), ...testIdForms(node.right)];
  }
  if (ts.isTemplateExpression(node) && node.head.text !== '') {
    const body = node.templateSpans.map((span) => `.+${escapeRegExp(span.literal.text)}`);
    return [{ pattern: new RegExp(`^${escapeRegExp(node.head.text)}${body.join('')}$`) }];
  }
  return [];
}

/** A route as a header table or a walk names it, from a path a navigation call takes. */
function routeOfPath(path: string): string {
  return path.replace(/^\//, '').replace(/[?#].*$/, '');
}

/** The keys and routes a carrier shows and opens, read from everything inside it. */
function carrierOf(path: string, node: ts.Node): Carrier {
  const keys = new Set<string>();
  const opens = new Set<string>();
  const visit = (at: ts.Node) => {
    if (ts.isCallExpression(at)) {
      const callee = ts.isIdentifier(at.expression)
        ? at.expression.text
        : ts.isPropertyAccessExpression(at.expression)
          ? at.expression.name.text
          : undefined;
      const first = literalOf(at.arguments[0]);
      if (first !== undefined && callee === 't') keys.add(first);
      if (first?.startsWith('/') && callee && NAVIGATING_CALLS.has(callee)) {
        opens.add(routeOfPath(first));
      }
    }
    if (ts.isJsxAttribute(at) || ts.isPropertyAssignment(at)) {
      const name = nameOf(at.name);
      const value = literalOf(at.initializer);
      if (name === 'route' && value !== undefined) opens.add(routeOfPath(value));
      if (name === 'href' && value?.startsWith('/')) opens.add(routeOfPath(value));
    }
    ts.forEachChild(at, visit);
  };
  visit(node);
  return { path, keys, opens };
}

/** The element a JSX attribute sits on, with its children, or the object a property sits in. */
function carrierNode(at: ts.JsxAttribute | ts.PropertyAssignment): ts.Node {
  if (ts.isPropertyAssignment(at)) return at.parent;
  const element = at.parent.parent;
  return ts.isJsxOpeningElement(element) ? element.parent : element;
}

/** An object literal the declaration of `name` is, through `as` and `satisfies`. */
function objectDeclared(source: ts.SourceFile, name: string): ts.ObjectLiteralExpression | null {
  let found: ts.ObjectLiteralExpression | null = null;
  const visit = (at: ts.Node) => {
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && at.name.text === name) {
      let value = at.initializer;
      while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))) {
        value = value.expression;
      }
      if (value && ts.isObjectLiteralExpression(value)) found = value;
    }
    if (!found) ts.forEachChild(at, visit);
  };
  visit(source);
  return found;
}

function entriesOf(object: ts.ObjectLiteralExpression | null): [string, ts.Expression][] {
  if (!object) return [];
  return object.properties.flatMap((property) => {
    if (!ts.isPropertyAssignment(property)) return [];
    const name = nameOf(property.name);
    return name === undefined ? [] : [[name, property.initializer] as [string, ts.Expression]];
  });
}

function headerOf(value: ts.Expression): Header | null {
  if (!ts.isObjectLiteralExpression(value)) return null;
  const header: Header = {};
  for (const [name, field] of entriesOf(value)) {
    const text = literalOf(field);
    if (text === undefined) continue;
    if (name === 'titleKey') header.titleKey = text;
    if (name === 'title') header.title = text;
  }
  return header;
}

/** The routes a file under APP_DIR serves, none for a layout or a special file. */
function screenOf(path: string): string[] {
  if (!path.startsWith(`${APP_DIR}/`) || !/\.tsx?$/.test(path)) return [];
  const route = path.slice(APP_DIR.length + 1).replace(/\.tsx?$/, '');
  const base = route.split('/').pop() ?? '';
  if (base.startsWith('_') || base.startsWith('+')) return [];
  const forms = new Set([route]);
  for (const form of [...forms]) forms.add(form.replace(/^\(tabs\)\//, ''));
  for (const form of [...forms]) if (form.endsWith('/index')) forms.add(form.slice(0, -6));
  return [...forms];
}

/** Whether a testID attribute sits on a heading at the group level. */
function isGroupHeading(at: ts.JsxAttribute): boolean {
  const element = at.parent.parent;
  if (!ts.isIdentifier(element.tagName) || element.tagName.text !== HEADING_ELEMENT) return false;
  return element.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      nameOf(attribute.name) === 'level' &&
      literalOf(attribute.initializer) === GROUP_LEVEL
  );
}

/** The tab bar's items, each object with a literal `key` and `route`, as tab name to key. */
function tabItemsOf(source: ts.SourceFile): [string, string][] {
  const items: [string, string][] = [];
  const visit = (at: ts.Node) => {
    if (ts.isObjectLiteralExpression(at)) {
      const fields = new Map(entriesOf(at).map(([name, value]) => [name, literalOf(value)]));
      const key = fields.get('key');
      const route = fields.get('route');
      if (key !== undefined && route?.startsWith('/')) {
        items.push([route === '/' ? '(feed)' : routeOfPath(route), key]);
      }
    }
    ts.forEachChild(at, visit);
  };
  visit(source);
  return items;
}

/** Every testID, screen, tab title and header the source declares. */
export function buildSourceIndex(files: SourceFile[]): SourceIndex {
  const index: SourceIndex = {
    exact: new Map(),
    patterns: [],
    screens: new Set(),
    tabs: new Map(),
    headers: new Map(),
    groups: new Set(),
    tabKeys: new Map(),
    routeFiles: new Map(),
  };
  for (const file of files) {
    for (const screen of screenOf(file.path)) {
      index.screens.add(screen);
      index.routeFiles.set(screen, file.path);
    }
    const isHeaders = file.path === HEADERS_FILE;
    if (!isHeaders && !file.text.includes('testID')) continue;
    const kind = file.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true, kind);
    if (isHeaders) {
      for (const [name, value] of entriesOf(objectDeclared(source, 'TAB_TITLE_KEYS'))) {
        const key = literalOf(value);
        if (key !== undefined) index.tabs.set(name, key);
      }
      for (const table of ['SCREEN_HEADERS', 'TAB_HEADERS']) {
        for (const [name, value] of entriesOf(objectDeclared(source, table))) {
          index.headers.set(name, headerOf(value));
        }
      }
    }
    if (file.path === TAB_BAR_FILE) {
      for (const [tab, key] of tabItemsOf(source)) index.tabKeys.set(tab, key);
    }
    const visit = (at: ts.Node) => {
      if ((ts.isJsxAttribute(at) || ts.isPropertyAssignment(at)) && nameOf(at.name) === 'testID') {
        const forms = testIdForms(at.initializer);
        if (ts.isJsxAttribute(at) && isGroupHeading(at)) {
          for (const form of forms) if (form.exact !== undefined) index.groups.add(form.exact);
        }
        if (forms.length > 0) {
          const carrier = carrierOf(file.path, carrierNode(at));
          for (const form of forms) {
            if (form.exact !== undefined) {
              index.exact.set(form.exact, [...(index.exact.get(form.exact) ?? []), carrier]);
            } else if (form.pattern) {
              index.patterns.push({ pattern: form.pattern, carrier });
            }
          }
        }
      }
      ts.forEachChild(at, visit);
    };
    visit(source);
  }
  return index;
}

function carriersOf(testID: string, index: SourceIndex): Carrier[] {
  return [
    ...(index.exact.get(testID) ?? []),
    ...index.patterns.filter(({ pattern }) => pattern.test(testID)).map(({ carrier }) => carrier),
  ];
}

/** The Connect site's pages a walk may name, and its source files, which carry the test ids. */
export interface ConnectSource {
  /** The capture names of scripts/connect-screenshots.ts. */
  pages: string[];
  files: SourceFile[];
}

/** The folder of the Connect site's source. */
export const CONNECT_DIR = 'web/connect';

const DATA_TESTID = /\bdata-testid=(?:"([^"{}]+)"|'([^'{}]+)'|\{["'`]([^"'`$]+)["'`]\})/g;

/** The files of the Connect source that carry `data-testid` with this literal value. */
function connectCarriers(testId: string, connect: ConnectSource): string[] {
  return connect.files
    .filter((file) =>
      [...file.text.matchAll(DATA_TESTID)].some((m) => (m[1] ?? m[2] ?? m[3]) === testId)
    )
    .map((file) => file.path)
    .sort();
}

/** Everything wrong with a walk to a Connect page, each as the rest of a sentence. */
function problemsOfConnectWalk(walk: ConnectWalk, connect: ConnectSource | undefined): string[] {
  if (!connect) return ['reaches a Connect page, and no Connect source was given'];
  const problems: string[] = [];
  if (!connect.pages.includes(walk.connect)) {
    problems.push(
      `reaches Connect page ${walk.connect}, which is no capture in connect-screenshots`
    );
  }
  if (connectCarriers(walk.crop, connect).length === 0) {
    problems.push(
      `crops to ${walk.crop}, which no element in ${CONNECT_DIR} carries as data-testid`
    );
  }
  return problems;
}

/** The Connect files a Connect walk's picture is drawn from: those carrying its element. */
export function connectWalkSources(walk: ConnectWalk, connect: ConnectSource): string[] {
  return connectCarriers(walk.crop, connect);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Everything wrong with one walk against the source, each as the rest of a sentence. */
function problemsOfWalk(
  walk: unknown,
  index: SourceIndex,
  bundles: LabelBundles,
  connect: ConnectSource | undefined
): string[] {
  if (isRecord(walk) && typeof walk['connect'] === 'string' && typeof walk['crop'] === 'string') {
    return problemsOfConnectWalk(walk as unknown as ConnectWalk, connect);
  }
  if (!isRecord(walk) || !Array.isArray(walk['steps']) || walk['steps'].length === 0) {
    return ['has no steps'];
  }
  const route = walk['route'];
  if (typeof route !== 'string') return ['names no route it reaches'];
  const steps: unknown[] = walk['steps'];
  const problems: string[] = [];

  if (!index.screens.has(route)) {
    problems.push(`reaches ${route}, which is no screen in ${APP_DIR}`);
  }
  const crop = walk['crop'];
  if (crop !== undefined && (typeof crop !== 'string' || carriersOf(crop, index).length === 0)) {
    problems.push(`crops to ${String(crop)}, which no element in ${SOURCE_DIR} carries`);
  }

  steps.forEach((step, at) => {
    const label = isRecord(step) ? step['label'] : undefined;
    if (!isRecord(step) || typeof label !== 'string') {
      problems.push(`step ${at + 1} names no label`);
      return;
    }
    if (resolveLabel(label, 'en-GB', bundles) === undefined) {
      problems.push(`step ${at + 1} label ${label} is in no English bundle`);
    }
    const last = at === steps.length - 1;

    if (typeof step['tab'] === 'string') {
      const tab = step['tab'];
      const titleKey = index.tabs.get(tab);
      if (at !== 0) {
        problems.push(`names tab ${tab} at step ${at + 1}, and a walk starts on its tab`);
      } else if (titleKey === undefined) {
        problems.push(`starts on ${tab}, which is not a tab`);
      } else if (titleKey !== label) {
        problems.push(`starts on tab ${tab}, titled ${titleKey}, not ${label}`);
      }
      return;
    }
    if (at === 0) problems.push('does not start on a tab');

    const testID = typeof step['group'] === 'string' ? step['group'] : step['tap'];
    if (typeof testID !== 'string') {
      problems.push(`step ${at + 1} is neither a tab, a group nor a tap`);
      return;
    }
    const carriers = carriersOf(testID, index);
    if (carriers.length === 0) {
      problems.push(`no element in ${SOURCE_DIR} carries testID ${testID}`);
      return;
    }
    const where = [...new Set(carriers.map((carrier) => carrier.path))].join(', ');
    const shown = carriers.some((carrier) => carrier.keys.has(label));

    if (typeof step['group'] === 'string') {
      if (last) problems.push(`ends on group ${testID}, not on a tap`);
      if (!shown) problems.push(`group ${testID} (${where}) shows no label ${label}`);
      return;
    }

    const opens = new Set(carriers.flatMap((carrier) => [...carrier.opens]));
    if (last && opens.size > 0 && !opens.has(route)) {
      problems.push(`tap ${testID} opens ${[...opens].join(', ')}, not ${route}`);
    }
    if (shown) return;
    const screens = last ? [route] : [...opens];
    if (screens.some((screen) => index.headers.get(screen)?.titleKey === label)) return;
    const untitled = screens.filter((screen) => !index.headers.get(screen)?.titleKey);
    problems.push(
      untitled.length > 0
        ? `tap ${testID} (${where}) shows no label ${label}, and ${untitled.join(', ')} has no header title`
        : `tap ${testID} (${where}) shows no label ${label}`
    );
  });
  return problems;
}

/**
 * The files a walk's picture is drawn from: every file carrying a testID it taps, groups under or
 * crops to, the screen it reaches, the header table, the tab bar and the English bundle its
 * labels resolve in. A picture is stale once one of them changes.
 */
export function walkSources(walk: AppWalk, index: SourceIndex): string[] {
  const files = new Set([HEADERS_FILE, TAB_BAR_FILE, ENGLISH_BUNDLE]);
  const route = index.routeFiles.get(walk.route);
  if (route) files.add(route);
  const ids = walk.steps.flatMap((step) =>
    'group' in step ? [step.group] : 'tap' in step ? [step.tap] : []
  );
  if (walk.crop !== undefined) ids.push(walk.crop);
  for (const id of ids) for (const carrier of carriersOf(id, index)) files.add(carrier.path);
  return [...files].sort();
}

/** Every problem between the walks, the pages that name them and the app's source. */
export function walkProblems(
  walks: Walks,
  pages: DocPage[],
  index: SourceIndex,
  bundles: LabelBundles,
  connect?: ConnectSource
): string[] {
  const users = new Map<string, string[]>();
  const problems: string[] = [];
  for (const page of pages) {
    const ids = new Set([...page.body.matchAll(WALK_TOKEN)].map(([, id = '']) => id));
    for (const id of ids) {
      if (!Object.hasOwn(walks, id)) {
        problems.push(`${page.path}: {{walk ${id}}} names no walk in ${WALKS_FILE}`);
      } else {
        users.set(id, [...(users.get(id) ?? []), page.path]);
      }
    }
  }
  for (const [id, walk] of Object.entries(walks)) {
    const pagesUsing = users.get(id);
    for (const problem of problemsOfWalk(walk, index, bundles, connect)) {
      if (pagesUsing) {
        for (const path of pagesUsing) problems.push(`${path}: {{walk ${id}}} ${problem}`);
      } else {
        problems.push(`${WALKS_FILE}: walk ${id} ${problem}`);
      }
    }
  }
  return problems;
}

/** Every TypeScript file of the app under SOURCE_DIR, tests left out. */
export function readSources(root: string): SourceFile[] {
  const out: SourceFile[] = [];
  const visit = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        if (entry !== '__tests__') visit(path);
      } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
        out.push({
          path: relative(root, path).split(sep).join('/'),
          text: readFileSync(path, 'utf8'),
        });
      }
    }
  };
  visit(join(root, SOURCE_DIR));
  return out;
}

/** The Connect site's source files, and the page names its captures go by. */
export function readConnectSource(root: string, pages: string[]): ConnectSource {
  const files: SourceFile[] = [];
  const visit = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) visit(path);
      else if (/\.tsx?$/.test(entry)) {
        files.push({
          path: relative(root, path).split(sep).join('/'),
          text: readFileSync(path, 'utf8'),
        });
      }
    }
  };
  visit(join(root, CONNECT_DIR));
  return { pages, files };
}

/** The walks file, or no walks when there is none. */
export function readWalks(root: string): Walks {
  const path = join(root, WALKS_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Walks) : {};
}

/** Everything wrong between the docs' walks and the app's source, read from `root`. */
export function checkDocWalks(root: string, connectPages: string[]): string[] {
  return walkProblems(
    readWalks(root),
    readPages(root),
    buildSourceIndex(readSources(root)),
    readBundles(root),
    readConnectSource(root, connectPages)
  );
}

/** A page under an `advanced` folder explains figures, and takes a diagram where no screen fits. */
function isAdvancedPage(path: string): boolean {
  return path.split('/').includes('advanced');
}

/**
 * Every basic page that names an app label, a screen or control the reader is told to open, and
 * shows none of them through a walk or a gallery picture, once per page and listing its keys. A
 * picture is written as a token so it is drawn from the code, never typed in by hand.
 */
export function unpicturedProblems(pages: DocPage[]): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    if (isAdvancedPage(page.path)) continue;
    const keys = [...new Set([...page.body.matchAll(LABEL_TOKEN)].map(([, key = '']) => key))];
    if (keys.length === 0) continue;
    const shown =
      new RegExp(WALK_TOKEN.source).test(page.body) ||
      new RegExp(GALLERY_TOKEN.source).test(page.body);
    if (!shown) {
      problems.push(
        `${page.path}: names ${keys.map((key) => `{{label ${key}}}`).join(', ')} with no {{walk}} or {{gallery}} picture on the page`
      );
    }
  }
  return problems;
}

/** Everything wrong between the basic pages' labels and their pictures, read from `root`. */
export function checkDocPictures(root: string): string[] {
  return unpicturedProblems(readPages(root));
}
