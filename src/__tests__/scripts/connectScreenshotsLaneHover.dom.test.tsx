/**
 * @jest-environment jsdom
 *
 * Scenario: the activity-coloured capture hovers the lane chart so that its crosshair is drawn.
 *
 * Expected behaviour: the element the capture hovers is the chart's own group, labelled as the
 * chart is, not the icon in the chart's More menu that sits before it; a pointer move on it draws
 * the crosshair.
 */

import { fireEvent } from '@testing-library/react';

import { LANE_CHART } from '../../../scripts/connect-screenshots';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { renderConnect } from '../__shared__/connectMantine';

describe('the lane chart the screenshot capture hovers', () => {
  it('is the chart group, and a pointer move on it draws the crosshair', () => {
    const { container } = renderConnect(
      <div id="activity-lanes">
        <Lanes
          xs={[0, 1, 2, 3, 4]}
          xKind="number"
          xFormat={(v) => `${v} m`}
          xTitle="Distance"
          lanes={[
            {
              key: 'a',
              name: 'Power',
              unit: 'W',
              colour: 'red',
              values: [100, 110, 120, 130, 140],
            },
          ]}
          label="Charts"
          none="-"
          width={640}
        />
      </div>
    );
    const group = container.querySelector(LANE_CHART);
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.getAttribute('aria-label')).toBe('Charts');
    fireEvent.pointerMove(group!, { clientX: 320, clientY: 40 });
    expect(container.querySelector('line.crosshair')).not.toBeNull();
  });
});
