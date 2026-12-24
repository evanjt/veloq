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
import { renderConnect } from '../__shared__/connectMantine';

const saved: [string, string, string][] = [];
jest.mock('../../../web/connect/download', () => ({
  saveText: (name: string, mime: string, text: string) => saved.push([name, mime, text]),
  saveBytes: () => {},
}));

const drawn: Element[] = [];
jest.mock('../../../web/connect/charts/chartImage', () => ({
  chartPng: (svg: Element) => {
    drawn.push(svg);
    return Promise.resolve(new Uint8Array());
  },
}));

beforeEach(() => {
  saved.length = 0;
  drawn.length = 0;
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

  it('saves the chart itself as the image, not the menu icon', () => {
    renderConnect(<Chart {...props} />);
    choose('connectPage.chart.downloadImage');
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.getAttribute('aria-label')).toBe('Load');
  });
});
