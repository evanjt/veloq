/**
 * @jest-environment jsdom
 *
 * Scenario: an athlete on the fitness page's Calendar tab picks a day.
 *
 * Expected behaviour: the opened activity shows beside the tab they are on; a day holding
 * several activities lists every one with a link to its page; close clears the choice.
 */

import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';

import { fitnessChoices, fitnessQuery, type FitnessChoices } from '../../../web/connect/dashboard';
import { FitnessPane } from '../../../web/connect/pages/FitnessPane';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { date?: string }) =>
      options?.date ? `${key} ${options.date}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

// The page's line charts load the chart library's ES modules, which the dom project does not
// transform; the calendar and the opened pane are what these tests drive.
jest.mock('../../../web/connect/charts/Chart', () => ({ Chart: () => null }));
jest.mock('../../../web/connect/charts/Curve', () => ({ Curve: () => null }));
jest.mock('../../../web/connect/charts/Lanes', () => ({ Lanes: () => null }));

const dot = (activityId: string, name: string, startDateLocal: string) => ({
  activityId,
  name,
  sportType: 'Ride',
  family: 'ride',
  startDateLocal,
  movingTime: 3600,
  distance: 30000,
  load: 50,
});

const screenData = {
  heatmap: [
    { date: '2026-03-01', intensity: 2, activityCount: 1 },
    { date: '2026-03-02', intensity: 3, activityCount: 2 },
  ],
  loadDots: [
    dot('a1', 'Lake loop', '2026-03-01T08:00:00'),
    dot('a2', 'Hill repeats', '2026-03-02T07:00:00'),
    dot('a3', 'Evening spin', '2026-03-02T18:30:00'),
  ],
  loadTrend: null,
  months: [],
};

const panels = {
  screen: { data: screenData, loading: false, refreshing: false, error: null, retry: () => {} },
};

function Harness() {
  const route = { screen: 'fitness', id: null, query: [['tab', 'calendar']] as [string, string][] };
  const [choices, setChoices] = useState<FitnessChoices>(fitnessChoices(route));
  return (
    <>
      <output data-testid="address">{JSON.stringify(fitnessQuery(route, choices).query)}</output>
      <FitnessPane
        panels={panels}
        bestEffortDays={0}
        route={route}
        choices={choices}
        onChoose={setChoices}
        onBestPeriod={() => {}}
      />
    </>
  );
}

const dayCell = (container: HTMLElement, index: number) =>
  container.querySelectorAll('rect.day')[index] as SVGRectElement;

beforeEach(() => {
  window.location.hash = '#/fitness?tab=calendar';
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the fitness page opened pane on the calendar tab', () => {
  it('shows the activity of a day holding one', () => {
    const { container } = renderConnect(<Harness />);
    fireEvent.click(dayCell(container, 0));
    const pane = container.querySelector('#detail-pane') as HTMLElement;
    expect(within(pane).getByText('Lake loop')).toBeTruthy();
  });

  it('lists every activity of a day holding several, each linking to its page', () => {
    const { container } = renderConnect(<Harness />);
    fireEvent.click(dayCell(container, 1));
    const pane = container.querySelector('#detail-pane') as HTMLElement;
    const hrefs = Array.from(pane.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['#/activity/a2', '#/activity/a3']);
  });

  it('closes the pane and clears the choice from the address', () => {
    const { container } = renderConnect(<Harness />);
    fireEvent.click(dayCell(container, 0));
    fireEvent.click(screen.getByText('connectPage.fitness.close'));
    expect(container.querySelector('#detail-pane')).toBeNull();
    expect(screen.getByTestId('address').textContent).not.toContain('open');
  });
});
