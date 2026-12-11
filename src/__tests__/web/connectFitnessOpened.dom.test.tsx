/**
 * @jest-environment jsdom
 *
 * Scenario: an athlete on the fitness page picks an activity on the load scatter, or arrives from an
 * address that already names the activities of a day.
 *
 * Expected behaviour: the opened activity shows beside the page; a day holding several
 * activities lists every one with a link to its page; close clears the choice.
 */

import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';

import { fitnessChoices, fitnessQuery, type FitnessChoices } from '../../../web/connect/dashboard';
import { FitnessPane } from '../../../web/connect/pages/FitnessPane';
import { activityColumns } from '../__shared__/connectActivityColumns';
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
// transform; the load scatter and the opened pane are what these tests drive.
jest.mock('@/shared/charts/curvePath', () => ({
  curveAreaSvg: () => null,
  curveLineSvg: () => null,
}));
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

const dots = [
  dot('a1', 'Lake loop', '2026-03-01T08:00:00'),
  dot('a2', 'Hill repeats', '2026-03-02T07:00:00'),
  dot('a3', 'Evening spin', '2026-03-02T18:30:00'),
];

const screenData = {
  heatmap: [],
  loadDots: [],
  loadTrend: null,
  months: [],
};

const panels = {
  screen: { data: screenData, loading: false, refreshing: false, error: null, retry: () => {} },
  marks: {
    data: activityColumns(dots),
    loading: false,
    refreshing: false,
    error: null,
    retry: () => {},
  },
};

function Harness({ query = [] }: { query?: [string, string][] }) {
  const route = { screen: 'fitness', id: null, query };
  const [choices, setChoices] = useState<FitnessChoices>(fitnessChoices(route));
  return (
    <>
      <output data-testid="address">{JSON.stringify(fitnessQuery(route, choices).query)}</output>
      <FitnessPane panels={panels} choices={choices} onChoose={setChoices} />
    </>
  );
}

const scatter = (container: HTMLElement) =>
  container.querySelector('#panel-marks-dots svg[role="group"]') as SVGSVGElement;

beforeEach(() => {
  window.location.hash = '#/fitness';
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the fitness page opened pane', () => {
  it('shows the activity picked on the load scatter', () => {
    const { container } = renderConnect(<Harness />);
    fireEvent.keyDown(scatter(container), { key: 'ArrowRight' });
    fireEvent.keyDown(scatter(container), { key: 'Enter' });
    const pane = container.querySelector('#detail-pane') as HTMLElement;
    expect(within(pane).getByText('Lake loop')).toBeTruthy();
  });

  it('lists every activity of a day holding several, each linking to its page', () => {
    const { container } = renderConnect(<Harness query={[['open', 'a2,a3']]} />);
    const pane = container.querySelector('#detail-pane') as HTMLElement;
    const hrefs = Array.from(pane.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['#/activity/a2', '#/activity/a3']);
  });

  it('closes the pane and clears the choice from the address', () => {
    const { container } = renderConnect(<Harness query={[['open', 'a1']]} />);
    fireEvent.click(screen.getByText('connectPage.fitness.close'));
    expect(container.querySelector('#detail-pane')).toBeNull();
    expect(screen.getByTestId('address').textContent).not.toContain('open');
  });
});
