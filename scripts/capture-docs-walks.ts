#!/usr/bin/env npx tsx
/**
 * Performs each docs walk (site/src/walks.json) on the attached phone and takes its picture, or
 * lists the pictures whose sources changed since they were taken.
 *
 * Usage:
 *   npx tsx scripts/capture-docs-walks.ts --stale
 *       exit 1 naming each walk whose picture is missing, or whose walk or sources changed
 *   scripts/capture-docs-walks.sh [--only ID] [--walks FILE] [--check]
 *       the device run, which calls this with --capture --starts on the signed-out app for the
 *       walks that start on a screen, then with --capture once the app is in demo mode
 *
 * At each step the run reads the screen, checks the element the step names is there and shows
 * the step's label, and for a tap under a group that the nearest group heading above the row is
 * that group. A step that fails stops the walk and names it. At the end it checks the reached
 * screen shows its header title, measures the element the walk crops to, cuts the screenshot to
 * it and records the commit, the build and the source files the picture came from in
 * site/src/captures.json. `--check` performs and judges the walks and writes nothing.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { readBundles, resolveLabel } from './lib/docsLabels';
import {
  CAPTURES_FILE,
  PICTURES_DIR,
  cropBox,
  cropPng,
  findNode,
  headingAbove,
  judgeStep,
  parseUiDump,
  scrollToFit,
  showsAnywhere,
  showsLabel,
  staleCaptures,
  stepTarget,
  tapTookEffect,
  type Bounds,
  type Captures,
  type ScreenNode,
  type StepContext,
} from './lib/docsCapture';
import { ROUTES, captureConnectElement } from './connect-screenshots';
import {
  buildSourceIndex,
  connectWalkSources,
  readConnectSource,
  readSources,
  readWalks,
  walkSources,
} from './lib/docsWalks';
import {
  isConnectWalk,
  type AppWalk,
  type Walk,
  type Walks,
  type WalkStep,
} from '../site/src/walks';

const ROOT = join(__dirname, '..');

/** The English locales the app may run in, each falling back to the reference bundle. */
const ENGLISH = ['en-GB', 'en-US', 'en-AU'] as const;

/** Swipes a scroll takes before a step gives up on its element. */
const SCROLLS = 12;
/** The share of the screen's height the header takes, above the page. */
const HEADER_SHARE = 0.12;
/** Pixels of a drag the touch slop takes before the page moves. */
const TOUCH_SLOP = 80;
/** How long a screen may take to settle after a tap, in milliseconds. */
const SETTLE_MS = 5000;
/** How long a launched app may take to draw the screen a walk starts on, in milliseconds. */
const START_MS = 60000;

const DUMP_PATH = '/sdcard/docs-walk.xml';

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function readCaptures(): Captures {
  const path = join(ROOT, CAPTURES_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Captures) : {};
}

/** A file's git blob hash as it stands in the working tree, undefined when it is gone. */
function hashOf(path: string): string | undefined {
  return existsSync(join(ROOT, path)) ? git(['hash-object', '--', path]) : undefined;
}

/** One picture taken: its bytes and what it was drawn from. */
interface Taken {
  png: Buffer;
  sha: string;
  build: string;
  theme: string;
  walk: Walk;
  sources: Record<string, string>;
  bounds: Bounds;
}

/**
 * Writes the picture and notes it in the captures. A light picture is the walk's record and drops
 * any dark one drawn from older sources. A dark picture joins the record of the light one taken
 * from the same sources, and a dark run with no such light picture is refused.
 */
function record(captures: Captures, id: string, taken: Taken): void {
  mkdirSync(join(ROOT, PICTURES_DIR), { recursive: true });
  if (taken.theme !== 'dark') {
    const picture = `${PICTURES_DIR}/${id}.png`;
    writeFileSync(join(ROOT, picture), taken.png);
    const { png: _png, ...rest } = taken;
    captures[id] = { ...rest, picture };
    return;
  }
  const light = captures[id];
  if (!light || JSON.stringify(light.sources) !== JSON.stringify(taken.sources)) {
    throw new Error(`walk ${id}: take its light picture from these sources before the dark one`);
  }
  const picture = `${PICTURES_DIR}/${id}--dark.png`;
  writeFileSync(join(ROOT, picture), taken.png);
  captures[id] = { ...light, dark: { picture, build: taken.build, bounds: taken.bounds } };
}

function stale(): number {
  const found = staleCaptures(readWalks(ROOT), readCaptures(), hashOf);
  for (const { id, reasons } of found) console.log(`${id}: ${reasons.join('; ')}`);
  if (found.length === 0) console.log('docs pictures: every picture is current');
  return found.length === 0 ? 0 : 1;
}

function adb(args: string[]): Buffer {
  return execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024 });
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The screen as UI Automator reads it, tried again while the app is still animating. */
function readScreen(): ScreenNode[] {
  const nodes = readDump();
  // A debug build's console errors open a full-screen log over the app, which hides the tab bar
  // until its Dismiss button closes it, so it is closed on every read.
  const dismiss = nodes.find((node) => node.text === 'Dismiss');
  if (!dismiss || !nodes.some((node) => node.text === 'Console Error')) return nodes;
  tap(dismiss.bounds);
  sleep(600);
  return readDump();
}

function readDump(): ScreenNode[] {
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      adb(['shell', 'uiautomator', 'dump', DUMP_PATH]);
      return parseUiDump(adb(['exec-out', 'cat', DUMP_PATH]).toString('utf8'));
    } catch (error) {
      last = error;
      sleep(1000);
    }
  }
  throw new Error(`the screen could not be read: ${String(last)}`);
}

function tap(bounds: Bounds): void {
  const x = Math.round((bounds.left + bounds.right) / 2);
  const y = Math.round((bounds.top + bounds.bottom) / 2);
  adb(['shell', 'input', 'tap', String(x), String(y)]);
}

/** A slow drag, so the list moves by the distance and does not fling. */
function drag(width: number, fromY: number, toY: number): void {
  const x = String(Math.round(width / 2));
  adb(['shell', 'input', 'swipe', x, String(fromY), x, String(toY), '900']);
  sleep(700);
}

function screenSize(nodes: ScreenNode[]): { width: number; height: number } {
  const root = nodes[0]?.bounds;
  if (!root) throw new Error('the screen read came back empty');
  return { width: root.right, height: root.bottom };
}

/**
 * A debug build raises warning toasts over the foot of the screen, which would be in the picture.
 * Each is closed by its own button, found by the toast's text.
 */
function dismissDevToasts(): void {
  const toast = /Open debugger to view warnings|\[RN-IAP\]/;
  for (let closed = 0; closed < 6; closed++) {
    const nodes = readScreen();
    const found = nodes.find((node) => toast.test(node.text) || toast.test(node.desc));
    if (!found) return;
    const { width } = screenSize(nodes);
    const y = Math.round((found.bounds.top + found.bounds.bottom) / 2);
    adb(['shell', 'input', 'tap', String(Math.round(width * 0.92)), String(y)]);
    sleep(600);
  }
}

/** Back to the tab bar, from whatever screen the last walk left open. */
function backToTabs(): void {
  for (let press = 0; press < 6; press++) {
    if (findNode(readScreen(), 'bottom-tab-bar')) return;
    adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK']);
    sleep(800);
  }
  throw new Error('the tab bar never came back');
}

/** Waits for a screen that satisfies `done`, returning it. */
function waitFor(
  done: (nodes: ScreenNode[]) => boolean,
  within: number = SETTLE_MS
): ScreenNode[] | undefined {
  const until = Date.now() + within;
  for (;;) {
    const nodes = readScreen();
    if (done(nodes)) return nodes;
    if (Date.now() > until) return undefined;
    sleep(400);
  }
}

/**
 * Opens a screen by its address and waits for the app to show something other than the tab bar it
 * was on, since a screen opened over it leaves the bar in the hierarchy.
 */
function openLink(link: string, where: string): void {
  const app = process.env.VELOQ_APP_ID;
  if (!app) throw new Error(`${where}: VELOQ_APP_ID names no app to open ${link} in`);
  const before = signature(readScreen());
  adb(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `veloq://${link}`, app]);
  if (!waitFor((nodes) => signature(nodes) !== before)) {
    throw new Error(`${where}: opening ${link} left the screen where it was`);
  }
  sleep(1500);
}

/**
 * Scrolls until the element a walk crops to is on screen, since a card below the fold mounts only
 * once the page is dragged, and returns the screen it is on.
 */
function scrollToCrop(crop: string, route: string): ScreenNode[] {
  let previous = '';
  for (let scroll = 0; scroll <= SCROLLS; scroll++) {
    const nodes = readScreen();
    if (findNode(nodes, crop)) return nodes;
    const shape = signature(nodes);
    if (shape === previous) break;
    previous = shape;
    const { width, height } = screenSize(nodes);
    drag(width, Math.round(height * 0.7), Math.round(height * 0.35));
  }
  throw new Error(`${crop} never came on screen on ${route}`);
}

/** The part of the screen a page scrolls in, from the header's foot to the tab bar's top. */
function pageView(nodes: ScreenNode[]): { top: number; bottom: number } {
  const { height } = screenSize(nodes);
  return {
    top: Math.round(height * HEADER_SHARE),
    bottom: findNode(nodes, 'bottom-tab-bar')?.bounds.top ?? height,
  };
}

/**
 * Drags the page until the element a walk crops to is whole above the tab bar, so a tall card
 * under the fold is not cut by it. It stops when a drag moves nothing, and keeps what it has.
 */
function scrollWhole(crop: string): ScreenNode[] {
  let nodes = readScreen();
  for (let moves = 0; moves < SCROLLS; moves++) {
    const target = findNode(nodes, crop);
    if (!target) return nodes;
    const view = pageView(nodes);
    const distance = scrollToFit(target.bounds, view);
    if (distance === 0) return nodes;
    const { width } = screenSize(nodes);
    // The first stretch of a drag is lost to the touch slop, so the drag goes that much further.
    const from = Math.round(view.bottom - 40);
    const room = Math.max(0, target.bounds.top - view.top);
    drag(width, from, from - Math.min(distance + TOUCH_SLOP, room));
    const after = readScreen();
    if (signature(after) === signature(nodes)) return after;
    nodes = after;
  }
  return nodes;
}

/** The bar a page pins at its head, which scrolls under the header and stays put. */
const PINNED_HEADER = 'fitness-pinned-header';

/** The top of the part of the page that scrolls: the foot of its pinned bar, else the header's. */
function scrollTop(nodes: ScreenNode[]): number {
  const pinned = findNode(nodes, PINNED_HEADER);
  return pinned ? pinned.bounds.bottom : pageView(nodes).top;
}

/**
 * Drags the page until the element's top is at the head of the part that scrolls, under any
 * pinned bar, so a card taller than the screen shows from its first row. It stops when a drag
 * moves nothing, and keeps what it has.
 */
function scrollToTopOf(id: string, where: string): void {
  for (let moves = 0; moves < SCROLLS; moves++) {
    const nodes = readScreen();
    const target = findNode(nodes, id);
    if (!target) throw new Error(`${where}: ${id} is not on screen`);
    const distance = target.bounds.top - scrollTop(nodes);
    if (distance < 4) return;
    const view = pageView(nodes);
    const { width } = screenSize(nodes);
    const from = Math.round(view.bottom - 40);
    const room = Math.max(0, from - scrollTop(nodes));
    drag(width, from, from - Math.min(distance + TOUCH_SLOP, room));
    if (signature(readScreen()) === signature(nodes)) return;
  }
}

/** Whether a walk starts on a screen that is not a tab, which is drawn before demo mode. */
function startsOnScreen(walk: AppWalk): boolean {
  return walk.steps.some((step) => 'start' in step);
}

interface Performed {
  screen: ScreenNode[];
}

/** What a screen holds, to tell when a drag has stopped moving it. */
function signature(nodes: ScreenNode[]): string {
  return nodes.map((node) => `${node.id}:${node.text}:${node.bounds.top}`).join('|');
}

/** Drags the list down until it stops moving, which is its top. */
function scrollToTop(): void {
  let previous = '';
  for (let scroll = 0; scroll < SCROLLS; scroll++) {
    const nodes = readScreen();
    const shape = signature(nodes);
    if (shape === previous) return;
    previous = shape;
    const { width, height } = screenSize(nodes);
    drag(width, Math.round(height * 0.35), Math.round(height * 0.7));
  }
}

/**
 * Scrolls down until the step's element is on screen and returns it, throwing what is wrong. The
 * lowest heading of each screen scrolled past is carried, since it is the one above everything a
 * drag brings up. A tap under a group not found below the group is looked for again from the top
 * of the list, so a row moved above it is found and named under the group it now sits in.
 */
function reach(
  step: Exclude<WalkStep, { link: string }>,
  where: string,
  context: StepContext,
  seed?: ScreenNode[]
): ScreenNode {
  const passes = 'tap' in step && context.group !== undefined ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    if (pass > 0) scrollToTop();
    let headingOffScreen: string | undefined;
    let previous = '';
    for (let scroll = 0; scroll <= SCROLLS; scroll++) {
      const nodes = scroll === 0 && pass === 0 && seed ? seed : readScreen();
      const judged = judgeStep(step, nodes, { ...context, headingOffScreen });
      if (judged.problem) throw new Error(`${where}: ${judged.problem}`);
      if (judged.node) return judged.node;
      const shape = signature(nodes);
      if ('tab' in step || 'start' in step || shape === previous) break;
      previous = shape;
      const { width, height } = screenSize(nodes);
      headingOffScreen = headingAbove(nodes, height, context.groups) ?? headingOffScreen;
      drag(width, Math.round(height * 0.7), Math.round(height * 0.35));
    }
  }
  throw new Error(`${where}: ${stepTarget(step, context) ?? ''} never came on screen`);
}

/** Scrolls down until an element is on screen, throwing when the list stops first. */
function scrollUntilShown(id: string, where: string): void {
  let previous = '';
  for (let scroll = 0; scroll <= SCROLLS; scroll++) {
    const nodes = readScreen();
    if (findNode(nodes, id)) return;
    const shape = signature(nodes);
    if (shape === previous) break;
    previous = shape;
    const { width, height } = screenSize(nodes);
    drag(width, Math.round(height * 0.7), Math.round(height * 0.35));
  }
  throw new Error(`${where}: ${id} never came on screen`);
}

/** Scrolls down until a node shows one of the labels, as a sheet's lower section does. */
function scrollUntilLabel(labels: string[]): void {
  let previous = '';
  for (let scroll = 0; scroll <= SCROLLS; scroll++) {
    const nodes = readScreen();
    if (showsAnywhere(nodes, labels)) return;
    const shape = signature(nodes);
    if (shape === previous) return;
    previous = shape;
    const { width, height } = screenSize(nodes);
    drag(width, Math.round(height * 0.7), Math.round(height * 0.35));
  }
}

/** Performs one walk, throwing a sentence naming the step that failed. */
function perform(
  id: string,
  walk: AppWalk,
  context: StepContext,
  headerLabels: string[]
): Performed {
  if (!startsOnScreen(walk)) backToTabs();
  let group: string | undefined;
  let afterTap: ScreenNode[] | undefined;
  for (const [at, step] of walk.steps.entries()) {
    const where = `walk ${id} step ${at + 1}`;
    if ('link' in step) {
      openLink(step.link, where);
      afterTap = undefined;
      continue;
    }
    // A launched app takes longer than a settle to draw its first screen, so a start waits for it.
    if ('start' in step) waitFor((nodes) => findNode(nodes, step.start) !== undefined, START_MS);
    const node = reach(step, where, { ...context, group }, afterTap);
    afterTap = undefined;

    if ('scroll' in step) {
      scrollToTopOf(step.scroll, where);
      continue;
    }

    if ('start' in step) {
      if (step.open === undefined) continue;
      // The control goes near the top so what it unfolds shares the screen with it.
      const { width, height } = screenSize(readScreen());
      let control = reach({ tap: step.open, label: step.label }, where, context);
      for (let moves = 0; moves < SCROLLS && control.bounds.top > height * 0.4; moves++) {
        const from = control.bounds.top;
        drag(width, from, Math.max(Math.round(height * 0.2), from - Math.round(height * 0.3)));
        control = reach({ tap: step.open, label: step.label }, where, context);
      }
      tap(control.bounds);
      sleep(1200);
      continue;
    }

    if ('tab' in step) {
      // The first press opens the tab, a second on the tab in front scrolls it to its top.
      tap(node.bounds);
      sleep(1200);
      tap(node.bounds);
      sleep(1200);
      continue;
    }
    if ('page' in step) {
      // The strip stays on screen, so the page is pressed and given time to slide in.
      tap(node.bounds);
      sleep(1500);
      group = undefined;
      continue;
    }
    if ('choose' in step) {
      tap(node.bounds);
      group = undefined;
      // The screen the entry opens may be titled with the same words, so the entry itself must go.
      const gone = (nodes: ScreenNode[]) =>
        !nodes.some(
          (at) => at.text === node.text && JSON.stringify(at.bounds) === JSON.stringify(node.bounds)
        );
      if (!waitFor(gone)) {
        throw new Error(`${where}: choosing ${step.choose} left its menu open`);
      }
      continue;
    }
    if ('field' in step) {
      tap(node.bounds);
      group = undefined;
      const placeholder = context.labels(step.label);
      if (!waitFor((nodes) => showsAnywhere(nodes, placeholder))) {
        throw new Error(
          `${where}: pressing the ${step.field} control opened no field showing ${step.label}`
        );
      }
      continue;
    }
    if ('sheet' in step || 'family' in step) {
      tap(node.bounds);
      group = undefined;
      const title = context.labels(step.label);
      if ('family' in step) {
        sleep(1500);
        scrollUntilLabel(title);
      }
      if (!waitFor((nodes) => showsAnywhere(nodes, title))) {
        const pressed = 'sheet' in step ? step.sheet : `${step.family}*`;
        throw new Error(`${where}: tapping ${pressed} opened nothing showing ${step.label}`);
      }
      continue;
    }
    if ('group' in step) {
      group = step.group;
      // The heading goes near the top, so the rows under it share the screen with it.
      // A long drag flings the list past the heading, so it moves in short ones, read between.
      const { width, height } = screenSize(readScreen());
      let heading = node;
      for (let moves = 0; moves < SCROLLS && heading.bounds.top > height * 0.4; moves++) {
        const from = heading.bounds.top;
        drag(width, from, Math.max(Math.round(height * 0.2), from - Math.round(height * 0.3)));
        const again = findNode(readScreen(), step.group);
        if (!again) throw new Error(`${where}: ${step.group} left the screen while scrolled to`);
        heading = again;
      }
      continue;
    }
    const before = readScreen();
    tap(node.bounds);
    group = undefined;
    const pressed = stepTarget(step, context) ?? '';
    const left = waitFor((nodes) => tapTookEffect(before, nodes, pressed));
    if (!left) throw new Error(`${where}: tapping ${pressed} left the screen where it was`);
    // A bar that opens over the screen folds away after five seconds, so the next step starts from
    // the screen this read, not from another one that takes two seconds more.
    afterTap = left;
  }
  if (walk.crop !== undefined) {
    const crop = walk.crop;
    // A screen reached by a row reads its data after it opens, so the cropped element may follow.
    if (!waitFor((nodes) => findNode(nodes, crop) !== undefined))
      scrollUntilShown(crop, `walk ${id}`);
  }

  dismissDevToasts();
  const screen =
    headerLabels.length === 0
      ? readScreen()
      : waitFor((nodes) => nodes.some((node) => showsLabel(node, headerLabels)));
  if (!screen) {
    throw new Error(
      `walk ${id}: ${walk.route} does not show its title (${headerLabels.join(' or ')})`
    );
  }
  return { screen };
}

function argument(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

function capture(args: string[]): number {
  const check = args.includes('--check');
  const only = argument(args, '--only');
  const build = argument(args, '--build') ?? '';
  const theme = argument(args, '--theme') ?? 'light';
  const walksFile = argument(args, '--walks');
  const walks: Walks = walksFile
    ? (JSON.parse(
        readFileSync(resolve(process.env['DOCS_WALKS_FROM'] ?? process.cwd(), walksFile), 'utf8')
      ) as Walks)
    : readWalks(ROOT);
  const bundles = readBundles(ROOT);
  const index = buildSourceIndex(readSources(ROOT));
  const labels = (key: string) => [
    ...new Set(
      ENGLISH.map((locale) => resolveLabel(key, locale, bundles)).filter(
        (label): label is string => label !== undefined
      )
    ),
  ];
  const context: StepContext = {
    labels,
    groups: index.groups,
    tabButton: (tab) => {
      const key = index.tabKeys.get(tab);
      // The glyph inside each tab bar item carries `bottom-tab-<key>-glyph`.
      return key === undefined ? undefined : `bottom-tab-${key}-glyph`;
    },
  };

  const sha = git(['rev-parse', '--short', 'HEAD']);
  if (!check && !build.startsWith(sha)) {
    console.error(`docs pictures: the installed build ${build || '(unstamped)'} is not ${sha}`);
    return 1;
  }
  const captures = readCaptures();
  let failed = 0;
  for (const [id, walk] of Object.entries(walks)) {
    if (only !== undefined && id !== only) continue;
    if (isConnectWalk(walk)) continue;
    if (startsOnScreen(walk) !== args.includes('--starts')) continue;
    const files = walkSources(walk, index);
    if (!check) {
      const dirty = git(['status', '--porcelain', '--', ...files]);
      if (dirty !== '') {
        console.error(`docs pictures: ${id} is drawn from uncommitted changes:\n${dirty}`);
        failed++;
        continue;
      }
    }
    const titleKey = walk.title ?? index.headers.get(walk.route)?.titleKey;
    try {
      const performed = perform(id, walk, context, titleKey ? labels(titleKey) : []);
      const reached =
        walk.crop !== undefined && !findNode(performed.screen, walk.crop)
          ? scrollToCrop(walk.crop, walk.route)
          : performed.screen;
      const screen = walk.crop !== undefined ? scrollWhole(walk.crop) : reached;
      const { width, height } = screenSize(screen);
      let bounds: Bounds = { left: 0, top: 0, right: width, bottom: height };
      if (walk.crop !== undefined) {
        const target = findNode(screen, walk.crop);
        if (!target) throw new Error(`walk ${id}: ${walk.crop} is not on ${walk.route}`);
        bounds = cropBox(target.bounds, width, height);
      }
      console.log(`${id}: passed, ${walk.crop ?? 'the screen'} at [${Object.values(bounds)}]`);
      if (check) continue;
      // The screen settles before the picture, so a transition is not caught half way.
      sleep(1500);
      const png = cropPng(adb(['exec-out', 'screencap', '-p']), bounds);
      const sources = Object.fromEntries(files.map((path) => [path, hashOf(path) ?? '']));
      record(captures, id, { png, sha, build, theme, walk, sources, bounds });
    } catch (error) {
      console.error(`docs pictures: ${error instanceof Error ? error.message : String(error)}`);
      failed++;
    }
  }
  if (!check) {
    const sorted = Object.fromEntries(
      Object.entries(captures).sort(([a], [b]) => a.localeCompare(b))
    );
    writeFileSync(join(ROOT, CAPTURES_FILE), `${JSON.stringify(sorted, null, 2)}\n`);
  }
  return failed === 0 ? 0 : 1;
}

/**
 * Draws each Connect walk headless, from the scripted demo phone, and records it as a device walk
 * is. A page without the element the walk crops to fails the run and names the page.
 */
async function captureConnect(args: string[]): Promise<number> {
  const only = argument(args, '--only');
  const check = args.includes('--check');
  const theme = argument(args, '--theme') ?? 'light';
  const sha = git(['rev-parse', '--short', 'HEAD']);
  const captures = readCaptures();
  const connect = readConnectSource(ROOT, Object.keys(ROUTES));
  let failed = 0;
  for (const [id, walk] of Object.entries(readWalks(ROOT))) {
    if (!isConnectWalk(walk) || (only !== undefined && id !== only)) continue;
    try {
      const { png, bounds } = await captureConnectElement(walk.connect, walk.crop, {
        scheme: theme === 'dark' ? 'dark' : 'light',
      });
      console.log(`${id}: passed, ${walk.crop} at [${Object.values(bounds)}]`);
      if (check) continue;
      const files = connectWalkSources(walk, connect);
      const sources = Object.fromEntries(files.map((path) => [path, hashOf(path) ?? '']));
      record(captures, id, { png, sha, build: 'headless', theme, walk, sources, bounds });
    } catch (error) {
      console.error(`docs pictures: ${error instanceof Error ? error.message : String(error)}`);
      failed++;
    }
  }
  if (!check) {
    const sorted = Object.fromEntries(
      Object.entries(captures).sort(([a], [b]) => a.localeCompare(b))
    );
    writeFileSync(join(ROOT, CAPTURES_FILE), `${JSON.stringify(sorted, null, 2)}\n`);
  }
  return failed === 0 ? 0 : 1;
}

/**
 * A capture run started on its own re-execs through the device lock, unless the shell wrapper
 * already holds it: a walk taps and backs through the app, which another session's install or
 * measurement on the same phone would land in the middle of.
 */
function holdingTheDevice(args: string[]): number {
  if (process.env['VELOQ_DEVICE_LOCK_HELD']) return capture(args);
  const run = spawnSync(
    join(ROOT, 'scripts/with-device-lock.sh'),
    ['npx', 'tsx', __filename, ...args],
    { stdio: 'inherit' }
  );
  if (run.error) console.error(`The device lock did not start: ${run.error.message}`);
  return run.status ?? 1;
}

const args = process.argv.slice(2);
if (args.includes('--stale')) process.exit(stale());
if (args.includes('--connect')) {
  captureConnect(args).then(
    (status) => process.exit(status),
    (error) => {
      console.error(String(error instanceof Error ? error.message : error));
      process.exit(1);
    }
  );
} else if (args.includes('--capture')) {
  process.exit(holdingTheDevice(args));
} else {
  console.error(
    'usage: capture-docs-walks.ts --stale | --connect [--check] [--only ID] | --capture [--starts] [--build STAMP] [--theme T] [--only ID] [--walks FILE] [--check]'
  );
  process.exit(2);
}
