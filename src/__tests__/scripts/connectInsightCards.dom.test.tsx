/**
 * @jest-environment jsdom
 *
 * Scenario: the insights page shows its cards as a grid of titled cards, and the page's
 * own strips and record tables are gone: the Fitness figures and the section and route
 * tables are one link away on their own pages.
 *
 * Expected behaviour: a card's title is the control that opens its detail, so one click
 * opens it and no second "Open" button is drawn; the page carries no Today strip, no
 * record tables and no Strength link, and links to Fitness, the sections list by visits,
 * and Routes.
 */

import { fireEvent, screen } from '@testing-library/react';

import { Cards, InsightsPane } from '../../../web/connect/pages/InsightsPane';
import type { Insight, InsightCategory } from '@/features/insights/types';
import type { InsightsReply } from '../../../web/connect/insights';
import { renderConnect } from '../__shared__/connectMantine';

// The page's card generators and chart primitives load the whole insights graph and the
// chart library's ES modules, which the dom project does not transform. The page's own
// structure is what these suites test, so the data layer and the chart are stood in for.
jest.mock('../../../web/connect/insights', () => ({
  insightsSettings: () => ({ routeMatchingOn: true, efficiencyTrendsOn: false, isMetric: true }),
  insightsOf: () => ({ insights: [], failed: false }),
}));
jest.mock('../../../web/connect/pages/FitnessPane', () => ({
  LineChart: () => null,
  clock: (seconds: number) => String(seconds),
}));

const card = (id: string, category: InsightCategory, title: string) =>
  ({
    id,
    category,
    title,
    line: `${title} line`,
    priority: 'normal',
  }) as unknown as Insight;

const insights = [
  card('a', 'route', 'Route one'),
  card('b', 'section_pr', 'Section two'),
  card('c', 'route', 'Route three'),
];

describe('insight cards', () => {
  it('opens a card on one click on its title, with no Open button', () => {
    const onOpenCard = jest.fn();
    renderConnect(<Cards insights={insights} openCard={null} onOpenCard={onOpenCard} />);

    fireEvent.click(screen.getByRole('button', { name: 'Section two' }));

    expect(onOpenCard).toHaveBeenCalledTimes(1);
    expect(onOpenCard).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
  });

  it('groups the cards under their category heading, in the engine order', () => {
    const { container } = renderConnect(
      <Cards insights={insights} openCard={null} onOpenCard={() => {}} />
    );

    const groups = [...container.querySelectorAll('section[data-group]')];
    expect(groups.map((group) => group.getAttribute('data-group'))).toEqual([
      'route',
      'section_pr',
    ]);
    expect(groups[0]?.querySelectorAll('li')).toHaveLength(2);
  });
});

describe('insights page', () => {
  const reply = {
    form: null,
    rankedSections: [],
    routeInsights: [],
    recentPrs: [],
  } as unknown as InsightsReply;

  const page = () =>
    renderConnect(
      <InsightsPane parts={{ data: reply }} openCard={null} onOpenCard={() => {}} planned={[]} />
    );

  it('carries no Today strip, no record tables and no Strength link', () => {
    const { container } = page();

    expect(container.querySelector('#insights-today')).toBeNull();
    expect(container.querySelector('#ranked-sections')).toBeNull();
    expect(container.querySelector('#route-records')).toBeNull();
    expect(container.querySelector('#recent-records')).toBeNull();
    expect(container.querySelector('#insights-kinds')).toBeNull();
    expect(container.querySelector('a[href="#/insights?type=strength"]')).toBeNull();
  });

  it('links to the Fitness, Sections and Routes pages and the recent records list', () => {
    const { container } = page();

    const hrefs = [...container.querySelectorAll('#insights-links a')].map((link) =>
      link.getAttribute('href')
    );
    expect(hrefs).toEqual([
      '#/fitness',
      '#/sections?ssort=visits',
      '#/routes',
      '#/sections?recent=14',
    ]);
  });
});
