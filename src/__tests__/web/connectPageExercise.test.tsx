/**
 * Scenario: the page of one strength exercise with sessions on the phone.
 *
 * Expected behaviour: it opens with the shared detail header, whose More menu holds a Compare
 * item addressed to the exercise compare view; the name stays in the top bar and is not repeated
 * as a card title.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ExercisePage } from '../../../web/connect/pages/Exercise';
import { parse } from '../../../web/connect/router';
import { textContent } from '../__shared__/connectKit';
import { fakePhone } from '../__shared__/connectPhone';

const SESSION = {
  activityId: 'a1',
  activityName: 'Session one',
  date: 100,
  bestSet: { weight: 40, repetitions: 5 },
  estimatedOneRepMax: 50,
};

const phoneWith = (records: object) =>
  fakePhone((method) => {
    if (method === 'strength.exercise')
      return {
        weightSymbol: 'kg',
        exerciseCategory: 3,
        exerciseName: 'Goblet press',
        sessions: [SESSION],
        records,
      };
    return null;
  });

const phone = phoneWith({});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(held = phone) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      held.wrap(
        <ExercisePage
          session={null as never}
          snapshot={null as never}
          route={parse('#/exercise/3')}
        />
      )
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

describe('the exercise page', () => {
  vaultIt(
    'has the detail header with a Compare item in More, and no card repeating the name',
    async () => {
      const root = await mount();
      const header = root.root.findAll((node) => node.props['data-kit'] === 'detail-header');
      expect(header.length).toBeGreaterThan(0);
      const more = root.root.findAll(
        (node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu'
      )[0]!;
      await act(async () => more.props.onClick());
      const item = root.root.findAll(
        (node) => node.props.role === 'menuitem' && textContent(node) === 'connectPage.compare.open'
      )[0]!;
      expect(item.props.href).toBe('#/compare?kind=exercises&ids=3');
      const titles = root.root
        .findAll((node) => node.type === 'h2' || node.type === 'h3')
        .map((node) => textContent(node));
      expect(titles).not.toContain('Goblet press');
      root.unmount();
    }
  );

  vaultIt(
    'states each record once, as a tile of the records strip, and not in the facts line',
    async () => {
      const root = await mount(
        phoneWith({
          bestSet: SESSION,
          oneRepMax: { value: 50, activityId: 'a1', date: 100 },
          bestVolume: { value: 200, activityId: 'a1', date: 100 },
        })
      );
      const strip = root.root.findByProps({ id: 'exercise-records', 'data-kit': 'stat-strip' });
      const labels = strip
        .findAll((node) => node.props['data-kit'] === 'stat-label')
        .map((node) => textContent(node));
      expect(labels).toEqual([
        'strength.bestSet',
        'strength.estimatedOneRepMax',
        'strength.bestVolume',
      ]);
      const facts = root.root
        .findAll((node) => node.props['data-kit'] === 'detail-header')
        .map((node) => textContent(node))
        .join(' ');
      expect(facts).not.toContain('strength.bestSet');
      root.unmount();
    }
  );
});
