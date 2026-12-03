/**
 * Scenario: the athlete opens an address no page is built for, such as a
 * mistyped bookmark.
 *
 * Expected behaviour: the page names the address it was given and links to the
 * activities page.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NotFoundPage } from '../../../web/connect/pages/NotFound';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { ConnectProvider } from '../../../web/connect/ui/Provider';
import { OpenPaletteContext } from '../../../web/connect/shell/openPalette';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { address?: string }) =>
      options?.address ? `${key} ${options.address}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const render = (address: string, openPalette = () => undefined) => {
  let root!: ReactTestRenderer;
  act(() => {
    root = create(
      <ConnectProvider env="test">
        <OpenPaletteContext.Provider value={openPalette}>
          <NotFoundPage session={{} as Session} snapshot={{} as Snapshot} route={parse(address)} />
        </OpenPaletteContext.Provider>
      </ConnectProvider>
    );
  });
  return root;
};

describe('the not-found page', () => {
  vaultIt('names the address it was given', () => {
    const shown = JSON.stringify(render('#/activty/123').toJSON());
    expect(shown).toContain('connectPage.notFound.body #/activty/123');
  });

  vaultIt('links to the activities page', () => {
    const links = render('#/no-such-page').root.findAll(
      (node) =>
        node.props.href === '#/activities' &&
        node.props.children === 'connectPage.library.activities'
    );
    expect(links.length).toBeGreaterThan(0);
  });

  vaultIt('offers search, which opens the palette the shell holds', () => {
    const openPalette = jest.fn();
    const search = render('#/no-such-page', openPalette).root.findAll(
      (node) =>
        node.props.children === 'connectPage.nav.search' && typeof node.props.onClick === 'function'
    );
    expect(search.length).toBeGreaterThan(0);
    act(() => search[0].props.onClick());
    expect(openPalette).toHaveBeenCalledTimes(1);
  });
});
