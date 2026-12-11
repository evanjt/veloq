/**
 * @jest-environment jsdom
 *
 * Scenario: every chart of the connect kit carries a More menu that shows its figures as a table,
 * saves them as CSV and zooms, so the figures can be read and taken away.
 *
 * Expected behaviour: a chart of two series over five points shows a table of five rows and a
 * value column for each series, units in the headers; a gap is an empty cell, never a zero; the
 * CSV holds those values under a name for the page and the period; after a zoom the table and the
 * file hold only the zoomed rows and the name says so. Curve, histogram and lanes carry the same
 * menu.
 */

import { fireEvent, screen, within } from '@testing-library/react';

import { Chart } from '../../../web/connect/charts/Chart';
import { Curve } from '../../../web/connect/charts/Curve';
import { Histogram } from '../../../web/connect/charts/Histogram';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { renderConnect } from '../__shared__/connectMantine';

const saved: [string, string, string][] = [];
jest.mock('../../../web/connect/download', () => ({
  saveText: (name: string, mime: string, text: string) => saved.push([name, mime, text]),
  saveBytes: () => {},
}));

beforeEach(() => {
  saved.length = 0;
});

const props = {
  kind: 'line' as const,
  categories: ['d0', 'd1', 'd2', 'd3', 'd4'],
  series: [
    { name: 'Power', unit: 'W', colour: 'red', values: [200, 210, null, 230, 240] },
    { name: 'Heart rate', unit: 'bpm', colour: 'blue', values: [140, 142, 144, 146, 148] },
  ],
  format: (v: number) => `${v}`,
  label: 'Load',
  empty: 'none',
  none: '-',
  xTitle: 'Day',
  exportAs: ['Fitness', 'Last 90 days'],
  width: 640,
  x: { values: [0, 1, 2, 3, 4], kind: 'number' as const },
};

const choose = (key: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^connectPage\.chart\.more/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: key }));
};
const bodyRows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    );

describe('the chart menu', () => {
  it('shows the figures as a row for each x and a column for each series, units in the headers', () => {
    renderConnect(<Chart {...props} />);
    expect(screen.queryByRole('table')).toBeNull();
    choose('connectPage.chart.viewTable');
    expect(screen.queryByRole('group', { name: 'Load' })).toBeNull();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Day',
      'Power (W)',
      'Heart rate (bpm)',
    ]);
    expect(bodyRows()).toEqual([
      ['d0', '200', '140'],
      ['d1', '210', '142'],
      ['d2', '', '144'],
      ['d3', '230', '146'],
      ['d4', '240', '148'],
    ]);
  });

  vaultIt('returns to the drawing from the table', () => {
    renderConnect(<Chart {...props} />);
    choose('connectPage.chart.viewTable');
    choose('connectPage.chart.viewChart');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('group', { name: 'Load' })).not.toBeNull();
  });

  it('saves the figures as CSV with a gap empty, named for the page and the period', () => {
    renderConnect(<Chart {...props} />);
    choose('connectPage.chart.downloadCsv');
    expect(saved).toEqual([
      [
        'fitness-last-90-days.csv',
        'text/csv',
        'Day,Power (W),Heart rate (bpm)\r\nd0,200,140\r\nd1,210,142\r\nd2,,144\r\nd3,230,146\r\nd4,240,148\r\n',
      ],
    ]);
  });

  it('holds only the zoomed rows in the table and the file, and the name says zoomed', () => {
    renderConnect(<Chart {...props} />);
    choose('connectPage.chart.zoomIn');
    choose('connectPage.chart.downloadCsv');
    const [name, , text] = saved[0]!;
    expect(name).toMatch(/^fitness-last-90-days-zoomed-.+\.csv$/);
    const lines = text.trim().split('\r\n');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThan(6);
    choose('connectPage.chart.viewTable');
    expect(bodyRows().length).toBe(lines.length - 1);
  });

  vaultIt('carries the menu on a bar chart, which cannot be zoomed', () => {
    renderConnect(<Chart {...props} kind="bar" />);
    fireEvent.click(screen.getByRole('button', { name: /^connectPage\.chart\.more/ }));
    expect(screen.getByRole('menuitem', { name: 'connectPage.chart.downloadCsv' })).not.toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'connectPage.chart.zoomIn' })).toBeNull();
  });

  vaultIt('gives a curve, a histogram and lanes the same table', () => {
    const { unmount } = renderConnect(
      <Curve
        xs={[1, 10, 100]}
        ys={[300, 250, 200]}
        xTicks={[1, 10, 100]}
        xFormat={(v) => `${v} s`}
        yFormat={(v) => `${v} W`}
        xTitle="Duration"
        yTitle="Power"
        colour="red"
        label="Curve"
        empty="none"
        readout={() => ''}
        width={640}
      />
    );
    choose('connectPage.chart.viewTable');
    expect(bodyRows()).toEqual([
      ['1 s', '300 W'],
      ['10 s', '250 W'],
      ['100 s', '200 W'],
    ]);
    unmount();

    const histogram = renderConnect(
      <Histogram
        binned={[
          { low: 0, high: 10, count: 3 },
          { low: 10, high: 20, count: 0 },
        ]}
        format={(v) => `${v}`}
        count={(n) => `${n}`}
        binText={() => ''}
        xTitle="Power"
        yTitle="Rides"
        colour="red"
        label="Histogram"
        empty="none"
        width={640}
      />
    );
    choose('connectPage.chart.viewTable');
    expect(bodyRows()).toEqual([
      ['0 – 10', '3'],
      ['10 – 20', '0'],
    ]);
    histogram.unmount();

    renderConnect(
      <Lanes
        xs={[0, 1, 2]}
        xKind="number"
        xFormat={(v) => `${v} m`}
        xTitle="Distance"
        lanes={[{ key: 'a', name: 'Power', unit: 'W', colour: 'red', values: [100, NaN, 120] }]}
        label="Lanes"
        none="-"
        width={640}
      />
    );
    choose('connectPage.chart.viewTable');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Distance',
      'Power (W)',
    ]);
    expect(bodyRows()).toEqual([
      ['0 m', '100'],
      ['1 m', ''],
      ['2 m', '120'],
    ]);
  });
});
