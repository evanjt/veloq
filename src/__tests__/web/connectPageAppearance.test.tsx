/**
 * Scenario: a connect page opened in a browser whose system is dark is turned
 * light from the command palette, and the choice is still there on the next visit.
 *
 * Expected behaviour: the palette's theme action writes the choice the browser
 * keeps and sets it on the page root; the next mount reads it back; a map reads
 * the same choice rather than the operating system's.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import {
  TEXT_SIZE_KEY,
  THEME_KEY,
  applyTextSize,
  flipTheme,
  isDarkScheme,
  isThemeChoice,
  readTextSize,
  readTheme,
  setTextSize,
  schemeIsDark,
  systemPrefersDark,
  useTheme,
  type ThemeChoice,
} from '../../../web/connect/appearance';
import { connectColorSchemeManager } from '../../../web/connect/ui/Provider';
import { applyTheme } from '../../../web/connect/appearance';
import { CommandPalette } from '../../../web/connect/shell/CommandPalette';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

jest.mock('../../../web/connect/ui/Dialog', () => ({
  Dialog: (props: { open: boolean; children?: React.ReactNode }) =>
    props.open ? <div>{props.children}</div> : null,
}));

let systemDark = false;
let stored: Map<string, string>;
let pageRoot: { dataset: Record<string, string | undefined> };

function installBrowser() {
  stored = new Map();
  pageRoot = { dataset: {} };
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    },
    document: { documentElement: pageRoot },
    matchMedia: () => ({
      matches: systemDark,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

function removeBrowser() {
  const globals = globalThis as Record<string, unknown>;
  delete globals.localStorage;
  delete globals.document;
  delete globals.matchMedia;
}

/** The page's theme as the connect shell wires it: the choice, and the palette action that flips it. */
function ThemeHarness({ onTheme }: { onTheme: (choice: ThemeChoice) => void }) {
  const [theme, choose] = useTheme();
  onTheme(theme);
  return (
    <CommandPalette
      open
      onClose={() => {}}
      navigate={() => {}}
      actions={[
        {
          id: 'theme',
          label: 'Toggle theme',
          run: () => choose(flipTheme(theme, systemPrefersDark())),
        },
      ]}
    />
  );
}

async function mount(onTheme: (choice: ThemeChoice) => void = () => {}) {
  const session = fakePhone(() => ({ cards: [], more: false, groups: [], sections: [] }));
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(session.wrap(<ThemeHarness onTheme={onTheme} />));
  });
  return root;
}

async function runToggle(root: ReactTestRenderer) {
  const input = root.root.findByType('input');
  await act(async () => {
    input.props.onChange({ currentTarget: { value: 'toggle theme' } });
  });
  // Enter waits for the typed text's results, which are asked once typing pauses.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await act(async () => {
    root.root.findByType('input').props.onKeyDown({ key: 'Enter', preventDefault: () => {} });
  });
}

describe('the palette theme action', () => {
  beforeEach(() => {
    systemDark = true;
    installBrowser();
  });
  afterEach(() => removeBrowser());

  it('sets the stored choice and the page root carries it, both ways', async () => {
    const root = await mount();
    await runToggle(root);
    expect(stored.get(THEME_KEY)).toBe('light');
    expect(pageRoot.dataset.theme).toBe('light');
    expect(pageRoot.dataset.mantineColorScheme).toBe('light');

    await runToggle(root);
    expect(stored.get(THEME_KEY)).toBe('dark');
    expect(pageRoot.dataset.theme).toBe('dark');
    expect(pageRoot.dataset.mantineColorScheme).toBe('dark');
    root.unmount();
  });

  it('keeps the choice for the next visit', async () => {
    stored.set(THEME_KEY, 'light');
    const seen: ThemeChoice[] = [];
    const root = await mount((choice) => seen.push(choice));
    expect(seen.at(-1)).toBe('light');
    expect(pageRoot.dataset.theme).toBe('light');
    root.unmount();
  });
});

describe('the theme choice', () => {
  beforeEach(() => installBrowser());
  afterEach(() => removeBrowser());

  vaultIt('flips the scheme the page shows, not the stored word', () => {
    expect(flipTheme('system', true)).toBe('light');
    expect(flipTheme('system', false)).toBe('dark');
    expect(flipTheme('light', true)).toBe('dark');
    expect(flipTheme('dark', false)).toBe('light');
  });

  vaultIt('reads an unknown or missing stored value as the system choice', () => {
    expect(readTheme()).toBe('system');
    stored.set(THEME_KEY, 'sepia');
    expect(readTheme()).toBe('system');
    stored.set(THEME_KEY, 'dark');
    expect(readTheme()).toBe('dark');
    expect(isThemeChoice('light')).toBe(true);
    expect(isThemeChoice(null)).toBe(false);
  });

  vaultIt('reads as the system choice when the browser refuses storage', () => {
    Object.assign(globalThis, {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(readTheme()).toBe('system');
  });

  vaultIt('draws dark from the stored choice before the operating system', () => {
    systemDark = true;
    expect(schemeIsDark('system', true)).toBe(true);
    expect(schemeIsDark('light', true)).toBe(false);
    expect(schemeIsDark('dark', false)).toBe(true);
    stored.set(THEME_KEY, 'light');
    expect(isDarkScheme()).toBe(false);
    stored.set(THEME_KEY, 'system');
    expect(isDarkScheme()).toBe(true);
  });
});

describe('the component kit colour scheme', () => {
  beforeEach(() => {
    systemDark = false;
    installBrowser();
  });
  afterEach(() => removeBrowser());

  vaultIt('carries a kept dark choice on both root attributes before first render', () => {
    stored.set(THEME_KEY, 'dark');
    applyTheme(readTheme());
    expect(pageRoot.dataset.theme).toBe('dark');
    expect(pageRoot.dataset.mantineColorScheme).toBe('dark');
  });

  vaultIt('resolves the system choice to the scheme the system asks for', () => {
    systemDark = true;
    applyTheme('system');
    expect(pageRoot.dataset.theme).toBe('system');
    expect(pageRoot.dataset.mantineColorScheme).toBe('dark');
  });

  vaultIt('writes the page key, not the kit key, and appends no style element', () => {
    const appended: unknown[] = [];
    Object.assign(document, { head: { appendChild: (n: unknown) => appended.push(n) } });
    const manager = connectColorSchemeManager();
    const heard: string[] = [];
    manager.subscribe((scheme) => heard.push(scheme));
    expect(manager.get('light')).toBe('auto');
    manager.set('dark');
    manager.set('auto');
    expect(stored.get(THEME_KEY)).toBe('system');
    expect([...stored.keys()]).toEqual([THEME_KEY]);
    expect(heard).toEqual(['dark', 'auto']);
    expect(appended).toEqual([]);
    manager.unsubscribe();
    manager.set('light');
    expect(heard).toEqual(['dark', 'auto']);
  });
});

describe('the text size choice', () => {
  beforeEach(() => installBrowser());
  afterEach(() => removeBrowser());

  vaultIt(
    'is kept per browser and set on the page root, where the stylesheet scales the root size',
    () => {
      setTextSize('larger');
      expect(stored.get(TEXT_SIZE_KEY)).toBe('larger');
      expect(pageRoot.dataset.textSize).toBe('larger');
    }
  );

  it('is read back on the next visit and applied before first render', () => {
    stored.set(TEXT_SIZE_KEY, 'smaller');
    expect(readTextSize()).toBe('smaller');
    applyTextSize(readTextSize());
    expect(pageRoot.dataset.textSize).toBe('smaller');
  });

  vaultIt('reads an unknown or missing value as the default size', () => {
    expect(readTextSize()).toBe('default');
    stored.set(TEXT_SIZE_KEY, 'huge');
    expect(readTextSize()).toBe('default');
  });

  vaultIt('reads as the default size when the browser refuses storage', () => {
    Object.assign(globalThis, {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(readTextSize()).toBe('default');
    expect(() => setTextSize('larger')).not.toThrow();
    expect(pageRoot.dataset.textSize).toBe('larger');
  });
});
