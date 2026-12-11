/**
 * Scenario: two strength exercises are named in the compare address with kind=exercises.
 *
 * Expected behaviour: the page shows a swatch per exercise, one line per exercise on the chart of
 * the figure the switch names, and one table of their sessions interleaved by date with the
 * exercise named on each row; the phone is asked `strength.exercise` once per category.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ComparePage } from '../../../web/connect/pages/ComparePage';
import * as router from '../../../web/connect/router';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { textContent } from '../__shared__/connectKit';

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
    volume: oneRep * 20,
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

  it('draws a swatch per exercise, one line per exercise on the chart, and the sessions interleaved by date, asking once per exercise', async () => {
    const root = await mount('#/compare?kind=exercises&ids=3,7');

    expect(
      all(root, (node) => node.type === 'li' && node.props['data-compared'] !== undefined)
    ).toHaveLength(2);

    const lines = all(
      root,
      (node) => node.type === 'path' && String(node.props.className).includes('mark-line')
    );
    expect(lines).toHaveLength(2);

    const [sessions] = all(
      root,
      (node) => node.type === 'table' && node.props.id === 'exercise-compare-sessions'
    );
    const rows = sessions!
      .findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined)
      .map((node) => node.props['data-row'] as string);
    expect(rows).toEqual(['3:a2', '7:b1', '3:a1']);

    const asked = phone
      .callsOf('strength.exercise')
      .map((call) => (call.params as { exerciseCategory: number }).exerciseCategory);
    expect(asked.sort()).toEqual([3, 7]);
    expect(phone.callsOf('strength.exercise')).toHaveLength(2);
  });

  vaultIt(
    'names the figures in its switch without a unit, the unit staying on the chart',
    async () => {
      const root = await mount('#/compare?kind=exercises&ids=3,7');
      const group = all(
        root,
        (node) => node.props.role === 'radiogroup' && node.props.id === 'compare-metric'
      );
      expect(group).toHaveLength(1);
      const segments = group[0]!
        .findAll((node) => node.type === 'button' && node.props.role === 'radio')
        .map((node) => textContent(node));
      expect(segments).toEqual([
        'connectPage.strength.colOneRepMax',
        'connectPage.strength.colBestSet',
        'connectPage.compare.volume',
      ]);
    }
  );

  vaultIt(
    'offers the GPX and FIT of the compared sessions from an Export menu beside the legend',
    async () => {
      const root = await mount('#/compare?kind=exercises&ids=3,7');
      const trigger = all(
        root,
        (node) =>
          node.type === 'button' &&
          node.props['aria-haspopup'] === 'menu' &&
          textContent(node) === 'connectPage.compare.export'
      );
      expect(trigger).toHaveLength(1);
      await act(async () => trigger[0]!.props.onClick());
      const items = all(
        root,
        (node) => node.type === 'button' && node.props.role === 'menuitem'
      ).map((node) => textContent(node));
      expect(items).toEqual(['connectPage.export.bulkGpx', 'connectPage.export.bulkFit']);
    }
  );

  it('offers one-rep max, best set and volume on one chart, and redraws the lines for the chosen metric', async () => {
    const replace = jest.spyOn(router, 'replaceRoute').mockImplementation(() => undefined);
    const root = await mount('#/compare?kind=exercises&ids=3,7');
    const charts = () => all(root, (node) => node.type === 'svg' && node.props.role === 'group');
    const lines = () =>
      all(
        root,
        (node) => node.type === 'path' && String(node.props.className).includes('mark-line')
      ).map((node) => node.props.d as string);
    const radios = () => all(root, (node) => node.type === 'button' && node.props.role === 'radio');

    expect(charts()).toHaveLength(1);
    expect(radios().map((node) => node.props['aria-checked'])).toEqual([true, false, false]);
    expect(radios()).toHaveLength(3);
    const oneRep = lines();

    await act(async () => {
      radios()[2]?.props.onClick();
    });
    const written = replace.mock.calls[0]?.[0];
    replace.mockRestore();
    expect(written && router.queryValue(written, 'metric')).toBe('volume');
    await act(async () => {
      root.update(
        phone.wrap(
          <ComparePage session={null as never} snapshot={null as never} route={written!} />
        )
      );
    });
    expect(radios().map((node) => node.props['aria-checked'])).toEqual([false, false, true]);
    expect(charts()).toHaveLength(1);
    expect(lines()).toHaveLength(2);
    expect(lines()).not.toEqual(oneRep);
  });

  vaultIt('asks nothing with fewer than two exercises', async () => {
    await mount('#/compare?kind=exercises&ids=3');
    expect(phone.calls).toHaveLength(0);
  });
});
