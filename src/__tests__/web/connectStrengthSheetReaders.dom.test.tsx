/**
 * @jest-environment jsdom
 *
 * Scenario: the live session and the exercises compare draw with rules that sit in the strength
 * page's deferred sheet, and either can be the first page a tab opens, before any strength page
 * has fetched that sheet.
 *
 * Expected behaviour: the live page's script fetches the strength sheet beside it, and the
 * exercises compare adds the sheet and draws nothing until it has loaded, so neither shows
 * unstyled.
 */

import { act } from '@testing-library/react';

import type { PageChunk } from '../../../web/connect/pages/chunk';
import { ExerciseComparePage } from '../../../web/connect/pages/ExerciseComparePage';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';

const STRENGTH = 'strength-ABCD1234.css';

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

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  document.head.querySelectorAll('link').forEach((link) => link.remove());
  nameSheets({ strength: STRENGTH });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
});

afterEach(() => document.getElementById('deferred-sheets')?.remove());

describe('a page drawn with the strength sheet', () => {
  it('holds the exercises compare until the sheet has loaded', async () => {
    const phone = fakePhone(() => null);
    await act(async () => {
      renderConnect(
        phone.wrap(
          <ExerciseComparePage
            session={null as never}
            snapshot={null as never}
            route={parse('#/compare?kind=exercises&ids=3,7')}
          />
        )
      );
    });
    expect(sheetLinks()).toContain(STRENGTH);
    expect(document.getElementById('compare-page')).toBeNull();

    await act(async () => {
      document.head.querySelector(`link[href="${STRENGTH}"]`)!.dispatchEvent(new Event('load'));
    });
    expect(document.getElementById('compare-page')).not.toBeNull();
  });

  it('fetches the sheet with the live session page', () => {
    // A fresh module registry, so the sheet the compare test loaded is not already held.
    jest.isolateModules(() => {
      const { PAGES } = require('../../../web/connect/pages/index') as {
        PAGES: Record<string, PageChunk>;
      };
      void PAGES.live!.preload();
    });
    expect(sheetLinks()).toContain(STRENGTH);
  });
});
