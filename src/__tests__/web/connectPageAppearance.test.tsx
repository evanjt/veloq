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
  readTextSize,
  systemPrefersDark,
  useTheme,
  type ThemeChoice,
} from '../../../web/connect/appearance';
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
/** The palette keeps its recent items nowhere, so a test reads and writes none. */
const NO_RECENTS = { read: () => [], write: () => {}, erase: () => {} };

function ThemeHarness({ onTheme }: { onTheme: (choice: ThemeChoice) => void }) {
  const [theme, choose] = useTheme();
  onTheme(theme);
  return (
    <CommandPalette
      open
      recents={NO_RECENTS}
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

describe('the text size choice', () => {
  beforeEach(() => installBrowser());
  afterEach(() => removeBrowser());

  it('is read back on the next visit and applied before first render', () => {
    stored.set(TEXT_SIZE_KEY, 'smaller');
    expect(readTextSize()).toBe('smaller');
    applyTextSize(readTextSize());
    expect(pageRoot.dataset.textSize).toBe('smaller');
  });
});
