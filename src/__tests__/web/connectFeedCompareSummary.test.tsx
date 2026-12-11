/**
 * Scenario: the feed's detail pane holds ten compared activities.
 *
 * Expected behaviour: the pane draws one swatch row per activity with at most three figures and a
 * link to the compare page, and no table.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CompareSummary } from '../../../web/connect/CompareSummary';

const cards = Array.from({ length: 10 }, (_, at) => ({
  id: `a${at}`,
  name: `Ride ${at}`,
  distance: 10_000 + at * 1000,
  movingTime: 1800 + at * 60,
  elevationGain: 100 + at,
  avgHr: 140,
  avgPower: 200,
  trainingLoad: 50,
}));

describe('the feed pane summary of a comparison', () => {
  vaultIt('lists ten activities with at most three figures each, a link and no table', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<CompareSummary cards={cards} details={{}} dropped={[]} />);
    });
    const root = renderer.root;
    expect(root.findAll((node) => node.props.id === 'compare-table')).toHaveLength(0);
    const rows = root.findAll((node) => node.type === 'li' && node.props['data-compared']);
    expect(rows).toHaveLength(10);
    for (const row of rows) {
      expect(
        row.findAll((node) => node.props['data-figure'] !== undefined).length
      ).toBeLessThanOrEqual(3);
    }
    const link = root.findAll(
      (node) => node.type === 'a' && node.props.className === 'compare-open'
    );
    expect(link[0]?.props.href).toContain('#/compare?ids=a0,a1');
  });
});
