/**
 * Scenario: an activity's figures are listed by use, not in the order they were computed.
 * Expected behaviour: load and intensity lead, a figure a shown lane already prints is omitted,
 * at most four rows are listed and energy and conditions follow in the remainder.
 */

import { statListLayout } from '@/features/activity/lib/statListLayout';
import type { StatDetail } from '@/features/activity/components/stats/types';

const stat = (
  kind: NonNullable<StatDetail['kind']>,
  stream?: StatDetail['stream']
): StatDetail => ({
  title: kind,
  value: '1',
  icon: 'circle',
  kind,
  stream,
});

const ride = [
  stat('load'),
  stat('newGround'),
  stat('speed', 'speed'),
  stat('heartrate', 'heartrate'),
  stat('cadence', 'cadence'),
  stat('energy'),
  stat('conditions'),
  stat('power', 'power'),
];

const kinds = (stats: StatDetail[]) => stats.map((s) => s.kind);

describe('statListLayout', () => {
  it('omits the shown lane, lists at most four rows and leaves energy and conditions in more', () => {
    const { rows, more } = statListLayout(ride, ['power']);
    expect(kinds(rows)).not.toContain('power');
    expect(rows.length).toBeLessThanOrEqual(4);
    expect(kinds(rows)[0]).toBe('load');
    expect(kinds(more)).toEqual(expect.arrayContaining(['energy', 'conditions']));
  });

  it('lists average power when no lane is shown', () => {
    const { rows } = statListLayout(ride, []);
    expect(kinds(rows)).toContain('power');
    expect(kinds(rows).indexOf('power')).toBe(1);
  });

  it('leaves more empty for two stats', () => {
    const { rows, more } = statListLayout([stat('load'), stat('power', 'power')], []);
    expect(rows).toHaveLength(2);
    expect(more).toEqual([]);
  });

  it('holds every stat exactly once apart from those a shown lane prints', () => {
    const { rows, more } = statListLayout(ride, ['power', 'heartrate']);
    expect(kinds([...rows, ...more]).sort()).toEqual(
      kinds(ride)
        .filter((k) => k !== 'power' && k !== 'heartrate')
        .sort()
    );
  });
});
