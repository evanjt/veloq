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
  scrollToFit,
  showsAnywhere,
  staleCaptures,
  tapTookEffect,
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
  unpicturedProblems as unpicturedIn,
  PER_LABEL_TOPICS,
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
  type WalkStep,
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

const GATE_SCREEN = `
export function GateScreen() {
  const { t } = useTranslation();
  return (
    <View testID="gate-screen">
      <Row testID="gate-other-button" title={t('gate.other')} onPress={toggle} />
    </View>
  );
}
`;

const KENNEL_NAME_SOURCE = "export const DOG = { name: 'Rex' };";

function sources(change: (files: Record<string, string>) => void = () => {}): SourceFile[] {
  const files: Record<string, string> = {
    'src/shared/app/screenHeaders.ts': HEADERS,
    'src/app/(tabs)/_layout.tsx': 'export default function Tabs() { return null; }',
    'src/app/(tabs)/yard/index.tsx': 'export { YardScreen as default } from "@/yard";',
    'src/app/kennel-settings.tsx': 'export { KennelScreen as default } from "@/kennel";',
    'src/app/sheets/leash.tsx': 'export default function Leash() { return null; }',
    'src/features/yard/YardScreen.tsx': YARD_SCREEN,
    'src/features/kennel/KennelScreen.tsx': KENNEL_SCREEN,
    'src/app/gate.tsx': 'export { GateScreen as default } from "@/gate";',
    'src/features/gate/GateScreen.tsx': GATE_SCREEN,
    'src/shared/seed.ts': KENNEL_NAME_SOURCE,
  };
  change(files);
  return Object.entries(files).map(([path, text]) => ({ path, text }));
}

const walkBundles = {
  'en-GB': {
    navigation: { yard: 'Yard' },
    yard: {
      title: 'The yard',
      groupCare: 'Care',
      places: { puppies: 'Puppies', cats: 'Cats' },
    },
    kennel: { title: 'Kennel', feed: 'Feeding' },
    gate: { other: 'More ways in' },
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

  it('passes a walk that starts on a screen before any tab, with its toggle open', () => {
    const gate: Walks = {
      'yard-kennel': {
        steps: [{ start: 'gate-screen', label: 'gate.other', open: 'gate-other-button' }],
        route: 'gate',
      },
    };

    expect(problemsWith(undefined, gate)).toEqual([]);
  });

  it('fails a start whose screen testID is in no source, naming the page', () => {
    const gate: Walks = {
      'yard-kennel': {
        steps: [{ start: 'gate-lobby', label: 'gate.other' }],
        route: 'gate',
      },
    };

    const problems = problemsWith(undefined, gate);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(KENNEL_PAGE);
    expect(problems[0]).toContain('gate-lobby');
  });

  it('fails a start that is not the first step, and an open no element carries', () => {
    const late: Walks = {
      'yard-kennel': {
        steps: [
          { tab: 'yard', label: 'navigation.yard' },
          { start: 'gate-screen', label: 'gate.other', open: 'gate-missing-button' },
        ],
        route: 'gate',
      },
    };

    const problems = problemsWith(undefined, late).join('\n');

    expect(problems).toContain('start');
    expect(problems).toContain('gate-missing-button');
  });

  it('passes a tap whose row shows text from data, found in the source', () => {
    const named: Walks = {
      'yard-kennel': {
        ...yardKennel,
        steps: [
          yardKennel.steps[0] as WalkStep,
          yardKennel.steps[1] as WalkStep,
          { tap: 'yard-nav-kennel', label: 'kennel.title', shows: 'Rex' },
        ],
      },
    };

    expect(problemsWith(undefined, named)).toEqual([]);
  });

  it('fails a tap whose shown text no source holds', () => {
    const named: Walks = {
      'yard-kennel': {
        ...yardKennel,
        steps: [
          yardKennel.steps[0] as WalkStep,
          yardKennel.steps[1] as WalkStep,
          { tap: 'yard-nav-kennel', label: 'kennel.title', shows: 'Fido' },
        ],
      },
    };

    const problems = problemsWith(undefined, named);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('Fido');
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

  describe('a walk that opens a screen by its link', () => {
    const linked: Walks = {
      'yard-kennel': {
        steps: [{ link: 'kennel/rex' }, { tap: 'kennel-rex-feed' }],
        route: 'sheets/leash',
      },
    };
    const withKennelScreen = (files: Record<string, string>) => {
      files['src/app/kennel/[id].tsx'] = 'export { KennelScreen as default } from "@/kennel";';
    };

    it('starts on a link to a screen the router serves, which needs no label', () => {
      expect(problemsWith(withKennelScreen, linked)).toEqual([]);
    });

    it('fails a link that matches no screen the router serves', () => {
      const problems = problemsWith(withKennelScreen, {
        'yard-kennel': { ...linked['yard-kennel'], steps: [{ link: 'cattery/rex' }] } as AppWalk,
      });

      expect(problems.some((problem) => problem.includes('cattery/rex'))).toBe(true);
    });

    it('fails a link that is not the first step', () => {
      const problems = problemsWith(withKennelScreen, {
        'yard-kennel': {
          ...yardKennel,
          steps: [...yardKennel.steps, { link: 'kennel/rex' }],
        },
      });

      expect(problems.some((problem) => problem.includes('link'))).toBe(true);
    });

    it('captions only the steps that carry a label', () => {
      const english = (key: string) => resolveLabel(key, 'en-GB', walkBundles);

      const labelled: Walks = {
        'yard-kennel': {
          ...linked['yard-kennel'],
          steps: [{ link: 'kennel/rex' }, { tap: 'kennel-rex-feed', label: 'kennel.feed' }],
        } as AppWalk,
      };

      expect(walkCaption('yard-kennel', linked, english)).toBe('');
      expect(walkCaption('yard-kennel', labelled, english)).toBe('Feeding');
    });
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

  describe('a tap on a page tab', () => {
    const TABS_FILE = 'src/shared/ui/SwipeableTabs.tsx';
    const TABS = `
export function SwipeableTabs({ tabs }: Props) {
  return tabs.map((tab) => <PressTarget testID={\`tab-\${tab.key}\`} />);
}
`;
    const PAGES = `
const PLACE_LABELS = { puppies: 'yard.places.puppies' };
export function YardPlaces() {
  const { t } = useTranslation();
  const tabs = ['puppies'].map((key) => ({ key, label: t(PLACE_LABELS[key]) }));
  return <SwipeableTabs tabs={tabs} />;
}
`;
    const withTabs = (files: Record<string, string>) => {
      files[TABS_FILE] = TABS;
      files['src/features/yard/YardPlaces.tsx'] = PAGES;
    };
    const puppies = (label: string): Walks => ({
      puppies: {
        steps: [
          { tab: 'yard', label: 'navigation.yard' },
          { tap: 'tab-puppies', label },
        ],
        route: 'yard',
      },
    });
    const KENNEL_USE = [{ path: KENNEL_PAGE, body: 'See {{walk puppies}} first.' }];
    const check = (label: string) =>
      walkProblems(puppies(label), KENNEL_USE, buildSourceIndex(sources(withTabs)), walkBundles);

    it('takes the label a screen building the tabs names', () => {
      expect(check('yard.places.puppies')).toEqual([]);
    });

    it('fails a label no screen building the tabs names', () => {
      expect(check('yard.places.cats')).toEqual([
        `${KENNEL_PAGE}: {{walk puppies}} tap tab-puppies (${TABS_FILE}) shows no label yard.places.cats`,
      ]);
    });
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

/** A screen of pens: a strip of pages, each pen a row by its place in the list. */
const PEN_LIST = `
export function PenList({ pens }: { pens: Pen[] }) {
  const { t } = useTranslation();
  const pages = [
    { key: 'pens', label: t('pens.title') },
    { key: 'runs', label: t('pens.runs') },
  ];
  return (
    <PagerTabs pages={pages}>
      {pens.map((pen, index) => (
        <View testID={\`pen-row-\${index}\`}>
          <PenRow pen={pen} onPress={() => router.push(\`/pen/\${pen.id}\`)} />
        </View>
      ))}
    </PagerTabs>
  );
}
`;

const PAGER_TABS = `
export function PagerTabs({ pages }: { pages: Page[] }) {
  return pages.map((page) => (
    <Pressable testID={\`tab-\${page.key}\`}>
      <Text>{page.label}</Text>
    </Pressable>
  ));
}
`;

/** A pen's screen: its name renames through a sheet, titled by the screen that opens it. */
const PEN_SCREEN = `
export function PenScreen({ pen }: { pen: Pen }) {
  const { t } = useTranslation();
  const rename = () => openSheet('sheets/rename', { title: t('pens.renameTitle') });
  return (
    <View testID="pen-screen">
      <NameRow testID="pen-rename-button" accessibilityHint={t('common.rename')} onPress={rename}>
        {pen.name}
      </NameRow>
    </View>
  );
}
`;

function penSources(change: (files: Record<string, string>) => void = () => {}) {
  return sources((files) => {
    files['src/features/pens/PenList.tsx'] = PEN_LIST;
    files['src/shared/ui/PagerTabs.tsx'] = PAGER_TABS;
    files['src/features/pens/PenScreen.tsx'] = PEN_SCREEN;
    files['src/app/pen/[id].tsx'] = 'export { PenScreen as default } from "@/pens";';
    files['src/app/sheets/rename.tsx'] =
      'export default function Rename() { return <View testID="rename-sheet" />; }';
    change(files);
  });
}

const penBundles = {
  'en-GB': {
    ...walkBundles['en-GB'],
    common: { rename: 'Rename' },
    pens: {
      title: 'Pens',
      runs: 'Runs',
      penWord: 'Pen',
      renameTitle: 'Rename pen',
      lonely: 'Nowhere',
    },
  },
  'de-DE': { ...walkBundles['de-DE'], pens: { penWord: 'Gehege' } },
};

const toPens: WalkStep[] = [
  { tab: 'yard', label: 'navigation.yard' },
  { page: 'pens', label: 'pens.title' },
];
const firstPen: AppWalk = {
  steps: [...toPens, { row: 'pen-row', at: 0, names: 'pens.penWord' }],
  route: 'pen/[id]',
};
const penRename: AppWalk = {
  steps: [...firstPen.steps, { sheet: 'pen-rename-button', label: 'pens.renameTitle' }],
  route: 'sheets/rename',
  crop: 'rename-sheet',
};
const penWalks: Walks = { 'first-pen': firstPen, 'pen-rename': penRename };
const penPages = [{ path: KENNEL_PAGE, body: '{{walk first-pen}}\n\n{{walk pen-rename}}' }];

function penProblems(
  change?: (files: Record<string, string>) => void,
  from: Walks = penWalks
): string[] {
  return walkProblems(from, penPages, buildSourceIndex(penSources(change)), penBundles);
}

describe('the docs walk guard on a page strip, a data row and a sheet', () => {
  it('passes a walk to a page of the strip, the first row on it and the sheet its name opens', () => {
    expect(penProblems()).toEqual([]);
  });

  it('fails a page step when no page of that key carries the label', () => {
    const problems = penProblems((files) => {
      files['src/features/pens/PenList.tsx'] = PEN_LIST.replace(
        "label: t('pens.title')",
        "label: t('pens.runs')"
      );
    });

    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toContain('page pens');
    expect(problems[0]).toContain('pens.title');
  });

  it('fails a row whose list no longer builds its testID from the position', () => {
    const problems = penProblems((files) => {
      files['src/features/pens/PenList.tsx'] = PEN_LIST.replace('testID={`pen-row-${index}`}', '');
    });

    expect(problems.some((problem) => problem.includes('pen-row-0'))).toBe(true);
  });

  it('takes a row by what it names, since the row itself shows the athlete’s data', () => {
    const problems = penProblems(undefined, {
      ...penWalks,
      'first-pen': {
        ...firstPen,
        steps: [...toPens, { row: 'pen-row', at: 0, names: 'pens.kennelWord' }],
      },
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('pens.kennelWord');
  });

  it('passes a family step whose ids are built in the source and whose sheet title is shown beside the card', () => {
    const withCards = (files: Record<string, string>) => {
      files['src/features/pens/PenCard.tsx'] =
        'export function PenCard({ pen }) { return <Row testID={`pen-card-${pen.id}`} /> }';
      files['src/features/pens/PenSheetBody.tsx'] =
        "export function Body() { const { t } = useTranslation(); return <Title>{t('pens.renameTitle')}</Title>; }";
    };
    const family: Walks = {
      'pen-card': {
        steps: [...toPens, { family: 'pen-card-', label: 'pens.renameTitle' }],
        route: 'sheets/rename',
      },
    };
    const pages = [{ path: KENNEL_PAGE, body: '{{walk pen-card}}' }];
    const check = (change: (files: Record<string, string>) => void, from = family) =>
      walkProblems(from, pages, buildSourceIndex(penSources(change)), penBundles);
    const lonely: Walks = {
      'pen-card': {
        steps: [...toPens, { family: 'pen-card-', label: 'pens.lonely' }],
        route: 'sheets/rename',
      },
    };

    expect(check(withCards)).toEqual([]);
    expect(check(() => {}).join('\n')).toContain('pen-card-');
    expect(check(withCards, lonely).join('\n')).toContain('pens.lonely');
  });

  it('fails a sheet step whose title neither the control, its screen nor the sheet uses', () => {
    const problems = penProblems((files) => {
      files['src/features/pens/PenScreen.tsx'] = PEN_SCREEN.replace(
        "t('pens.renameTitle')",
        "t('pens.runs')"
      );
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('pen-rename-button');
    expect(problems[0]).toContain('pens.renameTitle');
  });

  it('takes a sheet titled from the screen the walk reaches', () => {
    const problems = penProblems((files) => {
      files['src/features/pens/PenScreen.tsx'] = PEN_SCREEN.replace(
        "{ title: t('pens.renameTitle') }",
        '{}'
      );
      files['src/app/sheets/rename.tsx'] =
        'export default function Rename() { const { t } = useTranslation(); return <View testID="rename-sheet"><Title>{t(\'pens.renameTitle\')}</Title></View>; }';
    });

    expect(problems).toEqual([]);
  });

  it('takes a shared control’s sheet titled by the screen that sets its testID prefix', () => {
    const shared = (title: string) => (files: Record<string, string>) => {
      files['src/shared/ui/NameRow.tsx'] = `
export function NameRow({ editable, name }: Props) {
  const { t } = useTranslation();
  return (
    <Pressable testID={\`\${editable.testIDPrefix}-rename-button\`} accessibilityHint={t('common.rename')}>
      <Text>{name}</Text>
    </Pressable>
  );
}
`;
      files['src/features/pens/PenScreen.tsx'] = `
export function PenScreen({ pen }: { pen: Pen }) {
  const { t } = useTranslation();
  const rename = () => openSheet('sheets/rename', { title: t('${title}') });
  return <View testID="pen-screen"><NameRow name={pen.name} editable={{ testIDPrefix: 'pen', onStartEdit: rename }} /></View>;
}
`;
    };

    expect(penProblems(shared('pens.renameTitle'))).toEqual([]);
    expect(penProblems(shared('pens.runs'))[0]).toContain('pens.renameTitle');
    expect(
      walkSources(penRename, buildSourceIndex(penSources(shared('pens.renameTitle'))))
    ).toEqual(
      expect.arrayContaining(['src/features/pens/PenScreen.tsx', 'src/shared/ui/NameRow.tsx'])
    );
  });

  it('takes no testID from a template whose literal parts hold no word', () => {
    const problems = penProblems((files) => {
      files['src/features/pens/PenScreen.tsx'] = PEN_SCREEN.replace(
        'testID="pen-rename-button"',
        'testID={`${kind}-${part}`}'
      );
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('no element in src carries testID pen-rename-button');
  });

  it('takes an entry of the menu a sheet step opened, by its key and the label it shows', () => {
    const withMenu = (entryLabel: string) => (files: Record<string, string>) => {
      files['src/features/pens/PenMenu.tsx'] = `
export function PenMenu() {
  const { t } = useTranslation();
  const entries = [{ key: 'move', label: t('${entryLabel}'), onPress: move }];
  return <MenuPopup entries={entries}><IconButton testID="pen-menu" onPress={open} /></MenuPopup>;
}
`;
    };
    const move: WalkStep[] = [
      ...firstPen.steps,
      { sheet: 'pen-menu', label: 'pens.move' },
      { choose: 'move', label: 'pens.move' },
    ];
    const moveWalks: Walks = { ...penWalks, 'pen-move': { steps: move, route: 'pen/[id]' } };
    const bundles = {
      ...penBundles,
      'en-GB': { ...penBundles['en-GB'], pens: { ...penBundles['en-GB'].pens, move: 'Move pen' } },
    };
    const check = (change: (files: Record<string, string>) => void, from: Walks) =>
      walkProblems(from, penPages, buildSourceIndex(penSources(change)), bundles);

    expect(check(withMenu('pens.move'), moveWalks)).toEqual([]);
    expect(check(withMenu('pens.runs'), moveWalks).join('\n')).toContain('entry move');
    const unopened: Walks = {
      ...penWalks,
      'pen-move': {
        steps: [...firstPen.steps, { choose: 'move', label: 'pens.move' }],
        route: 'pen/[id]',
      },
    };
    expect(check(withMenu('pens.move'), unopened).join('\n')).toContain('chooses move');
  });

  it('takes the header search field by the placeholder source gives it', () => {
    const withField = (field: string, label: string): Walks => ({
      ...penWalks,
      'pen-search': {
        steps: [...firstPen.steps, { field, label }],
        route: 'pen/[id]',
      },
    });
    const bundles = {
      ...penBundles,
      'en-GB': {
        ...penBundles['en-GB'],
        pens: { ...penBundles['en-GB'].pens, find: 'Find a pen' },
      },
    };
    const check = (from: Walks, shown: boolean) =>
      walkProblems(
        from,
        penPages,
        buildSourceIndex(
          penSources((files) => {
            files['src/features/pens/PenSearch.tsx'] = shown
              ? "export const options = { headerSearchBarOptions: { placeholder: t('pens.find') } };"
              : 'export const options = {};';
          })
        ),
        bundles
      );

    expect(check(withField('search', 'pens.find'), true)).toEqual([]);
    expect(check(withField('search', 'pens.find'), false).join('\n')).toContain(
      'no file in src shows pens.find as the search placeholder'
    );
    expect(check(withField('filter', 'pens.find'), true).join('\n')).toContain(
      'names field filter'
    );
  });

  it('leaves a count put into a label out of the caption', () => {
    const counted: Walks = {
      'pen-all': { steps: [...toPens, { tap: 'pen-all', label: 'pens.all' }], route: 'pen/[id]' },
    };
    const english = (key: string) =>
      key === 'pens.all' ? 'All pens ({{n}})' : resolveLabel(key, 'en-GB', penBundles);

    expect(walkCaption('pen-all', counted, english)).toBe('Yard › Pens › All pens');
  });

  it('captions a row by what it names, in the page language', () => {
    const german = (key: string) => resolveLabel(key, 'de-DE', penBundles);

    expect(walkCaption('first-pen', penWalks, german)).toBe('Hof › Pens › Gehege');
  });

  it('lists the page strip, the list and the sheet’s screen among a walk’s sources', () => {
    const index = buildSourceIndex(penSources());

    expect(walkSources(penRename, index)).toEqual(
      expect.arrayContaining([
        'src/app/sheets/rename.tsx',
        'src/features/pens/PenList.tsx',
        'src/features/pens/PenScreen.tsx',
        'src/shared/ui/PagerTabs.tsx',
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
  describe('a tap on a tab that stays on screen', () => {
    const tab = (selected: boolean) =>
      parseUiDump(dump(node('tab-puppies', '[0,100][300,200]', `selected="${selected}"`)));

    it('took effect once the tab is selected', () => {
      expect(tapTookEffect(tab(false), tab(true), 'tab-puppies')).toBe(true);
    });

    it('took no effect while the tab is still unselected', () => {
      expect(tapTookEffect(tab(false), tab(false), 'tab-puppies')).toBe(false);
    });

    it('took no effect when the tab was selected already, so the tap moved nothing', () => {
      expect(tapTookEffect(tab(true), tab(true), 'tab-puppies')).toBe(false);
    });

    it('took effect when the element left the screen', () => {
      expect(tapTookEffect(tab(false), parseUiDump(dump()), 'tab-puppies')).toBe(true);
    });
  });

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

  it('presses the control the platform draws for a header search field', () => {
    const screen = parseUiDump(
      dump(row('search_button', 200, 'Search')).replace(
        'resource-id="search_button"',
        'resource-id="app:id/search_button"'
      )
    );
    const verdict = judgeStep({ field: 'search', label: 'yard.search' }, screen, context);

    expect(verdict.problem).toBeUndefined();
    expect(verdict.node?.id).toBe('search_button');
    expect(
      judgeStep({ field: 'search', label: 'yard.search' }, parseUiDump(dump()), context)
    ).toEqual({});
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

  it('reads a start screen by its testID and the label of what it opens', () => {
    const gate = parseUiDump(
      `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${node(
        'gate-screen',
        '[0,0][1080,2400]',
        '',
        row('gate-other-button', 900, 'More ways in')
      )}</hierarchy>`
    );
    const step = { start: 'gate-screen', label: 'gate.other', open: 'gate-other-button' };
    const labels = {
      ...context,
      labels: (key: string) => (key === 'gate.other' ? ['More ways in'] : []),
    };

    expect(judgeStep(step, gate, labels).node?.id).toBe('gate-screen');
    expect(judgeStep(step, gate, labels).problem).toBeUndefined();
    expect(judgeStep(step, parseUiDump(YARD), labels)).toEqual({});
  });

  it('reads a row by the text the app shows from data, not by its label', () => {
    const named = parseUiDump(YARD.replace('text="Kennel"', 'text="Rex"'));
    const step = { tap: 'yard-nav-kennel', label: 'kennel.title', shows: 'Rex' };

    expect(
      judgeStep(step, named, { ...context, group: 'yard-group-care' }).problem
    ).toBeUndefined();
    expect(judgeStep(step, parseUiDump(YARD), context).problem).toContain('Rex');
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

  it('presses a row by its place in the list, whatever name the athlete gave it', () => {
    const pens = parseUiDump(
      dump(row('pen-row-0', 300, 'Top paddock'), row('pen-row-1', 450, 'X'))
    );

    const verdict = judgeStep({ row: 'pen-row', at: 0, names: 'pens.penWord' }, pens, context);

    expect(verdict.problem).toBeUndefined();
    expect(verdict.node?.bounds.top).toBe(300);
  });

  it('reads a page of the strip by its tab and the label it shows', () => {
    const strip = parseUiDump(dump(row('tab-pens', 200, 'Pens')));
    const pageContext = {
      ...context,
      labels: (key: string) => (key === 'pens.title' ? ['Pens'] : []),
    };

    expect(judgeStep({ page: 'pens', label: 'pens.title' }, strip, pageContext).node?.id).toBe(
      'tab-pens'
    );
    expect(
      judgeStep(
        { page: 'pens', label: 'pens.title' },
        parseUiDump(dump(row('tab-pens', 200, 'Runs'))),
        pageContext
      ).problem
    ).toContain('pens.title');
  });

  it('presses the first node of a family of ids, and names none of them by a fixed id', () => {
    const list = parseUiDump(
      dump(row('pen-card-b7', 700, 'Later'), row('pen-card-a3', 300, 'Top paddock'))
    );
    const step = { family: 'pen-card-', label: 'pens.renameTitle' };

    expect(judgeStep(step, list, context).node?.id).toBe('pen-card-a3');
    expect(judgeStep(step, parseUiDump(dump(row('pen-row-0', 300, 'x'))), context)).toEqual({});
  });

  it('does not take a node that only contains the family prefix', () => {
    const list = parseUiDump(dump(row('old-pen-card-a3', 300, 'Top paddock')));

    expect(judgeStep({ family: 'pen-card-', label: 'pens.renameTitle' }, list, context)).toEqual(
      {}
    );
  });

  it('presses the control a sheet opens from, and knows the sheet by the title it shows', () => {
    const screen = parseUiDump(dump(row('pen-rename-button', 300, 'Top paddock')));
    const opened = parseUiDump(
      dump(row('pen-rename-button', 300, 'Top paddock'), heading('', 900, 'Rename pen'))
    );
    const step = { sheet: 'pen-rename-button', label: 'pens.renameTitle' };
    const labels = ['Rename pen'];

    expect(judgeStep(step, screen, context).node?.id).toBe('pen-rename-button');
    expect(showsAnywhere(screen, labels)).toBe(false);
    expect(showsAnywhere(opened, labels)).toBe(true);
  });

  it('reads a label with a count put into it as that label with any count', () => {
    const screen = parseUiDump(dump(row('pen-all', 300, 'All pens (12)')));
    const counted = { ...context, labels: () => ['All pens ({{n}})'] };

    expect(
      judgeStep({ tap: 'pen-all', label: 'pens.all' }, screen, counted).problem
    ).toBeUndefined();
    expect(
      judgeStep({ tap: 'pen-all', label: 'pens.all' }, screen, {
        ...context,
        labels: () => ['All runs ({{n}})'],
      }).problem
    ).toContain('pens.all');
  });

  it('presses a menu entry where its label is shown', () => {
    const menu = parseUiDump(dump(row('context-menu', 900, 'Move pen')));
    const menuContext = {
      ...context,
      labels: (key: string) => (key === 'pens.move' ? ['Move pen'] : []),
    };

    expect(judgeStep({ choose: 'move', label: 'pens.move' }, menu, menuContext).node?.text).toBe(
      'Move pen'
    );
    expect(
      judgeStep({ choose: 'move', label: 'pens.move' }, parseUiDump(dump()), menuContext)
    ).toEqual({});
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

describe('the scroll that brings a cropped element whole above the tab bar', () => {
  const view = { top: 280, bottom: 2140 };
  const card = (top: number, bottom: number) => ({ left: 44, top, right: 1036, bottom });

  it('moves a card that runs under the tab bar by the part hidden', () => {
    expect(scrollToFit(card(2004, 2740), view)).toBe(600);
  });

  it('moves nothing for a card already whole in view', () => {
    expect(scrollToFit(card(900, 1500), view)).toBe(0);
  });

  it('stops with the top of a card taller than the view at the top of the view', () => {
    expect(scrollToFit(card(1200, 3600), view)).toBe(920);
  });

  it('moves nothing for a card whose top is at the top of the view already', () => {
    expect(scrollToFit(card(280, 3600), view)).toBe(0);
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
    locale: 'en-AU',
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
  const unpicturedProblems = (pages: { path: string; body: string }[]) =>
    unpicturedIn(pages, ['kennels']);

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

  it('fails a label whose only picture sits under another heading', () => {
    const body = [
      '## Rename',
      '',
      'Tap **{{label kennel.title}}** and type.',
      '',
      '## Feed',
      '',
      'Tap **{{label kennel.feed}}**.',
      '',
      '{{walk yard-kennel}}',
    ].join('\n');

    const problems = unpicturedProblems([{ path: BASIC, body }]);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('kennel.title');
    expect(problems[0]).not.toContain('kennel.feed');
  });

  it('fails a label named after the only picture under its heading', () => {
    const body = '## Feed\n\n{{walk yard-kennel}}\n\nThen tap **{{label kennel.feed}}**.\n';

    expect(unpicturedProblems([{ path: BASIC, body }])[0]).toContain('kennel.feed');
  });

  it('passes every label followed by a picture before the next heading', () => {
    const body = [
      'Open **{{label kennel.title}}**.',
      '',
      '{{walk yard-kennel}}',
      '',
      '### Feed',
      '',
      'Tap **{{label kennel.feed}}**, then **{{label kennel.title}}** again.',
      '',
      '{{gallery kennel-latch open}}',
    ].join('\n');

    expect(unpicturedProblems([{ path: BASIC, body }])).toEqual([]);
  });

  it('holds a topic outside the per-label list to one picture on the page', () => {
    const path = 'site/src/content/docs/yards/in-five-minutes.md';
    const body = [
      'Tap **{{label yard.gate}}**.',
      '',
      '## Later',
      '',
      'Tap **{{label yard.latch}}**.',
      '',
      '{{walk yard-gate}}',
    ].join('\n');

    expect(unpicturedIn([{ path, body }])).toEqual([]);
    expect(unpicturedIn([{ path, body: 'Tap **{{label yard.gate}}**.' }])).toHaveLength(1);
    expect(unpicturedIn([{ path, body }], ['yards'])).toHaveLength(1);
  });

  it('holds the routes and sections pages to a picture after each label', () => {
    expect(PER_LABEL_TOPICS).toContain('routes-and-sections');
    const path = 'site/src/content/docs/routes-and-sections/fixing-a-section.md';
    const body = 'Tap **{{label yard.gate}}**.\n\n## Next\n\n{{walk yard-gate}}';

    expect(unpicturedIn([{ path, body }])).toHaveLength(1);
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
