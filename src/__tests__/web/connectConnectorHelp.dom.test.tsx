/**
 * @jest-environment jsdom
 *
 * Scenario: a connector icon in the corner of the Connect page opens a help panel with the
 * example in each language as a tab.
 *
 * Expected behaviour: every language in the source has a tab with its setup and its code; Copy
 * writes the code on view to the clipboard; the panel links the getting-started page.
 */

import { fireEvent, screen, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import english from '../../i18n/locales/en-GB.json';
import { ConnectorHelp } from '../../../web/connect/shell/ConnectorHelp';
import linkExamples from '../../../web/connect/linkExamples.json';
import { GETTING_STARTED_URL } from '../../../web/connect/linkExamples';
import { renderConnect } from '../__shared__/connectMantine';

// Jest runs no dynamic import, so the panel's chunk is the component itself.
jest.mock('../../../web/connect/shell/connectorExamplesChunk', () =>
  require('../../../web/connect/shell/ConnectorExamples')
);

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

  it('gives every language a tab with its setup and its code', () => {
    open();
    const labels = screen.getAllByRole('tab').map((tab) => tab.textContent);
    expect(labels).toEqual(['Python', 'Rust', 'Shell', 'JavaScript', 'Go']);
    for (const example of linkExamples.examples) {
      fireEvent.click(screen.getByRole('tab', { name: example.label }));
      const text = document.getElementById('connector-help')?.textContent ?? '';
      expect(text).toContain(example.setup);
      expect(text).toContain(example.run);
      expect(text).toContain(example.code);
    }
  });

  it('copies the code of the tab on view', () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenLastCalledWith(linkExamples.examples[0]!.code);

    fireEvent.click(screen.getByRole('tab', { name: 'Go' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenLastCalledWith(linkExamples.examples[4]!.code);
  });

  it('links the getting-started page', () => {
    open();

    const link = screen.getByRole('link', { name: /Getting started/ });
    expect(link.getAttribute('href')).toBe(GETTING_STARTED_URL);
  });
});
