/**
 * Scenario: a keyboard user on the connect page jumps by name from anywhere,
 * and asks which keys are wired.
 *
 * Expected behaviour: typing a section's name and pressing Enter navigates to
 * that section's address; pages and actions are found by name; the shortcuts
 * dialog lists exactly the keys registered, so it follows what is wired.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CommandPalette } from '../../../web/connect/shell/CommandPalette';
import { chordStep, chordTarget, isPaletteKey } from '../../../web/connect/palette';
import { listPageActions } from '../../../web/connect/paletteActions';
import { DetailHeader } from '../../../web/connect/ui/DetailHeader';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

jest.mock('../../../web/connect/ui/Dialog', () => ({
  Dialog: (props: { open: boolean; children?: React.ReactNode }) =>
    props.open ? <div>{props.children}</div> : null,
}));

/** The palette keeps its recent items nowhere, so a test reads and writes none. */
const NO_RECENTS = { read: () => [], write: () => {}, erase: () => {} };

const SECTIONS = {
  groups: [{ groupId: 'g1', customName: 'Lake loop', distanceMeters: 1, activityCount: 2 }],
  sections: [{ id: 's9', name: 'Gorge climb', distanceMeters: 1000, visitCount: 3 }],
};

const phone = () =>
  fakePhone((method: string, params: object) => {
    if (method === 'routes.screen') {
      const ask = params as { groupSearch: string; sectionSearch: string };
      const has = (name: string, search: string) => name.toLowerCase().includes(search);
      return {
        groups: SECTIONS.groups.filter((group) => has(group.customName, ask.groupSearch)),
        sections: SECTIONS.sections.filter((section) => has(section.name, ask.sectionSearch)),
      };
    }
    if (method === 'feed.page') return { cards: [], more: false, matchedCount: 0 };
    if (method === 'strength.picker') return { rows: [], equipment: [], muscles: [] };
    if (method === 'strength.workouts') return { workouts: [] };
    if (method === 'recordings.list') return { recordings: [] };
    throw new Error(`unexpected read ${method}`);
  });

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const input = (root: ReactTestRenderer) => root.root.findByType('input');

describe('the command palette', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('navigates to a section typed by name on Enter', async () => {
    const navigate = jest.fn();
    const session = phone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        session.wrap(
          <CommandPalette
            open
            recents={NO_RECENTS}
            onClose={() => {}}
            navigate={navigate}
            actions={[]}
          />
        )
      );
    });
    await act(async () => {
      input(root).props.onChange({ currentTarget: { value: 'gorge' } });
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await settle();
    await act(async () => {
      input(root).props.onKeyDown({ key: 'Enter', preventDefault: () => {} });
    });
    expect(navigate).toHaveBeenCalledWith({ screen: 'section', id: 's9', query: [] });
    expect(session.callsOf('routes.screen')[0]?.params).toMatchObject({ sectionSearch: 'gorge' });
    root.unmount();
  });

  it('runs an action found by name', async () => {
    const run = jest.fn();
    const session = phone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        session.wrap(
          <CommandPalette
            open
            recents={NO_RECENTS}
            onClose={() => {}}
            navigate={() => {}}
            actions={[{ id: 'sidebar', label: 'Collapse sidebar', run }]}
          />
        )
      );
    });
    await act(async () => {
      input(root).props.onChange({ currentTarget: { value: 'collapse side' } });
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await settle();
    await act(async () => {
      input(root).props.onKeyDown({ key: 'Enter', preventDefault: () => {} });
    });
    expect(run).toHaveBeenCalledTimes(1);
    root.unmount();
  });
});

describe('palette keys', () => {
  it('opens on Ctrl+K or Cmd+K, even from a text field', () => {
    expect(isPaletteKey({ key: 'k', ctrlKey: true, target: { tagName: 'INPUT' } })).toBe(true);
    expect(isPaletteKey({ key: 'K', metaKey: true })).toBe(true);
    expect(isPaletteKey({ key: 'k' })).toBe(false);
  });

  it('jumps to a page on g then a letter', () => {
    expect(chordTarget('f')).toBe('feed');
    expect(chordTarget('s')).toBe('sections');
    expect(chordTarget('q')).toBeNull();
  });
});

describe('the g chord', () => {
  it('goes to a page on g then its letter, within one press', () => {
    const first = chordStep({ key: 'g' }, false);
    expect(first).toEqual({ armed: true, page: null });
    expect(chordStep({ key: 's' }, first.armed)).toEqual({ armed: false, page: 'sections' });
    expect(chordStep({ key: 's' }, false).page).toBeNull();
  });
});

describe('a detail header and the palette', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('offers its export and menu items while mounted, and runs the one chosen', async () => {
    const exportGpx = jest.fn();
    const manage = jest.fn();
    const session = phone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        session.wrap(
          <DetailHeader
            glyph={null}
            meta="meta"
            exportItems={[{ id: 'export-gpx', label: 'Export GPX file', onSelect: exportGpx }]}
            menu={{
              label: 'Actions',
              trigger: 'More',
              groups: { manage: [{ id: 'manage', label: 'Manage item', onSelect: manage }] },
            }}
          />
        )
      );
    });
    expect(listPageActions().map((action) => action.label)).toEqual([
      'Export GPX file',
      'Manage item',
    ]);
    listPageActions()[0]?.run();
    expect(exportGpx).toHaveBeenCalledTimes(1);
    await act(async () => {
      root.unmount();
    });
    expect(listPageActions()).toEqual([]);
  });
});

describe('Enter in the palette', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('waits for the reads of the typed name, then opens its result', async () => {
    const navigate = jest.fn();
    const session = phone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        session.wrap(
          <CommandPalette
            open
            recents={NO_RECENTS}
            onClose={() => {}}
            navigate={navigate}
            actions={[]}
          />
        )
      );
    });
    await act(async () => {
      input(root).props.onChange({ currentTarget: { value: 'gorge climb' } });
    });
    await act(async () => {
      input(root).props.onKeyDown({ key: 'Enter', preventDefault: () => {} });
    });
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await settle();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith({ screen: 'section', id: 's9', query: [] });
    root.unmount();
  });

  it('opens the exact name above a loose page match', async () => {
    const navigate = jest.fn();
    const session = fakePhone((method: string) => {
      if (method === 'routes.screen') {
        return {
          groups: [],
          sections: [{ id: 's1', name: 'Routes', distanceMeters: 1, visitCount: 1 }],
        };
      }
      if (method === 'feed.page') return { cards: [], more: false, matchedCount: 0 };
      if (method === 'strength.picker') return { rows: [], equipment: [], muscles: [] };
      if (method === 'strength.workouts') return { workouts: [] };
      return { recordings: [] };
    });
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        session.wrap(
          <CommandPalette
            open
            recents={NO_RECENTS}
            onClose={() => {}}
            navigate={navigate}
            actions={[]}
          />
        )
      );
    });
    await act(async () => {
      input(root).props.onChange({ currentTarget: { value: 'Routes' } });
    });
    await act(async () => {
      input(root).props.onKeyDown({ key: 'Enter', preventDefault: () => {} });
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await settle();
    expect(navigate).toHaveBeenCalledWith({ screen: 'section', id: 's1', query: [] });
    root.unmount();
  });
});
