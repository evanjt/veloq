/**
 * @jest-environment jsdom
 *
 * Scenario: the shell's sidebar, frame and keys sheet are built on the component kit.
 *
 * Expected behaviour: the sidebar draws its pages as kit nav links inside the frame's navbar, each
 * with its `g` chord beside the label while the single-key shortcuts are on, and named with its
 * chord in the tooltip once collapsed. A collapse is kept in the browser and read back by the next
 * mount, and the keys sheet opens on a kit modal and lists every registered shortcut, and every
 * page's digit, as kit key caps.
 */

import { act, fireEvent } from '@testing-library/react';

import { NAV } from '../../../web/connect/pages';
import { registerShortcuts } from '../../../web/connect/shortcuts';
import { KeysPane } from '../../../web/connect/shell/KeysPane';
import { Sidebar, SIDEBAR_KEY, useCollapsed } from '../../../web/connect/shell/Sidebar';
import { ShellFrame } from '../../../web/connect/ui';
import { renderConnect } from '../__shared__/connectMantine';

function Harness({ chords = true }: { chords?: boolean }) {
  const [collapsed, toggle] = useCollapsed();
  return (
    <ShellFrame
      collapsed={collapsed}
      header={<p>top</p>}
      navbar={<Sidebar current="feed" collapsed={collapsed} onToggle={toggle} chords={chords} />}
    >
      <p>content</p>
    </ShellFrame>
  );
}

describe('the shell on the component kit', () => {
  beforeEach(() => localStorage.clear());

  vaultIt('draws the brand as a link home with its own name', () => {
    const { getByRole } = renderConnect(<Harness />);
    const brand = getByRole('link', { name: 'Veloq' });
    expect(brand.getAttribute('href')).toBe('#/');
  });

  vaultIt(
    'draws every page as a kit nav link in the frame navbar and marks the current one',
    () => {
      const { container } = renderConnect(<Harness />);
      const entries = NAV.flatMap((group) => group.entries);
      const links = container.querySelectorAll('nav a.mantine-NavLink-root');
      expect(links).toHaveLength(entries.length);
      expect(container.querySelector('.mantine-AppShell-navbar nav#rail')).not.toBeNull();
      expect(container.querySelector('a[data-tab="feed"]')?.getAttribute('aria-current')).toBe(
        'page'
      );
      expect(container.querySelector('a[data-tab="map"]')?.getAttribute('aria-current')).toBeNull();
    }
  );

  vaultIt(
    'shows each entry its chord while the single-key shortcuts are on, and none when off',
    () => {
      const on = renderConnect(<Harness />);
      const activities = on.container.querySelector('a[data-tab="feed"]') as HTMLElement;
      expect(activities.querySelector('.chord')?.textContent).toBe('g f');
      expect(activities.getAttribute('aria-keyshortcuts')).toBe('g f');
      expect(on.container.querySelectorAll('#rail .chord')).toHaveLength(
        NAV.flatMap((group) => group.entries).length
      );
      on.unmount();

      const off = renderConnect(<Harness chords={false} />);
      expect(off.container.querySelectorAll('#rail .chord')).toHaveLength(0);
      expect(
        off.container.querySelector('a[data-tab="feed"]')?.hasAttribute('aria-keyshortcuts')
      ).toBe(false);
    }
  );

  vaultIt('names the entry and its chord in the tooltip once collapsed', () => {
    localStorage.setItem(SIDEBAR_KEY, 'collapsed');
    const { container } = renderConnect(<Harness />);
    const map = container.querySelector('a[data-tab="map"]') as HTMLElement;
    const name = map.querySelector('.label')?.textContent;
    expect(map.getAttribute('title')).toBe(`${name}   g m`);
  });

  vaultIt('keeps a collapse in the browser and starts the next mount collapsed', () => {
    const first = renderConnect(<Harness />);
    expect(first.container.querySelector('#rail')?.getAttribute('data-collapsed')).toBe('false');
    fireEvent.click(first.container.querySelector('#sidebar-toggle') as HTMLElement);
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe('collapsed');
    expect(first.container.querySelector('#rail')?.getAttribute('data-collapsed')).toBe('true');
    first.unmount();

    const second = renderConnect(<Harness />);
    expect(second.container.querySelector('#rail')?.getAttribute('data-collapsed')).toBe('true');
    fireEvent.click(second.container.querySelector('#sidebar-toggle') as HTMLElement);
    expect(localStorage.getItem(SIDEBAR_KEY)).toBe('expanded');
  });

  vaultIt('opens the keys sheet on a modal with every shortcut and page digit as a key cap', () => {
    let off = () => {};
    act(() => {
      off = registerShortcuts([
        { keys: ['Ctrl', 'K'], label: 'connectPage.keys.palette', group: 'shell' },
        { keys: ['?'], label: 'connectPage.keys.list', group: 'shell' },
        { keys: ['Esc'], label: 'connectPage.keys.close', group: 'page' },
      ]);
    });
    renderConnect(<KeysPane open onClose={() => {}} />);
    const sheet = document.getElementById('keys') as HTMLElement;
    expect(sheet.closest('.mantine-Modal-content')).not.toBeNull();
    const caps = [...sheet.querySelectorAll('kbd.mantine-Kbd-root')].map((cap) => cap.textContent);
    for (const key of ['Ctrl', 'K', '?', 'Esc', '1']) expect(caps).toContain(key);
    expect(sheet.querySelectorAll('kbd:not(.mantine-Kbd-root)')).toHaveLength(0);
    act(() => off());
  });
});
