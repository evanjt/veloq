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
});

describe('chartCsv', () => {
  it('is the header and one CRLF line per row, with a gap empty and a comma quoted', () => {
    const table = chartTable(['Day', 'Load (TSS)'], [0, 1], (i) => [
      `d${i}`,
      i === 0 ? '1,234' : null,
    ]);
    expect(chartCsv(table)).toBe('Day,Load (TSS)\r\nd0,"1,234"\r\nd1,\r\n');
  });

  it('writes a label that a spreadsheet would run as a formula as text, and leaves a signed figure a figure', () => {
    const table = chartTable(['Session', 'Delta (W)'], [0, 1], (i) => [
      i === 0 ? '=HYPERLINK("https://example.test/")' : '-x',
      '-5',
    ]);
    expect(chartCsv(table)).toBe(
      'Session,Delta (W)\r\n"\'=HYPERLINK(""https://example.test/"")",-5\r\n\'-x,-5\r\n'
    );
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
});
