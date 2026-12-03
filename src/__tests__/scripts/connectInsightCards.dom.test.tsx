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

import * as React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';

import { Cards, InsightsPane } from '../../../web/connect/pages/InsightsPane';
import type { Insight, InsightCategory } from '@/features/insights/types';
import type { InsightsReply } from '../../../web/connect/insights';
import { renderConnect } from '../__shared__/connectMantine';

// The page's card generators and chart primitives load the whole insights graph and the
// chart library's ES modules, which the dom project does not transform. The page's own
// structure is what these suites test, so the data layer and the chart are stood in for.
jest.mock('../../../web/connect/insights', () => ({
  insightsSettings: () => ({ routeMatchingOn: true, efficiencyTrendsOn: false, isMetric: true }),
  insightsOf: () => ({ insights: mockInsights, failed: false }),
}));
let mockInsights: unknown[] = [];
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

  it('draws the cards in the engine order, whatever their category', () => {
    const { container } = renderConnect(
      <Cards insights={insights} openCard={null} onOpenCard={() => {}} />
    );

    expect(
      [...container.querySelectorAll('#insight-cards li')].map((li) =>
        li.getAttribute('data-category')
      )
    ).toEqual(['route', 'section_pr', 'route']);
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
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={null}
        onOpenCard={() => {}}
        planned={[]}
      />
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

  it('gives a records card a See all link to the recent records list, and no other card one', () => {
    mockInsights = [card('r', 'section_pr', 'Records card'), card('t', 'route', 'Route card')];
    const { container } = page();

    const links = [...container.querySelectorAll('#insight-cards a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#/sections?recent=14']);
    expect(links[0]?.textContent).toBe('connectPage.insights.seeAll');
    expect(links[0]?.closest('li')?.getAttribute('data-category')).toBe('section_pr');
    expect(links[0]?.getAttribute('data-kit')).toBe('button');
    expect(container.querySelector('#insights-links')).toBeNull();
  });
});

describe('insight drawer', () => {
  const reply = {
    form: null,
    rankedSections: [],
    routeInsights: [],
    recentPrs: [],
  } as unknown as InsightsReply;
  const withTarget = {
    ...card('s', 'section_pr', 'Section card'),
    navigationTarget: '/section/s1',
  } as Insight;

  afterEach(() => {
    mockInsights = [];
  });

  function Harness({ initial }: { initial: string | null }) {
    const [open, setOpen] = React.useState<string | null>(initial);
    return (
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={open}
        onOpenCard={setOpen}
        planned={[]}
      />
    );
  }

  it('draws one link to the card subject, and none for a card without a target', () => {
    mockInsights = [withTarget];
    const { container, unmount } = renderConnect(<Harness initial="s" />);
    const link = container.querySelector('#insight-drawer a[data-action="open-subject"]');
    expect(link?.getAttribute('href')).toBe('#/section/s1');
    unmount();

    mockInsights = [card('p', 'route', 'Plain')];
    const plain = renderConnect(<Harness initial="p" />);
    expect(
      plain.container.querySelector('#insight-drawer a[data-action="open-subject"]')
    ).toBeNull();
  });

  it('moves focus into the drawer on open and back to the card title on close', () => {
    mockInsights = [withTarget];
    const { container } = renderConnect(<Harness initial={null} />);
    const title = screen.getByRole('button', { name: 'Section card' });

    fireEvent.click(title);
    expect(document.activeElement?.closest('#insight-drawer')).not.toBeNull();

    act(() => {
      fireEvent.click(container.querySelector('#insight-drawer [data-action="close"]') as Element);
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Section card' }));
  });

  it('closes the drawer on Escape and has a labelled close button', () => {
    mockInsights = [withTarget];
    const { container } = renderConnect(<Harness initial={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Section card' }));
    expect(container.querySelector('#insight-drawer')).not.toBeNull();
    expect(
      container.querySelector('#insight-drawer [data-action="close"]')?.getAttribute('aria-label')
    ).toBe('connectPage.insights.closeCard');

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(container.querySelector('#insight-drawer')).toBeNull();
  });

  it('draws every category in one grid with a category label on each card', () => {
    mockInsights = [card('a', 'route', 'One'), card('b', 'section_pr', 'Two')];
    const { container } = renderConnect(<Harness initial={null} />);
    expect(container.querySelectorAll('#insight-cards ul')).toHaveLength(1);
    expect(container.querySelectorAll('#insight-cards li [data-role="category"]')).toHaveLength(2);
    expect(container.querySelector('#insight-cards h3.panel-title')).toBeNull();
  });
});
