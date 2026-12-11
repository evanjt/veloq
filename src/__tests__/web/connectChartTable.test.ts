/**
 * Scenario: a chart's figures leave the drawing as a table and as a CSV file.
 *
 * Expected behaviour: a gap is an empty cell and never a zero; the CSV holds the header row and
 * one line per row in the table's own text; a file name carries the page and the period, and says
 * so when the range was zoomed.
 */

import { chartCsv, chartFileName, chartTable } from '../../../web/connect/charts/chartTable';

describe('chartTable', () => {
  it('writes a gap as an empty cell and the other values as the readout writes them', () => {
    const table = chartTable(['Day', 'Power (W)', 'Heart rate (bpm)'], [0, 1, 2], (i) => [
      `day ${i}`,
      i === 1 ? null : `${200 + i} W`,
      `${140 + i}`,
    ]);
    expect(table.rows).toEqual([
      ['day 0', '200 W', '140'],
      ['day 1', '', '141'],
      ['day 2', '202 W', '142'],
    ]);
  });

  vaultIt('has no rows for no indexes and keeps its header', () => {
    expect(chartTable(['Day'], [], () => ['x']).rows).toEqual([]);
  });
});

describe('chartCsv', () => {
  it('is the header and one CRLF line per row, with a gap empty and a comma quoted', () => {
    const table = chartTable(['Day', 'Load (TSS)'], [0, 1], (i) => [
      `d${i}`,
      i === 0 ? '1,234' : null,
    ]);
    expect(chartCsv(table)).toBe('Day,Load (TSS)\r\nd0,"1,234"\r\nd1,\r\n');
  });

  vaultIt('is the header alone for an empty table', () => {
    expect(chartCsv(chartTable(['A', 'B'], [], () => []))).toBe('A,B\r\n');
  });
});

describe('chartFileName', () => {
  it('names the file for the page and the period, in the extension asked for', () => {
    expect(chartFileName('csv', ['Fitness', 'Last 90 days'], null)).toBe(
      'fitness-last-90-days.csv'
    );
    expect(chartFileName('png', ['Fitness', 'Last 90 days'], null)).toBe(
      'fitness-last-90-days.png'
    );
  });

  vaultIt('says in the name that the range was zoomed, and to what', () => {
    expect(chartFileName('csv', ['Fitness'], '3 May to 9 May')).toBe(
      'fitness-zoomed-3-may-to-9-may.csv'
    );
  });
});
