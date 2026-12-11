/**
 * @jest-environment jsdom
 *
 * Scenario: the fitness load scatter holds one dot per activity, and an athlete
 * who cannot use a pointer steps to a dot with the arrows.
 *
 * Expected behaviour: Enter on the focused scatter opens the activity under the
 * cursor, and does nothing before the cursor has been placed.
 */

import { fireEvent } from '@testing-library/react';

import { LoadDots } from '../../../web/connect/pages/FitnessPane';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-GB' },
  }),
}));

// The curve helpers load d3 as an ES module, which the dom project does not transform; a scatter draws none.
jest.mock('@/shared/charts/curvePath', () => ({
  curveAreaSvg: () => null,
  curveLineSvg: () => null,
}));

const dot = (activityId: string, name: string, startDateLocal: string, load: number) => ({
  activityId,
  name,
  sportType: 'Ride',
  family: 'ride',
  startDateLocal,
  movingTime: 3600,
  distance: 30000,
  load,
});

const dots = [
  dot('first', 'Lake loop', '2026-03-01T08:00:00', 40),
  dot('second', 'Hill repeats', '2026-03-03T07:00:00', 80),
  dot('third', 'Evening spin', '2026-03-05T18:30:00', 55),
];

function mount(onOpen: (id: string) => void) {
  const { container } = renderConnect(
    <LoadDots dots={dots} trend={null} open={null} onOpen={onOpen} />
  );
  return container.querySelector('svg[role="group"]') as SVGSVGElement;
}

describe('the fitness load scatter from the keyboard', () => {
  it('opens the activity under the cursor on Enter', () => {
    const opened: string[] = [];
    const svg = mount((id) => opened.push(id));
    fireEvent.keyDown(svg, { key: 'ArrowRight' });
    fireEvent.keyDown(svg, { key: 'ArrowRight' });
    fireEvent.keyDown(svg, { key: 'Enter' });
    expect(opened).toEqual(['second']);
  });

  vaultIt('opens nothing before the cursor is placed', () => {
    const opened: string[] = [];
    const svg = mount((id) => opened.push(id));
    fireEvent.keyDown(svg, { key: 'Enter' });
    expect(opened).toEqual([]);
  });
});
