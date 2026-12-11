/**
 * Scenario: a list page draws its head with the shell's page header.
 *
 * Expected behaviour: the start slot comes first, then Views, the primary action and More.
 * More's items reach the command palette while the header is mounted and leave with it.
 */

import { screen } from '@testing-library/react';

import { listPageActions } from '../../../web/connect/paletteActions';
import { PageHeader } from '../../../web/connect/ui/PageHeader';
import { renderConnect } from '../__shared__/connectMantine';

const more = {
  label: 'More actions',
  trigger: 'More',
  groups: { files: [{ id: 'export', label: 'Export', onSelect: jest.fn() }] },
};

describe('PageHeader', () => {
  vaultIt('draws start, views, primary and More in that order', () => {
    renderConnect(
      <PageHeader
        start={<span>Filter</span>}
        views={<button>Views</button>}
        primary={<button>Import</button>}
        more={more}
      />
    );
    const text = screen.getByRole('banner', { hidden: true }).textContent ?? '';
    const at = ['Filter', 'Views', 'Import', 'More'].map((word) => text.indexOf(word));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  vaultIt('draws only More, and offers its items to the palette until unmounted', () => {
    const { container, unmount } = renderConnect(<PageHeader more={more} />);
    expect(container.querySelector('[data-kit="page-header-start"]')).toBeNull();
    expect(screen.getByText('More')).toBeTruthy();
    expect(listPageActions().map((a) => a.id)).toContain('export');
    unmount();
    expect(listPageActions().map((a) => a.id)).not.toContain('export');
  });
});
