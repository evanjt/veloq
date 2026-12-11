/**
 * @jest-environment jsdom
 *
 * Scenario: the insights page shows its cards as a grid of titled cards, and the page's
 * own strips and record tables are gone: the Fitness figures and the section and route
 * tables are one link away on their own pages.
 *
 * Expected behaviour: a card's title is the control that opens its detail, so one click
 * opens it and no second "Open" button is drawn; the page carries no Today strip, no
 * record tables and no Strength link. A card states its finding once: its kind, the
 * headline, one sentence and one link to the page that owns the finding. The drawer keeps
 * the chart, figures and method, and does not state the finding or its link again.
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
  vaultIt('opens a card on one click on its title, with no Open button', () => {
    const onOpenCard = jest.fn();
    renderConnect(<Cards insights={insights} openCard={null} onOpenCard={onOpenCard} />);

    fireEvent.click(screen.getByRole('button', { name: 'Section two' }));

    expect(onOpenCard).toHaveBeenCalledTimes(1);
    expect(onOpenCard).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull();
  });

  vaultIt('draws the cards in the engine order, whatever their category', () => {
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

  vaultIt('carries no Today strip, no record tables and no Strength link', () => {
    const { container } = page();

    expect(container.querySelector('#insights-today')).toBeNull();
    expect(container.querySelector('#ranked-sections')).toBeNull();
    expect(container.querySelector('#route-records')).toBeNull();
    expect(container.querySelector('#recent-records')).toBeNull();
    expect(container.querySelector('#insights-kinds')).toBeNull();
    expect(container.querySelector('a[href="#/insights?type=strength"]')).toBeNull();
  });

  it('gives a records card a See all link to the recent records list, and a card with no page none', () => {
    mockInsights = [card('r', 'section_pr', 'Records card'), card('t', 'route', 'Route card')];
    const { container } = page();

    const links = [...container.querySelectorAll('#insight-cards a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#/sections?recent=14']);
    expect(links[0]?.textContent).toBe('connectPage.insights.seeAll');
    expect(links[0]?.closest('li')?.getAttribute('data-category')).toBe('section_pr');
    expect(container.querySelector('#insights-links')).toBeNull();
  });
});

describe("a card's face", () => {
  const reply = {
    form: null,
    rankedSections: [],
    routeInsights: [],
    recentPrs: [],
  } as unknown as InsightsReply;

  afterEach(() => {
    mockInsights = [];
  });

  const comparison = {
    id: 'p',
    category: 'period_comparison',
    priority: 2,
    title: '+180% training load',
    subtitle: 'This week 557, same point last week 299',
    line: 'Training load +180% this week, 557 against 299',
    navigationTarget: '/fitness?range=1m',
  } as unknown as Insight;

  const face = (open: string | null = null) =>
    renderConnect(
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={open}
        onOpenCard={() => {}}
        planned={[]}
      />
    );

  vaultIt('states the headline and one sentence, never both the caption and the line', () => {
    mockInsights = [comparison];
    const { container } = face();
    const article = container.querySelector('#insight-cards article') as HTMLElement;

    expect(article.querySelector('h3')?.textContent).toBe('+180% training load');
    expect(article.querySelectorAll('p.sentence')).toHaveLength(1);
    const text = article.textContent ?? '';
    const said = [comparison.subtitle, comparison.line].filter((each) => text.includes(each!));
    expect(said).toHaveLength(1);
  });

  it('carries one link, to the page that owns the finding', () => {
    mockInsights = [comparison];
    const { container } = face();

    const links = [...container.querySelectorAll('#insight-cards article a')];
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('#/fitness?range=last30Days');
  });

  it('sends a section trends finding to the sections ridden most lately', () => {
    mockInsights = [card('t', 'section_trend', '2 faster, 2 slower')];
    const { container } = face();

    const links = [...container.querySelectorAll('#insight-cards article a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#/sections?ssort=last%3Adesc',
    ]);
  });

  it('opens a section finding on its section', () => {
    mockInsights = [
      { ...card('c', 'section_changed', 'Hill changed'), navigationTarget: '/section/s9' },
    ];
    const { container } = face();

    const links = [...container.querySelectorAll('#insight-cards article a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#/section/s9']);
  });

  vaultIt(
    'keeps the drawer to what the face does not say, with no second statement or link',
    () => {
      mockInsights = [comparison];
      const { container } = face('p');
      const drawer = container.querySelector('#insight-drawer') as HTMLElement;
      const page = container.querySelector('#insights-page')?.textContent ?? '';
      const count = (text: string) => page.split(text).length - 1;

      expect(drawer).not.toBeNull();
      expect(drawer.textContent).not.toContain(comparison.line);
      expect(count(comparison.line)).toBe(1);
      expect(count(comparison.subtitle!)).toBe(1);
      expect(drawer.querySelectorAll('a')).toHaveLength(0);
    }
  );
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

  vaultIt('moves focus into the drawer on open and back to the card title on close', () => {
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

  vaultIt('closes the drawer on Escape and has a labelled close button', () => {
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

  vaultIt('draws every category in one grid with a category label on each card', () => {
    mockInsights = [card('a', 'route', 'One'), card('b', 'section_pr', 'Two')];
    const { container } = renderConnect(<Harness initial={null} />);
    expect(container.querySelectorAll('#insight-cards ul')).toHaveLength(1);
    expect(container.querySelectorAll('#insight-cards li [data-role="category"]')).toHaveLength(2);
    expect(container.querySelector('#insight-cards h3.panel-title')).toBeNull();
  });
});
