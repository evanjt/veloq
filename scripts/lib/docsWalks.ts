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
 * A page step is a page of a screen's strip, an object with a literal `key` whose `label` shows the
 * step's label. A row step's testID is built from its place in the list, and it shows the
 * athlete's data, so only the key it is captioned by is checked, and that only in English. A sheet
 * step's label is the sheet's title: a `t('key')` call inside the control, in the file that
 * carries it, or in the screen the walk reaches.
 *
 * A problem names each page that uses the walk, or the walks file when no page does yet, so a
 * removed testID, a deleted screen or a header that lost its title fails the landing and says
 * which page shows the stale path.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import ts from 'typescript';

import {
  WALK_TOKEN,
  WALKS_FILE,
  type AppWalk,
  type ConnectWalk,
  type Walks,
  type WalkStep,
  stepTestId,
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

/** The pager whose strip builds `tab-${key}`, each tab titled by the screen that passes it. */
export const PAGE_TABS_FILE = 'src/shared/ui/SwipeableTabs.tsx';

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
  patterns: { pattern: RegExp; names: (string | undefined)[]; carrier: Carrier }[];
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
  /**
   * Every object with a literal `key` and a `label`, a strip's pages and a menu's entries, the key
   * to what the label shows.
   */
  pages: Map<string, Carrier[]>;
  /** The literal first argument of every `t(...)` call in each file. */
  fileKeys: Map<string, Set<string>>;
  /** The files setting each property or attribute to a literal, by `name=value`. */
  literalProps: Map<string, Set<string>>;
  /** Every string a screen that renders the page tabs holds, where the label of a tab is named. */
  pageTabLabels: Set<string>;
  /** The text of every source file, which text a step says the app shows from data is found in. */
  texts: string[];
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

/** The name a template span reads, `prefix` for both `${prefix}` and `${props.prefix}`. */
function spanName(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return undefined;
}

interface TestIdForm {
  exact?: string;
  /** A template as a pattern over the whole id, each substitution a group. */
  pattern?: RegExp;
  /** The name each group of the pattern is read from. */
  names?: (string | undefined)[];
}

/** What a testID can be: each literal it may take, and each template with a literal part. */
function testIdForms(node: ts.Node | undefined): TestIdForm[] {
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
  // A template is taken by its literal parts, and one whose parts hold no word would match
  // almost any testID at all.
  if (
    ts.isTemplateExpression(node) &&
    /[a-z0-9]/i.test(node.head.text + node.templateSpans.map((span) => span.literal.text).join(''))
  ) {
    const body = node.templateSpans.map((span) => `(.+)${escapeRegExp(span.literal.text)}`);
    return [
      {
        pattern: new RegExp(`^${escapeRegExp(node.head.text)}${body.join('')}$`),
        names: node.templateSpans.map((span) => spanName(span.expression)),
      },
    ];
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

/** A page of a strip: an object with a literal `key` and a `label`, as the key and the label. */
function stripPagesOf(path: string, source: ts.SourceFile): [string, Carrier][] {
  const pages: [string, Carrier][] = [];
  const visit = (at: ts.Node) => {
    if (ts.isObjectLiteralExpression(at)) {
      const entries = new Map(entriesOf(at));
      const key = literalOf(entries.get('key'));
      const label = entries.get('label');
      if (key !== undefined && label) pages.push([key, carrierOf(path, label)]);
    }
    ts.forEachChild(at, visit);
  };
  visit(source);
  return pages;
}

const T_CALL = /\bt\(\s*['"`]([^'"`$]+)['"`]/g;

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
    pages: new Map(),
    fileKeys: new Map(),
    literalProps: new Map(),
    pageTabLabels: new Set(),
    texts: [],
  };
  for (const file of files) {
    for (const screen of screenOf(file.path)) {
      index.screens.add(screen);
      index.routeFiles.set(screen, file.path);
    }
    index.fileKeys.set(
      file.path,
      new Set([...file.text.matchAll(T_CALL)].map(([, key = '']) => key))
    );
    index.texts.push(file.text);
    const isHeaders = file.path === HEADERS_FILE;
    const hasPages = /\blabel:/.test(file.text) && /\bkey:/.test(file.text);
    const buildsPageTabs = file.text.includes('<SwipeableTabs');
    if (!isHeaders && !hasPages && !buildsPageTabs && !file.text.includes('testID')) continue;
    const kind = file.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true, kind);
    if (buildsPageTabs) {
      const collect = (at: ts.Node) => {
        if (ts.isStringLiteral(at) || ts.isNoSubstitutionTemplateLiteral(at)) {
          index.pageTabLabels.add(at.text);
        }
        ts.forEachChild(at, collect);
      };
      collect(source);
    }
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
    if (hasPages) {
      for (const [key, carrier] of stripPagesOf(file.path, source)) {
        index.pages.set(key, [...(index.pages.get(key) ?? []), carrier]);
      }
    }
    const visit = (at: ts.Node) => {
      if (ts.isJsxAttribute(at) || ts.isPropertyAssignment(at)) {
        const name = nameOf(at.name);
        const value = literalOf(at.initializer);
        if (name !== undefined && value !== undefined) {
          const key = `${name}=${value}`;
          index.literalProps.set(key, new Set([...(index.literalProps.get(key) ?? []), file.path]));
        }
      }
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
              index.patterns.push({ pattern: form.pattern, names: form.names ?? [], carrier });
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

/**
 * The files that set a part of a templated testID: for `${testIDPrefix}-rename-button` matched by
 * `section-rename-button`, each file setting `testIDPrefix` to `section`. That file is the screen
 * that places the shared control, and what the control opens is often titled there.
 */
function settersOf(testID: string, index: SourceIndex): string[] {
  const files = new Set<string>();
  for (const { pattern, names } of index.patterns) {
    const match = pattern.exec(testID);
    if (!match) continue;
    names.forEach((name, at) => {
      if (name === undefined) return;
      for (const path of index.literalProps.get(`${name}=${match[at + 1] ?? ''}`) ?? []) {
        files.add(path);
      }
    });
  }
  return [...files];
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

/** Whether a link's path is a screen the router serves, a `[name]` segment taking any text. */
function linkMatchesScreen(link: string, index: SourceIndex): boolean {
  const path = link.replace(/^\/+/, '');
  for (const screen of index.screens) {
    const pattern = screen
      .split('/')
      .map((part) => (/^\[.+\]$/.test(part) ? '[^/]+' : escapeRegExp(part)))
      .join('/');
    if (new RegExp(`^${pattern}$`).test(path)) return true;
  }
  return false;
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
  const title = walk['title'];
  if (
    title !== undefined &&
    (typeof title !== 'string' || resolveLabel(title, 'en-GB', bundles) === undefined)
  ) {
    problems.push(`titles its screen ${String(title)}, which is in no English bundle`);
  }
  const crop = walk['crop'];
  if (crop !== undefined && (typeof crop !== 'string' || carriersOf(crop, index).length === 0)) {
    problems.push(`crops to ${String(crop)}, which no element in ${SOURCE_DIR} carries`);
  }

  steps.forEach((step, at) => {
    if (!isRecord(step)) {
      problems.push(`step ${at + 1} names no label`);
      return;
    }
    const isRow = typeof step['row'] === 'string';
    const label = isRow ? step['names'] : step['label'];
    if (typeof step['link'] === 'string') {
      const link = step['link'];
      if (at !== 0) problems.push(`has a link ${link} at step ${at + 1}, and a link starts a walk`);
      else if (!linkMatchesScreen(link, index)) {
        problems.push(`starts on link ${link}, which matches no screen in ${APP_DIR}`);
      }
      if (typeof label === 'string' && resolveLabel(label, 'en-GB', bundles) === undefined) {
        problems.push(`step ${at + 1} label ${label} is in no English bundle`);
      }
      return;
    }
    // A tap or scroll may go unlabelled: it adds nothing to the caption.
    const unlabelledStep =
      (typeof step['tap'] === 'string' || typeof step['scroll'] === 'string') &&
      label === undefined;
    if (typeof label !== 'string' && !unlabelledStep) {
      problems.push(
        isRow ? `step ${at + 1} names no key for its row` : `step ${at + 1} names no label`
      );
      return;
    }
    const key = typeof label === 'string' ? label : '';
    if (typeof label === 'string' && resolveLabel(label, 'en-GB', bundles) === undefined) {
      problems.push(`step ${at + 1} label ${label} is in no English bundle`);
    }
    const last = at === steps.length - 1;

    if (typeof step['start'] === 'string') {
      const start = step['start'];
      const open = step['open'];
      if (
        open !== undefined &&
        (typeof open !== 'string' || carriersOf(open, index).length === 0)
      ) {
        problems.push(`opens ${String(open)}, which no element in ${SOURCE_DIR} carries`);
      }
      if (at !== 0) {
        problems.push(
          `names start ${start} at step ${at + 1}, and a walk starts on its first step`
        );
        return;
      }
      const carriers = carriersOf(start, index);
      if (carriers.length === 0) {
        problems.push(`no element in ${SOURCE_DIR} carries testID ${start}`);
      } else if (!carriers.some((carrier) => carrier.keys.has(key))) {
        problems.push(`start ${start} shows no label ${label}`);
      }
      return;
    }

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
    if (at === 0) problems.push('does not start on a tab, a link or a screen');

    if (typeof step['choose'] === 'string') {
      const entry = step['choose'];
      const menus = index.pages.get(entry) ?? [];
      if (
        at === 0 ||
        !isRecord(steps[at - 1]) ||
        typeof (steps[at - 1] as Record<string, unknown>)['sheet'] !== 'string'
      ) {
        problems.push(
          `chooses ${entry} at step ${at + 1}, and a menu entry follows the step that opens the menu`
        );
      }
      if (!menus.some((carrier) => carrier.keys.has(key))) {
        problems.push(
          menus.length === 0
            ? `no menu in ${SOURCE_DIR} has an entry ${entry}`
            : `entry ${entry} (${[...new Set(menus.map((carrier) => carrier.path))].join(', ')}) shows no label ${label}`
        );
      }
      return;
    }
    if (typeof step['page'] === 'string') {
      const page = step['page'];
      const strip = index.pages.get(page) ?? [];
      if (!strip.some((carrier) => carrier.keys.has(key))) {
        problems.push(
          strip.length === 0
            ? `no strip in ${SOURCE_DIR} has a page ${page}`
            : `page ${page} (${[...new Set(strip.map((carrier) => carrier.path))].join(', ')}) shows no label ${label}`
        );
      }
      if (carriersOf(`tab-${page}`, index).length === 0) {
        problems.push(`no element in ${SOURCE_DIR} carries testID tab-${page}`);
      }
      return;
    }
    if (
      isRow &&
      (typeof step['at'] !== 'number' || !Number.isInteger(step['at']) || step['at'] < 0)
    ) {
      problems.push(`step ${at + 1} names no place in the list for row ${String(step['row'])}`);
      return;
    }

    if (typeof step['field'] === 'string') {
      if (step['field'] !== 'search')
        problems.push(`step ${at + 1} names field ${step['field']}, and only search is read`);
      if (![...index.fileKeys.values()].some((keys) => keys.has(key))) {
        problems.push(`no file in ${SOURCE_DIR} shows ${label} as the search placeholder`);
      }
      return;
    }

    if (typeof step['family'] === 'string') {
      const family = step['family'];
      // A family is a template `<family>${id}`, so a made-up id after the prefix finds its carrier.
      const carriers = carriersOf(`${family}x`, index);
      if (carriers.length === 0) {
        problems.push(`no element in ${SOURCE_DIR} builds ids from ${family}`);
        return;
      }
      if (!last) problems.push(`family ${family} opens a sheet, so it ends a walk`);
      // The sheet's title is shown beside the card, or by the screen the walk reaches.
      const files = [
        ...carriers.map((carrier) => dirname(carrier.path)),
        ...(index.routeFiles.has(route) ? [index.routeFiles.get(route) ?? ''] : []),
      ];
      const titled = [...index.fileKeys].some(
        ([path, keys]) => keys.has(key) && files.some((at) => path === at || dirname(path) === at)
      );
      if (!titled) {
        problems.push(
          `family ${family} (${[...new Set(carriers.map((carrier) => carrier.path))].join(', ')}) has no sheet beside it or at ${route} titled ${label}`
        );
      }
      return;
    }

    const testID = stepTestId(step as WalkStep);
    if (testID === undefined) {
      problems.push(`step ${at + 1} is neither a tab, a group, a page, a row, a sheet nor a tap`);
      return;
    }
    const carriers = carriersOf(testID, index);
    if (carriers.length === 0) {
      problems.push(`no element in ${SOURCE_DIR} carries testID ${testID}`);
      return;
    }
    const where = [...new Set(carriers.map((carrier) => carrier.path))].join(', ');
    const shown = carriers.some(
      (carrier) =>
        carrier.keys.has(key) || (carrier.path === PAGE_TABS_FILE && index.pageTabLabels.has(key))
    );

    if (typeof step['group'] === 'string') {
      if (last) problems.push(`ends on group ${testID}, not on a tap`);
      if (!shown) problems.push(`group ${testID} (${where}) shows no label ${label}`);
      return;
    }

    const shows = step['shows'];
    if (
      shows !== undefined &&
      (typeof shows !== 'string' || !index.texts.some((text) => text.includes(shows)))
    ) {
      problems.push(`tap ${testID} shows ${String(shows)}, which no file in ${SOURCE_DIR} holds`);
    }

    const opens = new Set(carriers.flatMap((carrier) => [...carrier.opens]));
    if (last && opens.size > 0 && !opens.has(route)) {
      problems.push(`tap ${testID} opens ${[...opens].join(', ')}, not ${route}`);
    }
    if (isRow) return;

    if (typeof step['sheet'] === 'string') {
      const files = [...carriers.map((carrier) => carrier.path), ...settersOf(testID, index)];
      const reached = last ? index.routeFiles.get(route) : undefined;
      if (reached) files.push(reached);
      if (shown || files.some((path) => index.fileKeys.get(path)?.has(key))) return;
      problems.push(
        `sheet ${testID} (${where}) is titled ${label} by neither the control, its file nor the screen reached`
      );
      return;
    }

    if (shown || label === undefined) return;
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
  const ids = walk.steps.flatMap((step) => {
    const id = stepTestId(step);
    if (id === undefined) return [];
    return 'start' in step && step.open !== undefined ? [id, step.open] : [id];
  });
  if (walk.crop !== undefined) ids.push(walk.crop);
  for (const id of ids) for (const carrier of carriersOf(id, index)) files.add(carrier.path);
  for (const step of walk.steps) {
    if ('family' in step) {
      for (const carrier of carriersOf(`${step.family}x`, index)) {
        files.add(carrier.path);
        for (const [path, keys] of index.fileKeys) {
          if (keys.has(step.label) && dirname(path) === dirname(carrier.path)) files.add(path);
        }
      }
    }
    if (!('sheet' in step)) continue;
    for (const path of settersOf(step.sheet, index)) files.add(path);
  }
  for (const step of walk.steps) {
    const keyed = 'page' in step ? step.page : 'choose' in step ? step.choose : undefined;
    if (keyed === undefined || !('label' in step)) continue;
    const label = step.label;
    for (const carrier of index.pages.get(keyed) ?? []) {
      if (carrier.keys.has(label)) files.add(carrier.path);
    }
  }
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

/** A Markdown heading line, which ends the part of a page a picture belongs to. */
const HEADING_LINE = /^#{1,6}\s/;

/**
 * The keys of a body's labels with no picture after them before the next heading, in the order
 * first met. A picture is shown where the text names the screen, so one higher on the page or
 * under another heading does not count.
 */
function labelsWithoutPicture(body: string): string[] {
  const missing = new Set<string>();
  const parts: string[][] = [[]];
  for (const line of body.split('\n')) {
    if (HEADING_LINE.test(line)) parts.push([]);
    parts[parts.length - 1]?.push(line);
  }
  const picture = new RegExp(`${WALK_TOKEN.source}|${GALLERY_TOKEN.source}`, 'g');
  for (const part of parts) {
    const text = part.join('\n');
    const pictures = [...text.matchAll(picture)].map((match) => match.index);
    for (const match of text.matchAll(LABEL_TOKEN)) {
      if (!pictures.some((at) => at > match.index)) missing.add(match[1] ?? '');
    }
  }
  return [...missing];
}

/**
 * The topics whose basic pages show every label they name, each one after the text that names it.
 * Every other topic is held to one picture on the page until its pictures are taken per label,
 * and a topic joins this list when they are.
 */
export const PER_LABEL_TOPICS: readonly string[] = ['routes-and-sections'];

function topicOf(path: string): string {
  const parts = path.split('/');
  const at = parts.indexOf('docs');
  return at >= 0 ? (parts[at + 1] ?? '') : '';
}

/**
 * Every basic page with an app label, a screen or control the reader is told to open, that no
 * walk or gallery picture follows before the next heading, once per page and listing its keys. A
 * page outside `perLabel` needs only one picture anywhere on it. A picture is written as a token
 * so it is drawn from the code, never typed in by hand.
 */
export function unpicturedProblems(
  pages: DocPage[],
  perLabel: readonly string[] = PER_LABEL_TOPICS
): string[] {
  const problems: string[] = [];
  const picture = new RegExp(`${WALK_TOKEN.source}|${GALLERY_TOKEN.source}`);
  for (const page of pages) {
    if (isAdvancedPage(page.path)) continue;
    const every = perLabel.includes(topicOf(page.path));
    const keys = every
      ? labelsWithoutPicture(page.body)
      : picture.test(page.body)
        ? []
        : [...new Set([...page.body.matchAll(LABEL_TOKEN)].map(([, key = '']) => key))];
    if (keys.length > 0) {
      const where = every ? 'after it before the next heading' : 'on the page';
      problems.push(
        `${page.path}: names ${keys.map((key) => `{{label ${key}}}`).join(', ')} with no {{walk}} or {{gallery}} picture ${where}`
      );
    }
  }
  return problems;
}

/** Everything wrong between the basic pages' labels and their pictures, read from `root`. */
export function checkDocPictures(root: string): string[] {
  return unpicturedProblems(readPages(root));
}
