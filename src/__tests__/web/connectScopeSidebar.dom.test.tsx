/**
 * @jest-environment jsdom
 *
 * Scenario: on Fitness with last 12 months chosen, the sidebar offers the other analysis page.
 *
 * Expected behaviour: the link to that page holds the range; a page outside the analysis group
 * stays a bare address.
 */

import { parse } from '../../../web/connect/router';
import { Sidebar } from '../../../web/connect/shell/Sidebar';
import { renderConnect } from '../__shared__/connectMantine';

describe('the sidebar on an analysis page', () => {
  it('keeps the range on the link to the other analysis page', () => {
    const { container } = renderConnect(
      <Sidebar
        current="fitness"
        route={parse('#/fitness?range=last12Months')}
        collapsed={false}
        onToggle={() => undefined}
        chords
      />
    );
    expect(container.querySelector('a[data-tab="insights"]')?.getAttribute('href')).toBe(
      '#/insights?range=last12Months'
    );
    expect(container.querySelector('a[data-tab="routes"]')?.getAttribute('href')).toBe('#/routes');
  });
});
