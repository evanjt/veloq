/**
 * @jest-environment jsdom
 *
 * Scenario: a connector icon in the corner of the Connect page opens a help panel with the
 * three Python setups as tabs.
 *
 * Expected behaviour: the icon opens a panel showing the default script tab; each tab shows its
 * own snippet; Copy writes exactly that snippet to the clipboard; the panel links the
 * getting-started page.
 */

import { fireEvent, screen, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import english from '../../i18n/locales/en-GB.json';
import { ConnectorHelp } from '../../../web/connect/shell/ConnectorHelp';
import { GETTING_STARTED_URL, SNIPPETS } from '../../../web/connect/pythonSnippets';
import { renderConnect } from '../__shared__/connectMantine';

beforeAll(async () => {
  await createInstance()
    .use(initReactI18next)
    .init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: english } },
      interpolation: { escapeValue: false },
      initAsync: false,
    });
});

function open() {
  renderConnect(<ConnectorHelp published />);
  fireEvent.click(document.getElementById('connector-button') as HTMLElement);
}

describe('the connector help panel', () => {
  vaultIt('is not offered while the package is on no index', () => {
    renderConnect(<ConnectorHelp />);

    expect(document.getElementById('connector-button')).toBeNull();
    expect(document.getElementById('connector-help')).toBeNull();
  });

  vaultIt('opens on the script tab with the default snippet', () => {
    open();

    const panel = document.getElementById('connector-help') as HTMLElement;
    expect(within(panel).getByRole('tab', { selected: true }).textContent).toBe('Script');
    expect(panel.textContent).toContain('uv run veloq.py');
    expect(panel.textContent).toContain('dependencies = ["veloq-link"]');
  });

  it('copies the snippet of the tab on view', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenLastCalledWith(SNIPPETS[0]!.code);

    fireEvent.click(screen.getByRole('tab', { name: 'Notebook' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenLastCalledWith(SNIPPETS[1]!.command);
  });

  it('links the getting-started page', () => {
    open();

    const link = screen.getByRole('link', { name: /Getting started/ });
    expect(link.getAttribute('href')).toBe(GETTING_STARTED_URL);
  });
});
