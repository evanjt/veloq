/**
 * Scenario: two strength exercises are named in the compare address with kind=exercises.
 *
 * Expected behaviour: the page shows a swatch per exercise, one line per exercise on each of the
 * two charts, and one table of their sessions interleaved by date with the exercise named on each
 * row; the phone is asked `strength.exercise` once per category and nothing else.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ComparePage } from '../../../web/connect/pages/ComparePage';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

const exercise = (category: number, name: string, sessions: [number, string, number][]) => ({
  weightSymbol: 'kg',
  exerciseCategory: category,
  exerciseName: name,
  sessions: sessions.map(([date, activityId, oneRep]) => ({
    activityId,
    activityName: `Session ${activityId}`,
    date,
    bestSet: { weight: oneRep - 10, repetitions: 5 },
    estimatedOneRepMax: oneRep,
  })),
  records: {},
});

const phone = fakePhone((method, params) => {
  if (method !== 'strength.exercise') return null;
  const category = (params as { exerciseCategory: number }).exerciseCategory;
  if (category === 3) {
    return exercise(3, 'Squat', [
      [200, 'a2', 120],
      [100, 'a1', 110],
    ]);
  }
  if (category === 7) return exercise(7, 'Bench', [[150, 'b1', 90]]);
  return null;
});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(hash: string) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <ComparePage session={null as never} snapshot={null as never} route={parse(hash)} />
      )
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

const all = (root: ReactTestRenderer, test: (node: ReactTestInstance) => boolean) =>
  root.root.findAll(test);

describe('the exercise compare page', () => {
  beforeEach(() => {
    phone.calls.length = 0;
  });

  it('draws a swatch per exercise, one line per exercise on each chart, and the sessions interleaved by date, asking once per exercise', async () => {
    const root = await mount('#/compare?kind=exercises&ids=3,7');

    expect(
      all(root, (node) => node.type === 'li' && node.props['data-compared'] !== undefined)
    ).toHaveLength(2);

    const lines = all(
      root,
      (node) => node.type === 'path' && String(node.props.className).includes('mark-line')
    );
    expect(lines).toHaveLength(4);

    const rows = all(
      root,
      (node) => node.type === 'tr' && node.props['data-row'] !== undefined
    ).map((node) => node.props['data-row'] as string);
    expect(rows).toEqual(['3:a2', '7:b1', '3:a1']);

    const asked = phone
      .callsOf('strength.exercise')
      .map((call) => (call.params as { exerciseCategory: number }).exerciseCategory);
    expect(asked.sort()).toEqual([3, 7]);
    expect(phone.callsOf('strength.exercise')).toHaveLength(2);
  });

  it('asks nothing with fewer than two exercises', async () => {
    await mount('#/compare?kind=exercises&ids=3');
    expect(phone.calls).toHaveLength(0);
  });
});
