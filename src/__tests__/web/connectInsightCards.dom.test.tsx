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

import { InsightsPane } from '../../../web/connect/pages/InsightsPane';
import type { Insight, InsightCategory } from '@/features/insights/types';
import type { InsightsReply } from '../../../web/connect/insights';
import { ReadError } from '../../../web/connect/query';
import { fireEvent } from '@testing-library/react';
import { renderConnect } from '../__shared__/connectMantine';

// The page's card generators and chart primitives load the whole insights graph and the
// chart library's ES modules, which the dom project does not transform. The page's own
// structure is what these suites test, so the data layer and the chart are stood in for.
jest.mock('../../../web/connect/insights', () => ({
  insightsSettings: () => ({ routeMatchingOn: true, isMetric: true }),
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

describe('insights page', () => {
  const reply = {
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
});

describe('the next planned line', () => {
  /**
   * Scenario: the insights bundle has arrived, but the calendar read of the coming fortnight has
   * not answered, or has been refused.
   *
   * Expected behaviour: the line never says nothing is planned until the events have been read.
   * While they are read it is a placeholder; a refusal shows the calendar's notice with a retry
   * (and no retry for a phone too old to answer); only an answer with no workout prints the
   * nothing-planned line.
   */
  const reply = {
    rankedSections: [],
    routeInsights: [],
    recentPrs: [],
  } as unknown as InsightsReply;

  const line = (container: HTMLElement) => container.textContent ?? '';
  const NOTHING_PLANNED = 'connectPage.insights.nothingPlanned';

  it('does not print nothing-planned while the events are still being read', () => {
    const { container } = renderConnect(
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={null}
        onOpenCard={() => {}}
        planned={undefined}
      />
    );

    expect(line(container)).not.toContain(NOTHING_PLANNED);
    expect(container.querySelector('#insights-next-planned')?.textContent).toBe(
      'connectPage.read.loading'
    );
  });

  it('shows the read failure with a retry, not nothing-planned, when the events were refused', () => {
    const onRetryPlanned = jest.fn();
    const { container } = renderConnect(
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={null}
        onOpenCard={() => {}}
        planned={undefined}
        plannedError={new ReadError('failed', 'insights.plannedEvents')}
        onRetryPlanned={onRetryPlanned}
      />
    );

    expect(line(container)).not.toContain(NOTHING_PLANNED);
    const notice = container.querySelector('[data-read-error="failed"]');
    expect(notice).not.toBeNull();
    const retry = [...(notice?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'connectPage.read.retry'
    );
    expect(retry).toBeDefined();
    fireEvent.click(retry as HTMLElement);
    expect(onRetryPlanned).toHaveBeenCalledTimes(1);
  });

  it('shows an unsupported phone its notice with no retry, since a retry cannot succeed', () => {
    const { container } = renderConnect(
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={null}
        onOpenCard={() => {}}
        planned={undefined}
        plannedError={new ReadError('unsupported', 'insights.plannedEvents')}
        onRetryPlanned={() => {}}
      />
    );

    expect(line(container)).not.toContain(NOTHING_PLANNED);
    const notice = container.querySelector('[data-read-error="unsupported"]');
    expect(notice).not.toBeNull();
    expect(notice?.querySelector('button')).toBeNull();
  });

  it('prints nothing-planned once the events have been read and hold no workout', () => {
    const { container } = renderConnect(
      <InsightsPane
        parts={{ data: reply }}
        onRetry={() => {}}
        openCard={null}
        onOpenCard={() => {}}
        planned={[]}
      />
    );

    expect(container.querySelector('#insights-next-planned')?.textContent).toContain(
      NOTHING_PLANNED
    );
  });
});
