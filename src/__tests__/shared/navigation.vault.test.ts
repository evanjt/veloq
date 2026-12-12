import { router, type Href } from 'expo-router';
import * as haptics from '@/shared/ui/haptics';
import * as navigation from '@/shared/app/navigation';
import { goBack, navigateTab, navigateTo, replaceTo } from '@/shared/app/navigation';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/shared/ui/haptics', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

const mockedRouter = router as jest.Mocked<typeof router>;

const mockedHaptics = haptics as jest.Mocked<typeof haptics>;

let canGoBack: jest.SpyInstance;

function expectNoHaptic(): void {
  expect(mockedHaptics.light).not.toHaveBeenCalled();
  expect(mockedHaptics.medium).not.toHaveBeenCalled();
  expect(mockedHaptics.selection).not.toHaveBeenCalled();
  expect(mockedHaptics.success).not.toHaveBeenCalled();
}

const script = join(__dirname, '../../../scripts/lint-sheet-card-navigation.mjs');

const REGISTRY = 'src/features/routes/screens/DetailCardStack.tsx';

const BARREL = 'src/features/routes/components/index.ts';

function check(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'sheet-card-navigation-'));
  for (const [rel, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), source);
  }
  try {
    execFileSync('node', [script, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    return { failed: false, output: '' };
  } catch (error) {
    const failure = error as { stderr?: Buffer };
    return { failed: true, output: failure.stderr?.toString() ?? '' };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const registry = [
  "import { PlumCard } from './PlumCard';",
  'export const DETAIL_CARDS = { route: PlumCard };',
  '',
].join('\n');

const plumCard = [
  "import { DamsonRow } from '../components';",
  'export function PlumCard() {',
  '  return DamsonRow();',
  '}',
  '',
].join('\n');

const barrel = [
  "export { DamsonRow } from './DamsonRow';",
  "export * from './orchard';",
  "export { GreengageList } from './GreengageList';",
  '',
].join('\n');

function damsonRow(call: string) {
  return [
    "import { navigateTo } from '@/shared/app/navigation';",
    "import { useOpenDetail } from '@/shared/app/MapSheetCards';",
    'export function DamsonRow() {',
    '  const openDetail = useOpenDetail();',
    `  return () => ${call};`,
    '}',
    '',
  ].join('\n');
}

const helper = [
  "import { navigateTo } from './navigation';",
  'export function useOpenDetail() {',
  '  return (subject: { kind: string; id: string }) => navigateTo(detailHref(subject));',
  '}',
  'function detailHref(subject: { kind: string; id: string }) {',
  '  return { pathname: `/${subject.kind}/[id]`, params: { id: subject.id } };',
  '}',
  '',
].join('\n');

const navigationSheetCardNavigationGuard = 'export function navigateTo(path: unknown) {}\n';

function tree(call: string, extra: Record<string, string> = {}) {
  return {
    [REGISTRY]: registry,
    'src/features/routes/screens/PlumCard.tsx': plumCard,
    [BARREL]: barrel,
    'src/features/routes/components/DamsonRow.tsx': damsonRow(call),
    'src/features/routes/components/orchard.ts': 'export const ORCHARD = 1;\n',
    'src/features/routes/components/GreengageList.tsx': [
      "import { navigateTo } from '@/shared/app/navigation';",
      "export function GreengageList() { return () => navigateTo('/route/r_greengage'); }",
      '',
    ].join('\n'),
    'src/shared/app/MapSheetCards.tsx': helper,
    'src/shared/app/navigation.ts': navigationSheetCardNavigationGuard,
    ...extra,
  };
}

afterAll(settleVariants);

describe('typed routes', () => {
  it('refuses a route no file under src/app declares', () => {
    // @ts-expect-error the generated route list has no such route
    const missing: Href = '/no-such-route';
    expect(missing).toBe('/no-such-route');
  });

  it('refuses a route no file declares at each navigation wrapper', () => {
    const calls = [
      // @ts-expect-error the wrapper takes a generated route
      () => navigateTo('/no-such-route'),
      // @ts-expect-error the wrapper takes a generated route
      () => navigateTo({ pathname: '/no-such-route' }),
      // @ts-expect-error the wrapper takes a generated route
      () => replaceTo('/no-such-route'),
      // @ts-expect-error the wrapper takes a generated route
      () => navigation.returnTo('/no-such-route'),
      // @ts-expect-error the wrapper takes a generated route
      () => navigateTab('/no-such-route'),
    ];
    expect(calls).toHaveLength(5);
  });

  it('refuses a builder whose literal is no route', () => {
    // @ts-expect-error a builder declared to return Href checks the literal it builds
    const build = (id: string): Href => `/no-such/${id}`;
    expect(build('x')).toBe('/no-such/x');
  });
});

describe('navigation', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a press that only navigates, opening a screen or going back, fires no haptic, and
   * neither does navigation with no tap behind it (a notification, the end of a recording, a
   * redirect).
   *
   * Expected behaviour: navigateTo and goBack navigate and fire nothing, on a first call and a second.
   * They are the only names for a push and a back, so a press handler and a redirect share one.
   * A back with nothing behind the screen, as on a screen a cold link opened as the stack root,
   * replaces to the Feed rather than dispatching a pop nothing handles.
   */

  beforeEach(() => {
    canGoBack = jest.spyOn(router, 'canGoBack').mockReturnValue(true);
  });

  afterEach(() => {
    canGoBack.mockRestore();
    jest.resetAllMocks();
  });

  describe('navigateTo', () => {
    it('pushes the path and fires no haptic', () => {
      navigateTo('/activity/a1');

      expect(mockedRouter.push).toHaveBeenCalledWith('/activity/a1');
      expectNoHaptic();
    });

    it('pushes a pathname with params unchanged', () => {
      navigateTo({ pathname: '/section/[id]', params: { id: 's1' } });

      expect(mockedRouter.push).toHaveBeenCalledWith({
        pathname: '/section/[id]',
        params: { id: 's1' },
      });
      expectNoHaptic();
    });

    it('fires nothing on a second tap either', () => {
      navigateTo('/fitness');
      navigateTo('/insights');

      expect(mockedRouter.push).toHaveBeenCalledTimes(2);
      expectNoHaptic();
    });
  });

  describe('goBack, from a press', () => {
    it('goes back and fires no haptic', () => {
      goBack();

      expect(mockedRouter.back).toHaveBeenCalledTimes(1);
      expectNoHaptic();
    });

    it('replaces to the Feed and fires no haptic when nothing is behind the screen', () => {
      canGoBack.mockReturnValue(false);

      goBack();

      expect(mockedRouter.back).not.toHaveBeenCalled();
      expect(mockedRouter.replace).toHaveBeenCalledWith('/');
      expectNoHaptic();
    });

    it('fires nothing on a second back either', () => {
      goBack();
      goBack();

      expect(mockedRouter.back).toHaveBeenCalledTimes(2);
      expectNoHaptic();
    });
  });

  describe('goBack', () => {
    it('pops once and never replaces when there is history', () => {
      goBack();

      expect(mockedRouter.back).toHaveBeenCalledTimes(1);
      expect(mockedRouter.replace).not.toHaveBeenCalled();
      expect(mockedHaptics.light).not.toHaveBeenCalled();
    });

    it('replaces to the Feed and never pops when the screen is the stack root', () => {
      canGoBack.mockReturnValue(false);

      goBack();

      expect(mockedRouter.back).not.toHaveBeenCalled();
      expect(mockedRouter.replace).toHaveBeenCalledTimes(1);
      expect(mockedRouter.replace).toHaveBeenCalledWith('/');
    });

    it('reads the history again on a second call', () => {
      canGoBack.mockReturnValueOnce(true).mockReturnValueOnce(false);

      goBack();
      goBack();

      expect(mockedRouter.back).toHaveBeenCalledTimes(1);
      expect(mockedRouter.replace).toHaveBeenCalledTimes(1);
    });
  });

  describe('programmatic navigation', () => {
    it('stays silent for navigateTo, replaceTo and navigateTab', () => {
      navigateTo('/recording/review');
      replaceTo('/');
      navigateTab('/map');

      expect(mockedRouter.push).toHaveBeenCalledWith('/recording/review');
      expect(mockedRouter.replace).toHaveBeenCalledWith('/');
      expect(mockedRouter.navigate).toHaveBeenCalledWith('/map');
      expectNoHaptic();
    });
  });

  describe('module surface', () => {
    it('exports one name per move and no second name for a push or a back', () => {
      expect(Object.keys(navigation).sort()).toEqual(
        ['goBack', 'navigateTab', 'navigateTo', 'replaceTo', 'returnTo'].sort()
      );
    });
  });
});

describe('sheetCardNavigationGuard', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
  });

  /**
   * Scenario: a row inside a map sheet card pushes the detail screen of its subject rather than a
   * card into the same sheet, which opens a second screen and a second sheet stacked over the
   * first.
   *
   * Expected behaviour: the guard refuses a detail push in any file the card registry reaches, by
   * name through a barrel as much as by path, names the file and line, and passes the helper's own
   * call, a file the registry does not reach, a push that is not a detail route and a type-only
   * import.
   */

  /** A row the card reaches through the barrel, opening an activity the way `call` writes it. */

  it('passes a row that opens its subject through the helper', () => {
    expect(check(tree("openDetail({ kind: 'activity', id: 'a_plum' })"))).toEqual({
      failed: false,
      output: '',
    });
  });

  it('refuses a row under a card that pushes an activity screen, naming the file and line', () => {
    const result = check(tree("navigateTo('/activity/a_plum')"));

    expect(result.failed).toBe(true);
    expect(result.output).toContain(
      'src/features/routes/components/DamsonRow.tsx:5: navigateTo to /activity/a_plum'
    );
  });

  it.each([
    ['a template', 'navigateTo(`/section/${"s_quince"}`)'],
    [
      'an object pathname',
      "navigateTo({ pathname: '/section/history/[id]', params: { id: 's' } })",
    ],
    ['the laps of a section', "navigateTo({ pathname: '/section/laps/[id]' })"],
    ['a router push', "router.push('/route/r_damson')"],
  ])('refuses a detail push written as %s', (_form, call) => {
    const result = check(tree(call));

    expect(result.failed).toBe(true);
    expect(result.output).toContain('src/features/routes/components/DamsonRow.tsx:5');
  });

  it('passes a push that is not a detail route', () => {
    expect(check(tree("navigateTo('/detection-settings')")).failed).toBe(false);
  });

  it('passes a barrel member the cards never import by name', () => {
    const result = check(tree("openDetail({ kind: 'activity', id: 'a_plum' })"));

    expect(result.output).not.toContain('GreengageList');
    expect(result.failed).toBe(false);
  });

  it('follows a name through an export star to the module that defines it', () => {
    const result = check(
      tree("openDetail({ kind: 'activity', id: 'a_plum' })", {
        'src/features/routes/screens/PlumCard.tsx': [
          "import { MirabelleRow } from '../components';",
          'export function PlumCard() { return MirabelleRow(); }',
          '',
        ].join('\n'),
        'src/features/routes/components/orchard.ts': [
          "import { navigateTo } from '@/shared/app/navigation';",
          "export function MirabelleRow() { return () => navigateTo('/route/r_mirabelle'); }",
          '',
        ].join('\n'),
      })
    );

    expect(result.failed).toBe(true);
    expect(result.output).toContain('src/features/routes/components/orchard.ts:2');
  });

  it('reaches nothing through a type-only import', () => {
    const result = check(
      tree("openDetail({ kind: 'activity', id: 'a_plum' })", {
        'src/features/routes/screens/PlumCard.tsx': [
          "import type { GreengageList } from '../components';",
          "import { type DamsonRow } from '../components/DamsonRow';",
          'export function PlumCard(_list: typeof GreengageList, _row: typeof DamsonRow) {}',
          '',
        ].join('\n'),
        'src/features/routes/components/DamsonRow.tsx': damsonRow("navigateTo('/activity/a')"),
      })
    );

    expect(result.failed).toBe(false);
  });

  it('refuses a tree with no card registry rather than passing it', () => {
    const files: Record<string, string> = tree("openDetail({ kind: 'activity', id: 'a' })");
    delete files[REGISTRY];

    const result = check(files);

    expect(result.failed).toBe(true);
    expect(result.output).toContain('not found');
  });
});

const castScript = join(__dirname, '../../../scripts/lint-navigation-casts.mjs');

const CAST_BOUNDARY = 'src/shared/app/entryRoutes.ts';
const CAST_SCREEN = 'src/features/orchard/screens/PlumScreen.tsx';

function checkCasts(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'navigation-casts-'));
  for (const [rel, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), source);
  }
  try {
    execFileSync('node', [castScript, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    return { failed: false, output: '' };
  } catch (error) {
    const failure = error as { stderr?: Buffer };
    return { failed: true, output: failure.stderr?.toString() ?? '' };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** A screen whose fifth line makes `call`, with the route arriving as `target`. */
function castScreen(call: string) {
  return [
    "import { router, type Href } from 'expo-router';",
    "import { navigateTo, replaceTo } from '@/shared/app/navigation';",
    "import { routeFromData } from '@/shared/app/entryRoutes';",
    'export function PlumScreen(target: string) {',
    `  ${call};`,
    '}',
    '',
  ].join('\n');
}

describe('the navigation cast guard', () => {
  /**
   * Scenario: a route cast to `Href` or `never` at a navigation call switches the typed-route check
   * off for that call, so the route compiles after the file it names is renamed or deleted.
   *
   * Expected behaviour: the guard refuses an assertion or a ts-expect-error or ts-ignore directive
   * on the first argument of a navigation call under src, naming the file and line, and refuses an
   * `as Href` anywhere outside the file that owns routeFromData. A route that arrives as data
   * crosses routeFromData, and a cast that is not on a navigation argument is not its concern.
   */

  it('passes a route that arrives through the boundary function', () => {
    expect(checkCasts({ [CAST_SCREEN]: castScreen('navigateTo(routeFromData(target))') })).toEqual({
      failed: false,
      output: '',
    });
  });

  it('passes a navigation call with no cast on its argument', () => {
    expect(checkCasts({ [CAST_SCREEN]: castScreen("router.push('/fitness')") }).failed).toBe(false);
  });

  it('refuses a cast route passed to router.push, naming the file and line', () => {
    const result = checkCasts({ [CAST_SCREEN]: castScreen('router.push(target as never)') });

    expect(result.failed).toBe(true);
    expect(result.output).toContain(`${CAST_SCREEN}:5`);
  });

  it.each([
    ['navigateTo(target as Href)', 'navigateTo'],
    ['replaceTo(target as never)', 'replaceTo'],
    ['router.replace(target as never)', 'router.replace'],
    ['router.navigate(target as never)', 'router.navigate'],
    ['router.dismissTo(target as never)', 'router.dismissTo'],
  ])('refuses a cast on the argument of %s', (call) => {
    const result = checkCasts({ [CAST_SCREEN]: castScreen(call) });

    expect(result.failed).toBe(true);
    expect(result.output).toContain(`${CAST_SCREEN}:5`);
  });

  it('refuses an angle-bracket assertion on a navigation argument', () => {
    const source = [
      "import { navigateTo } from '@/shared/app/navigation';",
      "import type { Href } from 'expo-router';",
      'export function plumRoute(target: string) {',
      '  navigateTo(<Href>target);',
      '}',
      '',
    ].join('\n');
    const result = checkCasts({ 'src/features/orchard/plumRoute.ts': source });

    expect(result.failed).toBe(true);
    expect(result.output).toContain('src/features/orchard/plumRoute.ts:4');
  });

  it('refuses a cast on the pathname of an object argument', () => {
    const result = checkCasts({
      [CAST_SCREEN]: castScreen('router.push({ pathname: target as string, params: {} })'),
    });

    expect(result.failed).toBe(true);
    expect(result.output).toContain(`${CAST_SCREEN}:5`);
  });

  it.each([
    ['a ts-expect-error directive', '// @ts-expect-error the route is built at runtime'],
    ['a ts-ignore directive', '// @ts-ignore the route is built at runtime'],
  ])('refuses %s on the line above a navigation argument', (_form, directive) => {
    const result = checkCasts({
      [CAST_SCREEN]: castScreen(`${directive}\n  navigateTo(target)`),
    });

    expect(result.failed).toBe(true);
    expect(result.output).toContain(`${CAST_SCREEN}:6`);
  });

  it('refuses an `as Href` outside the file that owns routeFromData, naming the line', () => {
    const source = [
      "import type { Href } from 'expo-router';",
      'export function PlumScreen(target: string) {',
      '  const route = target as Href;',
      '  return route;',
      '}',
      '',
    ].join('\n');
    const result = checkCasts({ [CAST_SCREEN]: source });

    expect(result.failed).toBe(true);
    expect(result.output).toContain(`${CAST_SCREEN}:3`);
  });

  it('passes `as Href` in the file that owns routeFromData', () => {
    const source = [
      "import type { Href } from 'expo-router';",
      'export function routeFromData(route: string): Href {',
      '  return route as Href;',
      '}',
      '',
    ].join('\n');

    expect(checkCasts({ [CAST_BOUNDARY]: source }).failed).toBe(false);
  });

  it('passes a cast that is not on a navigation argument', () => {
    const source = castScreen("router.push(routeFromData(target)); const label = t('x' as never);");

    expect(checkCasts({ [CAST_SCREEN]: source }).failed).toBe(false);
  });

  it.each([
    'src/features/orchard/__tests__/PlumScreen.tsx',
    'src/features/orchard/PlumScreen.test.tsx',
  ])('passes a cast in a test file, %s', (path) => {
    expect(checkCasts({ [path]: castScreen('router.push(target as never)') }).failed).toBe(false);
  });
});
