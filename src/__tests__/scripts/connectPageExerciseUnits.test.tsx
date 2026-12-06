/**
 * Scenario: a pound athlete opens an exercise page on the desktop, linked to a phone whose engine
 * answers every weight in pounds with the symbol `lb`.
 *
 * Expected behaviour: the best set, the one-rep estimate, the records and the chart read the
 * engine's values with `lb`, and no `kg` appears anywhere on the page.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { dayText, groupedNumber } from '../../../web/connect/format';
import { ExercisePage } from '../../../web/connect/pages/Exercise';
import type { PageProps } from '../../../web/connect/pages/types';
import { parse } from '../../../web/connect/router';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

const demo = demoResults() as unknown as Record<string, unknown>;

const poundDetail = {
  weightSymbol: 'lb',
  exerciseCategory: 7,
  exerciseName: 'Bench press',
  sessions: [
    {
      activityId: 'a2',
      activityName: 'Push day',
      date: 1_700_086_400,
      bestSet: { weight: 164.2, repetitions: 8 },
      estimatedOneRepMax: 208,
    },
    {
      activityId: 'a1',
      activityName: 'Earlier push',
      date: 1_700_000_000,
      bestSet: { weight: 154.3, repetitions: 8 },
      estimatedOneRepMax: 195,
    },
  ],
  records: {
    bestSet: {
      activityId: 'a2',
      activityName: 'Push day',
      date: 1_700_086_400,
      bestSet: { weight: 164.2, repetitions: 8 },
      estimatedOneRepMax: 208,
    },
    oneRepMax: { activityId: 'a2', date: 1_700_086_400, value: 208 },
    bestVolume: { activityId: 'a2', date: 1_700_086_400, value: 4274.4 },
  },
};

const phone = fakePhone((method) => {
  if (method === 'strength.exercise') return poundDetail;
  if (method === 'strength.screen')
    return { ...(demo['strength.screen'] as object), weightSymbol: 'lb' };
  throw new Error(`unexpected read ${method}`);
});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount() {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  const props = {
    route: parse('#/exercise/7'),
    session: undefined,
    snapshot: undefined,
  } as unknown as PageProps;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(phone.wrap(<ExercisePage {...props} />));
  });
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return root;
}

const textOf = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node === null || typeof node !== 'object') return '';
  const children = (node as { children?: unknown[] }).children ?? [];
  return children.map(textOf).join(' ');
};

describe('the exercise page for a pound athlete', () => {
  it('prints the engine’s pound values with lb and never kg', async () => {
    const root = await mount();
    const text = textOf(root.toJSON());
    expect(text).toContain('164.2 lb');
    expect(text).toContain('208 lb');
    expect(text).toContain(`${groupedNumber(4274.4)} lb`);
    expect(text).not.toMatch(/\bkg\b/);
  });

  it('writes each session’s day in the page’s day format and never as an ISO string', async () => {
    const root = await mount();
    const text = textOf(root.toJSON());
    expect(text).toContain(dayText(1_700_086_400));
    expect(text).not.toContain('2023-11-15');
  });
});
