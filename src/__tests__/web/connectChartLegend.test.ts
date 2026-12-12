import { legendEntries, showsLegend } from '../../../web/connect/charts/legend';

describe('a chart legend', () => {
  const series = [{ name: 'Fitness', colour: '#111' }];
  const bands = [
    { name: 'Optimal', colour: '#0a0' },
    { name: 'Fresh', colour: '#aa0' },
  ];

  it('names the series, the step line and every band', () => {
    const entries = legendEntries({ series, steps: { name: 'Record', colour: '#222' }, bands });
    expect(entries.map((e) => [e.kind, e.name])).toEqual([
      ['series', 'Fitness'],
      ['steps', 'Record'],
      ['band', 'Optimal'],
      ['band', 'Fresh'],
    ]);
  });

  it('is drawn for a lone series with bands, and not for a lone series', () => {
    expect(showsLegend(legendEntries({ series, bands }), false)).toBe(true);
    expect(showsLegend(legendEntries({ series }), false)).toBe(false);
    expect(showsLegend(legendEntries({ series }), true)).toBe(true);
    expect(showsLegend([], true)).toBe(false);
  });
});
