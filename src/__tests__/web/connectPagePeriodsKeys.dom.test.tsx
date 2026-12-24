/**
 * @jest-environment jsdom
 *
 * Scenario: the athlete is on the Periods page with single-key shortcuts on and presses `a`, then
 * `b`, the way they would on the key sheet's entries.
 *
 * Expected behaviour: `a` opens the period A menu and `b` the period B menu, and only one is open at
 * a time; a menu opened on a key is drawn and can be closed by Escape. The page answers the same
 * reads whether a menu is open or not.
 */

import { act, fireEvent, screen } from '@testing-library/react';

import { PeriodsPage } from '../../../web/connect/pages/Periods';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-GB' },
  }),
}));

const totals = (count: number, duration = 0) => ({
  count,
  duration,
  distance: 0,
  climb: 0,
  load: 0,
  loadlessCount: 0,
});
const none = { count: null, duration: null, distance: null, climb: null, load: null };

const periods = {
  total: { current: totals(4, 7200), previous: totals(3, 3600), ...none },
  families: [],
  currentCoverage: 'loaded',
  previousCoverage: 'loaded',
  currentForm: null,
  previousForm: null,
};

const results = demoResults() as unknown as Record<string, unknown>;
const handler = (method: string) => {
  if (method === 'fitness.periods') return periods;
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

/** The labels of the items in whichever menu is open. */
const menuItems = () =>
  screen.queryAllByRole('menuitem').map((item) => (item.textContent ?? '').replace('✓', ''));

/** The button that opens a picker, found by the range it sits in. */
const trigger = (range: 'a' | 'b') =>
  document.querySelector(`[data-range="${range}"] [aria-haspopup="menu"]`);

describe('Periods page keys', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('opens the A menu on a and the B menu on b, one at a time', async () => {
    const stand = fakePhone(handler);
    renderConnect(
      stand.wrap(
        <PeriodsPage
          route={parse('#/periods?from=2026-03-01&to=2026-03-31')}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      )
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(trigger('a')?.getAttribute('aria-expanded')).toBe('false');

    fireEvent.keyDown(document, { key: 'a' });
    expect(trigger('a')?.getAttribute('aria-expanded')).toBe('true');
    expect(menuItems()).toContain('connectPage.period.last7Days');

    fireEvent.keyDown(document, { key: 'b' });
    expect(trigger('a')?.getAttribute('aria-expanded')).toBe('false');
    expect(trigger('b')?.getAttribute('aria-expanded')).toBe('true');
    expect(menuItems()).toContain('connectPage.periods.previous');
    expect(menuItems()).not.toContain('connectPage.period.last7Days');

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(trigger('b')?.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryAllByRole('menu')).toHaveLength(0);
  });
});
