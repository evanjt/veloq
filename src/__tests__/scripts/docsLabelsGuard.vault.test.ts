/**
 * Scenario: a docs page names an app label by its locale key, `{{label KEY}}`, and the label is the
 * app's own string for that key in the page's language, through the locale's fallback chain. A
 * page names where a picture was taken by a walk, `{{walk ID}}`: the tab, the group and the taps
 * by testID that reach a screen, each step with the key of the label it shows.
 *
 * Expected behaviour: the check passes when every key a page uses resolves, and fails naming the
 * page and the key when one does not resolve in the page's language or the locales it falls back
 * to. A walk fails naming the page when a testID it taps is gone from the source, the screen it
 * reaches is deleted, or the header its caption is titled from has lost its title.
 *
 * Scenario: the capture run performs a walk on the phone. At each step it reads the screen from a
 * UI Automator dump, checks the element is there and shows the step's label, and for a tap under
 * a group checks the nearest group heading above the row is that group. It cuts the picture to
 * the measured bounds of the element the walk names, and a sweep lists every picture whose source
 * files changed since it was taken.
 *
 * Expected behaviour: a row moved to another group fails its walk with every testID still on
 * screen; the crop is the element's bounds inside the screen; the sweep names each stale picture
 * and why, and passes a picture whose sources are unchanged.
 */
import {
  cropBox,
  cropPng,
  judgeStep,
  parseUiDump,
  staleCaptures,
  type Capture,
  type StepContext,
} from '../../../scripts/lib/docsCapture';
import {
  CATALOGUE_PATH,
  checkDocGallery,
  galleryProblems,
  type GalleryCatalogue,
} from '../../../scripts/lib/docsGallery';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { PAGES_DIR } from '../../../scripts/lib/docsFacts';
import { planGalleryPictures } from '../../../scripts/lib/docsGalleryPictures';
import type { GalleryManifest, GalleryRecord } from '../../../scripts/lib/gallerySheet';
import { GALLERY_PICTURES_DIR, galleryPictureName, renderGallery } from '../../../site/src/gallery';
import {
  diagramsPlugin,
  renderDiagram,
  type DiagramTexts,
  type Diagrams,
} from '../../../site/src/diagrams';
import type { Facts } from '../../../site/src/facts';
import { checkDocDiagrams, diagramProblems } from '../../../scripts/lib/docsDiagrams';
import { renderWalk, type PictureRecords } from '../../../site/src/pictures';
import { labelProblems, resolveLabel } from '../../../scripts/lib/docsLabels';
import {
  buildSourceIndex,
  checkDocPictures,
  connectWalkSources,
  unpicturedProblems,
  walkProblems,
  walkSources,
  type SourceFile,
} from '../../../scripts/lib/docsWalks';
import {
  walkCaption,
  type AppWalk,
  type ConnectWalk,
  type Walk,
  type Walks,
} from '../../../site/src/walks';

const ENGLISH = 'site/src/content/docs/index.md';
const GERMAN = 'site/src/content/docs/de/index.md';

const bundles = {
  'en-GB': { common: { done: 'Done', cancel: 'Cancel' }, onlyEnglish: 'Only English' },
  'de-DE': { common: { done: 'Fertig' }, onlyGerman: 'Nur Deutsch' },
};

describe('the docs label guard', () => {
  it('passes when a key the page uses is in the reference bundle', () => {
    const pages = [{ path: ENGLISH, body: 'Press {{label common.done}} when finished.' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });

  it('passes a German page on a key only the English bundle holds, through the fallback chain', () => {
    const pages = [{ path: GERMAN, body: 'Press {{label common.cancel}}.' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });

  it('fails naming the page and the key when the key is removed from the bundle', () => {
    const pages = [{ path: ENGLISH, body: 'Press {{label common.retry}}.' }];

    const problems = labelProblems(pages, bundles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(ENGLISH);
    expect(problems[0]).toContain('common.retry');
  });

  it('fails a key only the German bundle holds on an English page, since the chain ends at English', () => {
    const body = 'Press {{label onlyGerman}}.';

    expect(labelProblems([{ path: ENGLISH, body }], bundles)).toHaveLength(1);
    expect(labelProblems([{ path: GERMAN, body }], bundles)).toEqual([]);
  });

  it('checks a key written inside inline code as well as in prose', () => {
    const pages = [{ path: ENGLISH, body: 'Tap `{{label common.retry}}` to continue.' }];

    expect(labelProblems(pages, bundles)).toHaveLength(1);
  });

  it('fails a key that names a group of labels rather than one label', () => {
    const pages = [{ path: ENGLISH, body: 'Press {{label common}}.' }];

    const problems = labelProblems(pages, bundles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('common');
  });

  it('reports a missing key once on a page that uses it more than once', () => {
    const pages = [
      { path: ENGLISH, body: '{{label common.retry}} then {{label common.retry}} again.' },
    ];

    expect(labelProblems(pages, bundles)).toHaveLength(1);
  });

  it('takes a language with no bundle of its own from English', () => {
    const pages = [{ path: 'site/src/content/docs/fr/index.md', body: '{{label common.done}}' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });

  it('passes a page that uses no label', () => {
    const pages = [{ path: ENGLISH, body: 'Plain text, and a {{fact hosts.relay}} fact.' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });
});

const HEADERS = `
export const SCREEN_HEADERS: Record<string, ScreenHeader | null> = {
  '(tabs)': null,
  'sheets/leash': null,
  'kennel-settings': { titleKey: 'kennel.title', largeTitle: true },
};
export const TAB_HEADERS: Record<string, ScreenHeader | null> = {
  yard: { titleKey: 'yard.title' },
};
export const TAB_TITLE_KEYS: Record<string, ParseKeys> = {
  yard: 'navigation.yard',
};
`;

const YARD_SCREEN = `
export function YardScreen() {
  const { t } = useTranslation();
  return (
    <View testID="yard-screen">
      <SectionTitle level="group" testID="yard-group-care">
        {t('yard.groupCare', 'Care')}
      </SectionTitle>
      <SpokeRow route="kennel-settings" icon="home" testID="yard-nav-kennel" />
    </View>
  );
}
`;

const KENNEL_SCREEN = `
export function KennelScreen({ kennelId }: { kennelId: string }) {
  const { t } = useTranslation();
  return (
    <Row
      testID={\`kennel-\${kennelId}-feed\`}
      title={t('kennel.feed')}
      onPress={() => navigateTo('/sheets/leash')}
    />
  );
}
`;

function sources(change: (files: Record<string, string>) => void = () => {}): SourceFile[] {
  const files: Record<string, string> = {
    'src/shared/app/screenHeaders.ts': HEADERS,
    'src/app/(tabs)/_layout.tsx': 'export default function Tabs() { return null; }',
    'src/app/(tabs)/yard/index.tsx': 'export { YardScreen as default } from "@/yard";',
    'src/app/kennel-settings.tsx': 'export { KennelScreen as default } from "@/kennel";',
    'src/app/sheets/leash.tsx': 'export default function Leash() { return null; }',
    'src/features/yard/YardScreen.tsx': YARD_SCREEN,
    'src/features/kennel/KennelScreen.tsx': KENNEL_SCREEN,
  };
  change(files);
  return Object.entries(files).map(([path, text]) => ({ path, text }));
}

const walkBundles = {
  'en-GB': {
    navigation: { yard: 'Yard' },
    yard: { title: 'The yard', groupCare: 'Care' },
    kennel: { title: 'Kennel', feed: 'Feeding' },
  },
  'de-DE': { navigation: { yard: 'Hof' }, kennel: { title: 'Hütte' } },
};

const yardKennel: AppWalk = {
  steps: [
    { tab: 'yard', label: 'navigation.yard' },
    { group: 'yard-group-care', label: 'yard.groupCare' },
    { tap: 'yard-nav-kennel', label: 'kennel.title' },
  ],
  route: 'kennel-settings',
};
const walks: Walks = { 'yard-kennel': yardKennel };

const KENNEL_PAGE = 'site/src/content/docs/kennel.md';
const pages = [{ path: KENNEL_PAGE, body: 'Open {{walk yard-kennel}} to set the kennel up.' }];

function problemsWith(change?: (files: Record<string, string>) => void, from: Walks = walks) {
  return walkProblems(from, pages, buildSourceIndex(sources(change)), walkBundles);
}

describe('the docs walk guard', () => {
  it('passes a walk whose tab, group, tap and screen are all in the source', () => {
    expect(problemsWith()).toEqual([]);
  });

  it('fails naming the page when a testID the walk taps is removed from the source', () => {
    const problems = problemsWith((files) => {
      files['src/features/yard/YardScreen.tsx'] = YARD_SCREEN.replace(
        'testID="yard-nav-kennel"',
        ''
      );
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(KENNEL_PAGE);
    expect(problems[0]).toContain('yard-nav-kennel');
  });

  it('does not take a testID that appears only as text outside a testID prop', () => {
    const problems = problemsWith((files) => {
      files['src/features/yard/YardScreen.tsx'] = YARD_SCREEN.replace(
        'testID="yard-nav-kennel"',
        'accessibilityHint="yard-nav-kennel"'
      );
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('yard-nav-kennel');
  });

  it('fails naming the page when the screen the walk reaches is deleted', () => {
    const problems = problemsWith((files) => {
      delete files['src/app/kennel-settings.tsx'];
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(KENNEL_PAGE);
    expect(problems[0]).toContain('kennel-settings');
  });

  it('fails naming the page when the header the tap is titled from loses its title', () => {
    const problems = problemsWith((files) => {
      files['src/shared/app/screenHeaders.ts'] = HEADERS.replace(
        "{ titleKey: 'kennel.title', largeTitle: true }",
        '{ largeTitle: true }'
      );
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(KENNEL_PAGE);
    expect(problems[0]).toContain('no header title');
  });

  it('fails when the group heading shows another label than the walk names', () => {
    const problems = problemsWith((files) => {
      files['src/features/yard/YardScreen.tsx'] = YARD_SCREEN.replace(
        "t('yard.groupCare', 'Care')",
        "t('yard.groupPlay', 'Play')"
      );
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('yard-group-care');
    expect(problems[0]).toContain('yard.groupCare');
  });

  it('fails when the tapped row opens another screen than the one the walk reaches', () => {
    const problems = problemsWith((files) => {
      files['src/features/yard/YardScreen.tsx'] = YARD_SCREEN.replace(
        'route="kennel-settings"',
        'route="sheets/leash"'
      );
    });

    expect(problems.some((problem) => problem.includes('opens sheets/leash'))).toBe(true);
  });

  it('fails when the walk starts on a tab titled from another key', () => {
    const problems = problemsWith(undefined, {
      'yard-kennel': {
        ...yardKennel,
        steps: [{ tab: 'yard', label: 'yard.title' }, ...yardKennel.steps.slice(1)],
      },
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('navigation.yard');
  });

  it('fails a step label that is in no English bundle', () => {
    const problems = walkProblems(walks, pages, buildSourceIndex(sources()), {
      'en-GB': { ...walkBundles['en-GB'], kennel: { feed: 'Feeding' } },
    });

    expect(problems.some((problem) => problem.includes('kennel.title'))).toBe(true);
  });

  it('takes a tap on a testID built from a template, labelled from inside the element', () => {
    const deeper: Walks = {
      ...walks,
      'kennel-feeding': {
        steps: [...yardKennel.steps, { tap: 'kennel-north-feed', label: 'kennel.feed' }],
        route: 'sheets/leash',
      },
    };

    expect(problemsWith(undefined, deeper)).toEqual([]);
  });

  it('names every page that uses a broken walk, once each', () => {
    const both = [
      ...pages,
      {
        path: 'site/src/content/docs/de/kennel.md',
        body: '{{walk yard-kennel}} {{walk yard-kennel}}',
      },
    ];

    const problems = walkProblems(
      walks,
      both,
      buildSourceIndex(sources((files) => delete files['src/app/kennel-settings.tsx'])),
      walkBundles
    );

    expect(problems).toHaveLength(2);
    expect(problems[1]).toContain('site/src/content/docs/de/kennel.md');
  });

  it('names the walks file for a broken walk no page uses yet', () => {
    const problems = walkProblems(
      walks,
      [],
      buildSourceIndex(sources((files) => delete files['src/app/kennel-settings.tsx'])),
      walkBundles
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('site/src/walks.json');
  });

  it('fails a page naming a walk the walks file does not hold', () => {
    const problems = walkProblems(
      walks,
      [{ path: KENNEL_PAGE, body: '{{walk yard-shed}}' }],
      buildSourceIndex(sources()),
      walkBundles
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(KENNEL_PAGE);
    expect(problems[0]).toContain('yard-shed');
  });

  it('captions a walk in the page language, a missing label falling back to English', () => {
    const german = (key: string) => resolveLabel(key, 'de-DE', walkBundles);

    expect(walkCaption('yard-kennel', walks, german)).toBe('Hof › Care › Hütte');
  });

  it('fails a walk cropped to an element no source carries', () => {
    const cropped: Walks = { 'yard-kennel': { ...yardKennel, crop: 'kennel-pond' } };

    const problems = problemsWith(undefined, cropped);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(KENNEL_PAGE);
    expect(problems[0]).toContain('kennel-pond');
    expect(
      problemsWith(undefined, {
        'yard-kennel': { ...cropped['yard-kennel']!, crop: 'yard-screen' },
      })
    ).toEqual([]);
  });

  it('lists the files a walk is drawn from: the rows it taps, the screen it reaches, the headers', () => {
    const index = buildSourceIndex(sources());

    expect(walkSources(yardKennel, index)).toEqual([
      'src/app/kennel-settings.tsx',
      'src/features/yard/YardScreen.tsx',
      'src/i18n/locales/en-GB.json',
      'src/shared/app/screenHeaders.ts',
      'src/shared/ui/BottomTabBar.tsx',
    ]);
    expect(index.groups).toEqual(new Set(['yard-group-care']));
  });

  it('names each tab by its tab bar item, the feed by the root route', () => {
    const index = buildSourceIndex(
      sources((files) => {
        files['src/shared/ui/BottomTabBar.tsx'] = `
const MENU_ITEMS = [
  { key: 'home', icon: 'home', route: '/' },
  { key: 'yardTab', icon: 'tree', route: '/yard' },
];
export function BottomTabBar() {
  return MENU_ITEMS.map((item) => <Icon testID={\`bottom-tab-\${item.key}-glyph\`} />);
}
`;
      })
    );

    expect(index.tabKeys).toEqual(
      new Map([
        ['(feed)', 'home'],
        ['yard', 'yardTab'],
      ])
    );
  });
});

interface Png {
  width: number;
  height: number;
  data: Buffer;
}
const { PNG } = require('pngjs') as {
  PNG: {
    new (size: { width: number; height: number }): Png;
    sync: { read(bytes: Buffer): Png; write(png: Png): Buffer };
  };
};

function node(id: string, bounds: string, extra = '', children = ''): string {
  const open = `<node index="0" text="" resource-id="${id}" class="android.view.View" content-desc="" bounds="${bounds}" ${extra}`;
  return children === '' ? `${open}/>` : `${open}>${children}</node>`;
}

function row(id: string, top: number, title: string): string {
  return node(
    id,
    `[0,${top}][1080,${top + 150}]`,
    'clickable="true"',
    `<node index="0" text="${title}" resource-id="" class="android.widget.TextView" content-desc="" bounds="[40,${top + 40}][600,${top + 110}]"/>`
  );
}

function heading(id: string, top: number, title: string): string {
  return `<node index="0" text="${title}" resource-id="${id}" class="android.widget.TextView" content-desc="" bounds="[40,${top}][1040,${top + 60}]"/>`;
}

function dump(...body: string[]): string {
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${node('yard-screen', '[0,0][1080,2400]', '', body.join(''))}</hierarchy>`;
}

const TAB_BAR = node(
  '',
  '[864,2200][1080,2400]',
  'content-desc="Yard" clickable="true"',
  node('bottom-tab-yard-glyph', '[940,2230][1000,2290]')
);

/** The yard as the app draws it: the kennel row under Care, the shed row under Tools. */
const YARD = dump(
  heading('yard-group-care', 300, 'CARE'),
  row('yard-nav-kennel', 380, 'Kennel'),
  heading('yard-group-tools', 600, 'TOOLS'),
  row('yard-nav-shed', 680, 'Shed'),
  TAB_BAR
);

/** A build that moved the kennel row from Care to Tools. */
const YARD_MOVED = dump(
  heading('yard-group-care', 300, 'CARE'),
  row('yard-nav-shed', 380, 'Shed'),
  heading('yard-group-tools', 600, 'TOOLS'),
  row('yard-nav-kennel', 680, 'Kennel'),
  TAB_BAR
);

const LABELS: Record<string, string> = {
  'navigation.yard': 'Yard',
  'yard.groupCare': 'Care',
  'kennel.title': 'Kennel',
};

const context: StepContext = {
  labels: (key) => (LABELS[key] === undefined ? [] : [LABELS[key]]),
  groups: new Set(['yard-group-care', 'yard-group-tools']),
  tabButton: (tab) => (tab === 'yard' ? 'bottom-tab-yard-glyph' : undefined),
};

const KENNEL_TAP = { tap: 'yard-nav-kennel', label: 'kennel.title' };

const CONNECT_PAGE = 'site/src/content/docs/connect-pond.md';
const connectWalk: ConnectWalk = { connect: 'pond', crop: 'pond-depths' };
const connectWalks: Walks = { 'connect-pond': connectWalk };
const connectPages = [{ path: CONNECT_PAGE, body: 'The depths are {{walk connect-pond}}.' }];
const connectSource = (testId = 'pond-depths') => ({
  pages: ['pond', 'reeds'],
  files: [
    {
      path: 'web/connect/pages/Pond.tsx',
      text: `export const Pond = () => <table data-testid="${testId}" />;`,
    },
  ],
});
const connectProblems = (connect = connectSource(), from: Walks = connectWalks) =>
  walkProblems(from, connectPages, buildSourceIndex(sources()), walkBundles, connect);

describe('the docs walk guard for a Connect page', () => {
  it('passes a walk whose page is a capture and whose element a Connect file carries', () => {
    expect(connectProblems()).toEqual([]);
  });

  it('fails naming the page when the test id the picture crops to is removed', () => {
    const problems = connectProblems(connectSource('pond-shallows'));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(CONNECT_PAGE);
    expect(problems[0]).toContain('pond-depths');
  });

  it('fails a walk naming a Connect page that is no capture', () => {
    const problems = connectProblems(undefined, {
      'connect-pond': { connect: 'lake', crop: 'pond-depths' },
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('lake');
  });

  it('lists the Connect files carrying the element as the sources of its picture', () => {
    expect(connectWalkSources(connectWalk, connectSource())).toEqual([
      'web/connect/pages/Pond.tsx',
    ]);
  });
});

describe('a docs walk performed on screen', () => {
  it('passes a tap on a row under the group the walk names', () => {
    const verdict = judgeStep(KENNEL_TAP, parseUiDump(YARD), {
      ...context,
      group: 'yard-group-care',
    });

    expect(verdict.problem).toBeUndefined();
    expect(verdict.node?.bounds).toEqual({ left: 0, top: 380, right: 1080, bottom: 530 });
  });

  it('fails a row moved to another group, naming the group it sits under', () => {
    const verdict = judgeStep(KENNEL_TAP, parseUiDump(YARD_MOVED), {
      ...context,
      group: 'yard-group-care',
    });

    expect(verdict.node).toBeUndefined();
    expect(verdict.problem).toContain('yard-group-tools');
    expect(verdict.problem).toContain('yard-group-care');
  });

  it('takes the heading an earlier dump showed when the row heads the screen', () => {
    const scrolled = parseUiDump(dump(row('yard-nav-kennel', 0, 'Kennel')));

    expect(
      judgeStep(KENNEL_TAP, scrolled, {
        ...context,
        group: 'yard-group-care',
        headingOffScreen: 'yard-group-care',
      }).problem
    ).toBeUndefined();
    expect(
      judgeStep(KENNEL_TAP, scrolled, {
        ...context,
        group: 'yard-group-care',
        headingOffScreen: 'yard-group-tools',
      }).problem
    ).toContain('yard-group-tools');
  });

  it('reads a heading drawn in capitals as its label', () => {
    const verdict = judgeStep(
      { group: 'yard-group-care', label: 'yard.groupCare' },
      parseUiDump(YARD),
      context
    );

    expect(verdict.problem).toBeUndefined();
    expect(verdict.node?.id).toBe('yard-group-care');
  });

  it('fails a row that shows another label than the step names', () => {
    const renamed = parseUiDump(YARD.replace('text="Kennel"', 'text="Doghouse"'));

    expect(judgeStep(KENNEL_TAP, renamed, context).problem).toContain('kennel.title');
  });

  it('reads a tab by its button and the accessible name around it', () => {
    const verdict = judgeStep(
      { tab: 'yard', label: 'navigation.yard' },
      parseUiDump(YARD),
      context
    );

    expect(verdict.problem).toBeUndefined();
    expect(verdict.node?.id).toBe('bottom-tab-yard-glyph');
  });

  it('reports nothing for an element not yet on screen, so the run scrolls', () => {
    const verdict = judgeStep(
      { tap: 'yard-nav-pond', label: 'kennel.title' },
      parseUiDump(YARD),
      context
    );

    expect(verdict).toEqual({});
  });

  it('decodes the entities a dump writes in text', () => {
    const nodes = parseUiDump(dump(heading('yard-group-care', 0, 'FOOD &amp; WATER')));

    expect(nodes.find((at) => at.id === 'yard-group-care')?.text).toBe('FOOD & WATER');
  });
});

function picture(width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      png.data[at] = x;
      png.data[at + 1] = y;
      png.data[at + 2] = 0;
      png.data[at + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

describe('the crop of a docs picture', () => {
  it('cuts the picture to the measured bounds', () => {
    const cut = PNG.sync.read(
      cropPng(picture(40, 30), { left: 10, top: 5, right: 30, bottom: 25 })
    );

    expect([cut.width, cut.height]).toEqual([20, 20]);
    expect([cut.data[0], cut.data[1]]).toEqual([10, 5]);
    const last = (19 * 20 + 19) * 4;
    expect([cut.data[last], cut.data[last + 1]]).toEqual([29, 24]);
  });

  it('keeps the box inside the screen when the element runs past an edge', () => {
    expect(cropBox({ left: -20, top: 2200, right: 1100, bottom: 2600 }, 1080, 2400)).toEqual({
      left: 0,
      top: 2200,
      right: 1080,
      bottom: 2400,
    });
  });

  it('refuses bounds that leave nothing on screen', () => {
    expect(() => cropBox({ left: 0, top: 2500, right: 1080, bottom: 2600 }, 1080, 2400)).toThrow(
      /outside the 1080x2400 screen/
    );
    expect(() => cropBox({ left: 10, top: 10, right: 10, bottom: 50 }, 1080, 2400)).toThrow();
  });
});

describe('the sweep of stale docs pictures', () => {
  const walk: Walk = {
    steps: [
      { tab: 'yard', label: 'navigation.yard' },
      { group: 'yard-group-care', label: 'yard.groupCare' },
      KENNEL_TAP,
    ],
    route: 'kennel-settings',
  };
  const sweepWalks: Walks = { 'yard-kennel': walk };
  const taken: Record<string, string> = {
    'src/app/kennel-settings.tsx': 'a1a1',
    'src/features/yard/YardScreen.tsx': 'b2b2',
  };
  const capture: Capture = {
    picture: 'site/src/assets/walks/yard-kennel.png',
    sha: 'abc1234',
    build: 'abc1234',
    theme: 'light',
    walk,
    sources: taken,
    bounds: { left: 0, top: 0, right: 1080, bottom: 2400 },
    dark: {
      picture: 'site/src/assets/walks/yard-kennel--dark.png',
      build: 'abc1234',
      bounds: { left: 0, top: 0, right: 1080, bottom: 2400 },
    },
  };
  const unchanged = (path: string) => taken[path];

  it('passes a picture whose sources are as they were when it was taken', () => {
    expect(staleCaptures(sweepWalks, { 'yard-kennel': capture }, unchanged)).toEqual([]);
  });

  it('names a picture and each source that changed or is gone since it was taken', () => {
    const now: Record<string, string> = { 'src/features/yard/YardScreen.tsx': 'c3c3' };

    expect(staleCaptures(sweepWalks, { 'yard-kennel': capture }, (path) => now[path])).toEqual([
      {
        id: 'yard-kennel',
        reasons: [
          'changed since abc1234: src/app/kennel-settings.tsx, src/features/yard/YardScreen.tsx',
        ],
      },
    ]);
  });

  it('names a picture taken in the light only, since a page shows both themes', () => {
    const { dark: _dark, ...lightOnly } = capture;

    expect(staleCaptures(sweepWalks, { 'yard-kennel': lightOnly }, unchanged)).toEqual([
      { id: 'yard-kennel', reasons: ['it has no dark picture'] },
    ]);
  });

  it('names a picture whose walk was edited since it was taken', () => {
    const edited: Walks = { 'yard-kennel': { ...walk, crop: 'kennel-feed' } };

    expect(staleCaptures(edited, { 'yard-kennel': capture }, unchanged)[0]?.reasons).toEqual([
      'its walk changed since the picture was taken',
    ]);
  });

  it('names a walk with no picture and a picture with no walk', () => {
    expect(staleCaptures(sweepWalks, {}, unchanged)).toEqual([
      { id: 'yard-kennel', reasons: ['it has no picture'] },
    ]);
    expect(staleCaptures({}, { 'yard-kennel': capture }, unchanged)).toEqual([
      { id: 'yard-kennel', reasons: ['its walk is gone from the walks file'] },
    ]);
  });
});

describe('the docs gallery guard', () => {
  const catalogue: GalleryCatalogue = {
    button: ['primary-sm', 'primary-sm-disabled'],
    'stat-tile': ['default'],
  };

  it('passes a page naming an entry and a variant the catalogue holds', () => {
    const pages = [{ path: ENGLISH, body: 'The {{gallery button primary-sm}} button.' }];

    expect(galleryProblems(pages, catalogue)).toEqual([]);
  });

  it('fails naming the page and the variant when the entry has no such variant', () => {
    const pages = [{ path: ENGLISH, body: 'The {{gallery button primary-lg}} button.' }];

    expect(galleryProblems(pages, catalogue)).toEqual([
      `${ENGLISH}: {{gallery button primary-lg}} names no variant primary-lg of entry button`,
    ]);
  });

  it('fails naming the page and the entry when the catalogue holds no such entry', () => {
    const pages = [{ path: ENGLISH, body: 'A {{gallery tab-bar default}} bar.' }];

    expect(galleryProblems(pages, catalogue)).toEqual([
      `${ENGLISH}: {{gallery tab-bar default}} names no gallery entry tab-bar`,
    ]);
  });

  it('reports a broken token once on a page that names it more than once', () => {
    const pages = [
      { path: ENGLISH, body: '{{gallery button gone}} then {{gallery button gone}} again.' },
    ];

    expect(galleryProblems(pages, catalogue)).toHaveLength(1);
  });

  it('passes a page that names no gallery entry', () => {
    const pages = [{ path: ENGLISH, body: 'Plain text, and a {{label common.done}} label.' }];

    expect(galleryProblems(pages, catalogue)).toEqual([]);
  });
});

describe('the docs gallery check over a tree', () => {
  const roots: string[] = [];
  function tree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'docs-gallery-'));
    roots.push(root);
    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), contents);
    }
    return root;
  }
  afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

  const page = `${PAGES_DIR}/index.md`;
  const catalogue = JSON.stringify({ button: ['primary-sm'] });

  it('fails a page naming a variant the committed catalogue lacks', () => {
    const root = tree({
      [CATALOGUE_PATH]: catalogue,
      [page]: '{{gallery button primary-lg}}',
    });

    expect(checkDocGallery(root)).toEqual([
      `${PAGES_DIR}/index.md: {{gallery button primary-lg}} names no variant primary-lg of entry button`,
    ]);
  });

  it('passes a page naming a variant the catalogue holds', () => {
    const root = tree({ [CATALOGUE_PATH]: catalogue, [page]: '{{gallery button primary-sm}}' });

    expect(checkDocGallery(root)).toEqual([]);
  });

  it('fails when a page names the gallery and no catalogue is committed', () => {
    const root = tree({ [page]: '{{gallery button primary-sm}}' });

    expect(checkDocGallery(root)).toEqual([
      `${CATALOGUE_PATH}: the committed catalogue is missing`,
    ]);
  });
});

function record(over: Partial<GalleryRecord>): GalleryRecord {
  return {
    file: 'kennel-latch--open--light--1x--en.png',
    id: 'kennel-latch',
    variant: 'open',
    theme: 'light',
    scale: 1,
    locale: 'en',
    source: 'src/shared/ui/KennelLatch.tsx',
    ...over,
  };
}

const manifest: GalleryManifest = {
  run: '20261218-0101',
  done: true,
  records: [
    record({}),
    record({ theme: 'dark', file: 'kennel-latch--open--dark--1x--en.png' }),
    record({ locale: 'de', file: 'kennel-latch--open--light--1x--de.png' }),
    record({ id: 'yard-gate', variant: 'shut', file: 'yard-gate--shut--light.png' }),
  ],
};

describe('the docs gallery pictures copied from a capture run', () => {
  it('copies the light and dark English picture of a named variant and records the run', () => {
    const plan = planGalleryPictures(manifest, [{ entry: 'kennel-latch', variant: 'open' }]);

    expect(plan.problems).toEqual([]);
    expect(plan.copies).toEqual([
      {
        from: 'kennel-latch--open--light--1x--en.png',
        to: `${GALLERY_PICTURES_DIR}/${galleryPictureName('kennel-latch', 'open', 'light')}`,
      },
      {
        from: 'kennel-latch--open--dark--1x--en.png',
        to: `${GALLERY_PICTURES_DIR}/${galleryPictureName('kennel-latch', 'open', 'dark')}`,
      },
    ]);
    expect(plan.index['kennel-latch open']).toEqual({
      run: '20261218-0101',
      light: galleryPictureName('kennel-latch', 'open', 'light'),
      dark: galleryPictureName('kennel-latch', 'open', 'dark'),
    });
  });

  it('names the variant when the run drew only one theme of it', () => {
    const plan = planGalleryPictures(manifest, [{ entry: 'yard-gate', variant: 'shut' }]);

    expect(plan.problems).toEqual(['yard-gate shut: the run 20261218-0101 has no dark picture']);
    expect(plan.copies).toEqual([]);
  });

  it('names a variant the run did not draw at all', () => {
    const plan = planGalleryPictures(manifest, [{ entry: 'kennel-latch', variant: 'shut' }]);

    expect(plan.problems).toEqual([
      'kennel-latch shut: the run 20261218-0101 has no light picture',
      'kennel-latch shut: the run 20261218-0101 has no dark picture',
    ]);
  });

  it('refuses a picture the run recorded as failed', () => {
    const failed: GalleryManifest = {
      ...manifest,
      records: manifest.records.map((r) => (r.theme === 'dark' ? { ...r, error: 'no frame' } : r)),
    };
    const plan = planGalleryPictures(failed, [{ entry: 'kennel-latch', variant: 'open' }]);

    expect(plan.problems).toEqual(['kennel-latch open: the run 20261218-0101 has no dark picture']);
  });

  it('renders a token as its light and dark pictures, naming the run', () => {
    const plan = planGalleryPictures(manifest, [{ entry: 'kennel-latch', variant: 'open' }]);
    const html = renderGallery('See {{gallery kennel-latch open}}.', plan.index, '/assets/gallery');

    expect(html).toContain('class="gallery-light"');
    expect(html).toContain('class="gallery-dark"');
    expect(html).toContain('src="/assets/gallery/kennel-latch--open--light.png"');
    expect(html).toContain('data-run="20261218-0101"');
    expect(html).not.toContain('{{gallery');
  });

  it('throws on a token the index does not hold', () => {
    expect(() => renderGallery('{{gallery kennel-latch open}}', {}, '/a')).toThrow(
      'no gallery picture for kennel-latch open'
    );
  });
});

describe('docs diagrams', () => {
  const diagrams: Diagrams = {
    'gate-check': {
      title: 'title',
      steps: [
        { text: 'first', dropOut: 'first-out' },
        { text: 'second', dropOut: null },
      ],
      end: 'end',
    },
  };
  const texts: DiagramTexts = {
    en: {
      'gate-check.title': 'How a gate is passed',
      'gate-check.first': 'Latch is within {{fact gate.reachMetres}} metres',
      'gate-check.first-out': 'Too far: stays shut <here>',
      'gate-check.second': 'Hinge turns',
      'gate-check.end': 'Open',
    },
    de: { 'gate-check.second': 'Scharnier dreht sich' },
  };
  const facts: Facts = { 'gate.reachMetres': { value: 3, from: 'gate.rs', symbol: 'REACH' } };

  /** The text between tags, with each tag's attributes ignored. */
  function textNodes(html: string): string[] {
    return html
      .replace(/<[^>]*>/g, '\n')
      .split('\n')
      .map((part) => part.trim())
      .filter((part) => part !== '');
  }

  it('shows no text of its own: every text node is a string from the language file', () => {
    const marked: DiagramTexts = {
      en: Object.fromEntries(Object.keys(texts.en ?? {}).map((key) => [key, `[${key}]`])),
    };
    const html = renderDiagram('gate-check', diagrams, marked, 'en', facts);

    expect(textNodes(html)).toEqual([
      '[gate-check.title]',
      '[gate-check.first]',
      '[gate-check.first-out]',
      '[gate-check.second]',
      '[gate-check.end]',
    ]);
  });

  it('takes a figure from the facts and escapes the string around it', () => {
    const html = renderDiagram('gate-check', diagrams, texts, 'en', facts);

    expect(html).toContain('Latch is within 3 metres');
    expect(html).toContain('stays shut &lt;here&gt;');
  });

  it('shows a page language where it has the string and English where it has not', () => {
    const html = renderDiagram('gate-check', diagrams, texts, 'de', facts);

    expect(html).toContain('Scharnier dreht sich');
    expect(html).toContain('How a gate is passed');
  });

  it('throws on a diagram that is not defined', () => {
    expect(() => renderDiagram('no-gate', diagrams, texts, 'en', facts)).toThrow(
      'no diagram no-gate'
    );
  });

  it('replaces a paragraph holding only a token with the diagram', () => {
    const plugin = diagramsPlugin(diagrams, texts, facts, ['de'], '/repo');
    const paragraph = (value: string) => ({
      type: 'paragraph',
      children: [{ type: 'text', value }],
    });
    const context = (path: string) => ({
      fileURL: pathToFileURL(`/repo/${path}`),
      setProperty: () => undefined,
    });

    const english = plugin.paragraph(
      paragraph('{{diagram gate-check}}'),
      context('site/src/content/docs/a.md')
    );
    const german = plugin.paragraph(
      paragraph('{{diagram gate-check}}'),
      context('site/src/content/docs/de/a.md')
    );

    expect(english?.type).toBe('html');
    expect(String(english?.value)).toContain('Hinge turns');
    expect(String(german?.value)).toContain('Scharnier dreht sich');
    expect(plugin.paragraph(paragraph('Open the gate.'), context('x.md'))).toBeUndefined();
  });

  it('holds the charts the pages name to strings and figures that all exist', () => {
    expect(checkDocDiagrams(join(__dirname, '../../..'))).toEqual([]);
  });

  it('names the page and the diagram when a page names none that exists', () => {
    const pages = [
      { path: 'site/src/content/docs/a.md', body: '{{diagram gate-check}}\n{{diagram no-gate}}' },
    ];

    expect(diagramProblems(pages, diagrams, texts, facts)).toEqual([
      'site/src/content/docs/a.md: {{diagram no-gate}} names no diagram no-gate',
    ]);
  });

  it('names a string the English file lacks, one a language adds, and a fact it cannot find', () => {
    const broken: DiagramTexts = {
      en: { ...texts.en, 'gate-check.end': undefined as unknown as string },
      de: { 'gate-check.stray': 'Verirrt' },
    };
    const lacking = diagramProblems([], diagrams, { ...broken, en: { ...texts.en } }, {});

    expect(lacking).toContain('en: gate-check.first names no fact gate.reachMetres');
    expect(lacking).toContain('de: gate-check.stray is a string no diagram uses');
    expect(diagramProblems([], diagrams, { en: { 'gate-check.title': 'T' } }, facts)).toContain(
      'en: gate-check.first has no string'
    );
  });
});

describe('the docs picture guard', () => {
  const BASIC = 'site/src/content/docs/kennels/in-five-minutes.md';
  const ADVANCED = 'site/src/content/docs/kennels/advanced/tuning.md';

  it('fails a basic page naming an app label with no walk or gallery picture on it', () => {
    const pages = [{ path: BASIC, body: 'Open **{{label kennel.title}}** and tap the latch.' }];

    const problems = unpicturedProblems(pages);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(BASIC);
    expect(problems[0]).toContain('kennel.title');
  });

  it('passes a basic page that shows the screen through a walk', () => {
    const body = 'Open **{{label kennel.title}}**.\n\n{{walk yard-kennel}}\n';

    expect(unpicturedProblems([{ path: BASIC, body }])).toEqual([]);
  });

  it('passes a basic page that shows the control through a gallery picture', () => {
    const body = 'Tap **{{label kennel.feed}}**.\n\n{{gallery kennel-latch open}}\n';

    expect(unpicturedProblems([{ path: BASIC, body }])).toEqual([]);
  });

  it('passes a basic page that names no label', () => {
    expect(unpicturedProblems([{ path: BASIC, body: 'Plain words, {{fact a.b}}.' }])).toEqual([]);
  });

  it('leaves an advanced page alone, in any language folder', () => {
    const body = 'The {{label kennel.title}} values.';

    expect(unpicturedProblems([{ path: ADVANCED, body }])).toEqual([]);
    expect(
      unpicturedProblems([{ path: 'site/src/content/docs/de/kennels/advanced/tuning.md', body }])
    ).toEqual([]);
  });

  it('fails a translated basic page the same way as an English one', () => {
    const page = {
      path: 'site/src/content/docs/de/kennels/in-five-minutes.md',
      body: 'Tippe auf {{label kennel.feed}}.',
    };

    expect(unpicturedProblems([page])).toHaveLength(1);
  });

  it('names a page once, listing each key it names without a picture', () => {
    const body = '{{label kennel.title}}, {{label kennel.feed}}, {{label kennel.title}}';

    const problems = unpicturedProblems([{ path: BASIC, body }]);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('kennel.title');
    expect(problems[0]).toContain('kennel.feed');
  });

  it('holds the committed pilot pages to the rule', () => {
    expect(checkDocPictures(join(__dirname, '../../..'))).toEqual([]);
  });
});

describe('a docs walk drawn into a page', () => {
  const records: PictureRecords = {
    'yard-kennel': {
      picture: 'site/src/assets/walks/yard-kennel.png',
      dark: { picture: 'site/src/assets/walks/yard-kennel--dark.png' },
    },
  };
  const english = (key: string) => resolveLabel(key, 'en-GB', walkBundles);

  it('shows the light and the dark picture, captioned with the labels of its taps', () => {
    const html = renderWalk('yard-kennel', walks, records, english, '/docs/');

    expect(html).toContain('src="/docs/walks/yard-kennel.png"');
    expect(html).toContain('src="/docs/walks/yard-kennel--dark.png"');
    expect(html).toContain('<figcaption>Yard › Care › Kennel</figcaption>');
  });

  it('captions in the page language, a missing label falling back to the key chain', () => {
    const german = (key: string) => resolveLabel(key, 'de-DE', walkBundles);

    expect(renderWalk('yard-kennel', walks, records, german, '/docs/')).toContain('Hof › Care');
  });

  it('throws naming the walk when no picture was taken', () => {
    expect(() => renderWalk('yard-kennel', walks, {}, english, '/docs/')).toThrow(
      'no picture for walk yard-kennel'
    );
  });

  it('throws naming the walk when only the light picture was taken', () => {
    const lightOnly: PictureRecords = {
      'yard-kennel': { picture: 'site/src/assets/walks/yard-kennel.png' },
    };

    expect(() => renderWalk('yard-kennel', walks, lightOnly, english, '/docs/')).toThrow(
      'no dark picture for walk yard-kennel'
    );
  });
});
