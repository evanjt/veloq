/**
 * @jest-environment jsdom
 *
 * Scenario: a deferred page, or a kit component only such a page draws, whose stylesheet the first
 * open does not carry. The page names the sheet's built file in its `deferred-sheets` block.
 *
 * Expected behaviour: the sheet is added to the page once, however many readers ask for it, and a
 * component or page that reads it draws nothing until it has loaded, so neither shows unstyled. A
 * page that names no sheet, such as a test or a development page, draws at once.
 */

import { act, render, screen } from '@testing-library/react';
import { Suspense } from 'react';

import { pageChunk } from '../../../web/connect/pages/chunk';
import type { PageProps } from '../../../web/connect/pages/types';
import { useSheet, type DeferredSheet } from '../../../web/connect/sheets';

function Drawn(props: { sheet: DeferredSheet; text: string }) {
  return useSheet(props.sheet) ? <p>{props.text}</p> : null;
}

function nameSheets(names: Record<string, string>) {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = 'deferred-sheets';
  block.textContent = JSON.stringify(names);
  document.body.appendChild(block);
}

const sheetLinks = () =>
  [...document.head.querySelectorAll('link[rel="stylesheet"]')].map((link) =>
    link.getAttribute('href')
  );

const loadLink = (href: string) =>
  act(async () => {
    document.head.querySelector(`link[href="${href}"]`)!.dispatchEvent(new Event('load'));
  });

afterEach(() => document.getElementById('deferred-sheets')?.remove());

describe('a deferred sheet', () => {
  vaultIt('draws at once when the page names no sheet', () => {
    render(<Drawn sheet="datePicker" text="calendar" />);
    expect(screen.getByText('calendar')).toBeTruthy();
    expect(sheetLinks()).toEqual([]);
  });

  it('adds the sheet once and draws every component reading it once it has loaded', async () => {
    nameSheets({ slider: 'slider-ABCD1234.css' });
    render(
      <>
        <Drawn sheet="slider" text="first" />
        <Drawn sheet="slider" text="second" />
      </>
    );
    expect(sheetLinks()).toEqual(['slider-ABCD1234.css']);
    expect(screen.queryByText('first')).toBeNull();
    expect(screen.queryByText('second')).toBeNull();

    await loadLink('slider-ABCD1234.css');
    expect(screen.getByText('first')).toBeTruthy();
    expect(screen.getByText('second')).toBeTruthy();

    render(<Drawn sheet="slider" text="later" />);
    expect(screen.getByText('later')).toBeTruthy();
    expect(sheetLinks()).toEqual(['slider-ABCD1234.css']);
  });

  it('holds a page whose script has arrived until its sheet has loaded too', async () => {
    nameSheets({ strength: 'strength-EFGH5678.css' });
    const page = pageChunk(() => Promise.resolve({ default: () => <p>the page</p> }), 'strength');
    await act(async () => {
      render(
        <Suspense fallback={<p>waiting</p>}>
          <page.Component {...({} as PageProps)} />
        </Suspense>
      );
    });
    expect(screen.getByText('waiting')).toBeTruthy();
    expect(sheetLinks()).toContain('strength-EFGH5678.css');

    await loadLink('strength-EFGH5678.css');
    expect(screen.getByText('the page')).toBeTruthy();
  });
});
