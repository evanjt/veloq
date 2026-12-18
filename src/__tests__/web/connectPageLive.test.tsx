/**
 * Scenario: the athlete follows a strength session recorded on the phone from
 * the linked browser.
 *
 * Expected behaviour: the pane shows the set the engine's focus names and the
 * rest left; a tick is the one write the link allows and the pane redraws from
 * what the engine answers next; a new announcement is read again; a refused
 * write shows its reason and changes nothing.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LivePage } from '../../../web/connect/pages/LivePage';
import {
  completeSet,
  liveEdit,
  reopenSet,
  liveNow,
  restRemaining,
  restSeconds,
  typedSet,
  typedValue,
  type LiveAnswer,
} from '../../../web/connect/liveSession';
import { parse, write } from '../../../web/connect/router';
import { pageFor } from '../../../web/connect/pages';
import { Checkbox } from '../../../web/connect/ui';
import { fakePhone } from '../__shared__/connectPhone';

const set = (done: boolean) => ({
  reps: 8,
  weightKg: 40,
  displayWeight: 40,
  durationSecs: null,
  side: null,
  warmUp: false,
  done,
});

function answer(doneCount: number, restEndsAt: number | null): LiveAnswer {
  return {
    weightSymbol: 'kg',
    exerciseVolumes: [doneCount * 320],
    session: {
      id: 's1',
      weightUnit: 'kilogram',
      begun: true,
      startedAt: 1,
      exercises: [
        {
          category: 7,
          name: null,
          labelKey: '',
          displayName: 'Bench press',
          equipment: 'barbell',
          oneSided: false,
          groupNo: null,
          restSecs: 90,
          sets: [set(doneCount > 0), set(doneCount > 1), set(false)],
        },
      ],
      groups: [],
      currentExercise: 0,
      currentSet: doneCount,
      restStartedAt: restEndsAt === null ? null : restEndsAt - 90,
      notes: [],
    },
    focus: {
      phase: restEndsAt === null ? 'set' : 'rest',
      current: {
        exerciseCategory: 7,
        exerciseName: null,
        setNumber: doneCount + 1,
        setCount: 3,
        reps: 8,
        weightKg: 40,
        displayWeight: 40,
        weightUnit: 'kilogram',
        weightStep: 2.5,
        weightDownKg: 37.5,
        weightUpKg: 42.5,
        durationSecs: null,
        warmUp: false,
      },
      previous: null,
      next: null,
      restStartedAt: restEndsAt === null ? null : restEndsAt - 90,
      restSecs: restEndsAt === null ? null : 90,
      restEndsAt,
    },
  } as unknown as LiveAnswer;
}

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function phoneHolding(held: { value: LiveAnswer }, refusal?: string) {
  return fakePhone((method) => {
    if (method === 'strength.liveEdit') {
      if (refusal) throw new Error(refusal);
      held.value = answer(1, 1_000_090);
      return {};
    }
    return held.value;
  });
}

const text = (root: ReactTestRenderer, id: string) =>
  JSON.stringify(root.root.findByProps({ id }).props.children);

const alerts = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'div' && node.props.role === 'alert');

/** The words a rendered node holds, read through its element children. */
const wordsOf = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(wordsOf).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return wordsOf((node as { props: { children?: unknown } }).props.children);
  }
  return '';
};

describe('the live session pane', () => {
  it('shows the set to do and the rest left from the engine focus', async () => {
    const held = { value: answer(1, 1_000_090) };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage nowSeconds={() => 1_000_000} />));
    });
    await settle();
    expect(text(root, 'live-set')).toContain('connectPage.live.setOf');
    expect(root.root.findByProps({ id: 'live-rest' })).toBeTruthy();
    root.unmount();
  });

  vaultIt('says the exercise before and the one after each on a line of its own', async () => {
    const value = answer(1, 1_000_090) as unknown as { focus: object };
    const held = {
      value: {
        ...value,
        focus: {
          ...value.focus,
          previous: { setsDone: 3, setCount: 3 },
          next: { setsDone: 0, setCount: 3 },
        },
      } as unknown as LiveAnswer,
    };
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phoneHolding(held).wrap(<LivePage nowSeconds={() => 1_000_000} />));
    });
    await settle();
    expect(root.root.findAllByProps({ id: 'live-neighbours' })).toHaveLength(0);
    const lines = ['live-previous', 'live-next'].flatMap((id) =>
      root.root.findAll((node) => node.type === 'p' && node.props.id === id)
    );
    expect(lines.map((line) => wordsOf(line.props.children))).toEqual([
      'connectPage.live.previous',
      'connectPage.live.next',
    ]);
    root.unmount();
  });

  it('ticks through the one write and redraws from the engine answer', async () => {
    const held = { value: answer(0, null) };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage nowSeconds={() => 1_000_000} />));
    });
    await settle();
    expect(root.root.findAllByProps({ id: 'live-rest' })).toHaveLength(0);
    await act(async () => {
      root.root.findByProps({ id: 'live-tick' }).props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(0);
    await act(async () => {
      root.root.findByProps({ id: 'live-confirm-ok' }).props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: completeSet(0, 0, 8) } },
    ]);
    expect(root.root.findByProps({ id: 'live-rest' })).toBeTruthy();
    const rows = root.root
      .findByProps({ id: 'live-sets' })
      .findAllByType('tr')
      .filter((row) => row.props['data-row']);
    expect(rows.map((row) => row.props['data-done'])).toEqual([true, false, false]);
    root.unmount();
  });

  it('reads the session again when the phone announces a change', async () => {
    const held = { value: answer(0, null) };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />));
    });
    await settle();
    held.value = answer(2, null);
    await act(async () => {
      phone.queries.changed();
    });
    await settle();
    expect(phone.callsOf('strength.live')).toHaveLength(2);
    const rows = root.root
      .findByProps({ id: 'live-sets' })
      .findAllByType('tr')
      .filter((row) => row.props['data-row']);
    expect(rows.map((row) => row.props['data-done'])).toEqual([true, true, false]);
    root.unmount();
  });

  it('shows why a write was refused and keeps the session as it was', async () => {
    const held = { value: answer(0, null) };
    const phone = phoneHolding(held, 'no strength session is live');
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />));
    });
    await settle();
    await act(async () => {
      root.root.findByProps({ id: 'live-tick' }).props.onClick();
    });
    await act(async () => {
      root.root.findByProps({ id: 'live-confirm-ok' }).props.onClick();
    });
    await settle();
    expect(alerts(root)).toHaveLength(1);
    expect(wordsOf(alerts(root)[0].props.children)).toContain('no strength session is live');
    expect(root.root.findByProps({ id: 'live-set' })).toBeTruthy();
    root.unmount();
  });

  vaultIt('draws the Done action for the current set as the primary action', async () => {
    const held = { value: answer(0, null) };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />));
    });
    await settle();
    expect(root.root.findByProps({ id: 'live-tick' }).props.variant).toBe('primary');
    root.unmount();
  });

  vaultIt('says so when no session is live, and points to the workouts page', async () => {
    const held = { value: { session: null, focus: null } as LiveAnswer };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />));
    });
    await settle();
    expect(root.root.findAllByProps({ id: 'live-current' })).toHaveLength(0);
    const empty = root.root.findAll(
      (node) => node.type === 'div' && node.props['data-kit'] === 'state'
    );
    expect(empty).toHaveLength(1);
    expect(wordsOf(empty[0].props.children)).toContain('connectPage.live.noneDetail');
    const links = root.root.findAll((node) => node.type === 'a');
    expect(links.map((link) => link.props.href)).toEqual([
      write({ screen: 'workouts', id: null, query: [] }),
    ]);
    root.unmount();
  });
});

describe('the live session table', () => {
  const twoExercises = (): LiveAnswer => {
    const base = answer(0, null);
    const second = {
      ...base.session!.exercises[0],
      displayName: 'Row',
      sets: [set(false), set(false)],
    };
    return {
      ...base,
      session: {
        ...base.session!,
        exercises: [base.session!.exercises[0], second],
        currentExercise: 1,
        currentSet: 0,
      },
    } as LiveAnswer;
  };

  async function mount(held: { value: LiveAnswer }) {
    const phone = phoneHolding(held);
    const focused: string[] = [];
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />), {
        createNodeMock: (element) => ({
          focus: () =>
            focused.push(String((element.props as Record<string, unknown>)['aria-label'])),
          select: () => undefined,
          blur: () => undefined,
          removeAttribute: () => undefined,
          setAttribute: () => undefined,
        }),
      });
    });
    await settle();
    return { phone, root, focused };
  }

  vaultIt('lists every set of every exercise in one table', async () => {
    const { root } = await mount({ value: twoExercises() });
    const tables = root.root.findAll((node) => node.type === 'table');
    expect(tables).toHaveLength(1);
    expect(tables[0].props['data-kit']).toBe('table');
    const rows = tables[0].findAllByType('tr').filter((row) => row.props['data-row']);
    expect(rows).toHaveLength(5);
    root.unmount();
  });

  it('sends the typed weight on Enter and moves focus to the next set weight', async () => {
    const { root, phone, focused } = await mount({ value: twoExercises() });
    const weights = root.root.findAll(
      (node) => node.type === 'input' && node.props['data-cell'] === 'weight'
    );
    expect(weights).toHaveLength(5);
    await act(async () => {
      weights[0].props.onKeyDown({
        key: 'Enter',
        preventDefault: () => undefined,
        currentTarget: { value: '45' },
      });
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: typedSet(0, 0, 'weight', 45) } },
    ]);
    expect(focused).toEqual([String(weights[1].props['aria-label'])]);
    root.unmount();
  });

  it('crosses from the last set of one exercise to the first of the next', async () => {
    const { root, focused } = await mount({ value: twoExercises() });
    const weights = root.root.findAll(
      (node) => node.type === 'input' && node.props['data-cell'] === 'weight'
    );
    await act(async () => {
      weights[2].props.onKeyDown({
        key: 'Enter',
        preventDefault: () => undefined,
        currentTarget: { value: '40' },
      });
    });
    expect(focused).toHaveLength(1);
    root.unmount();
  });

  it('does not send on Escape and does not send an unchanged value', async () => {
    const { root, phone } = await mount({ value: twoExercises() });
    const weights = root.root.findAll(
      (node) => node.type === 'input' && node.props['data-cell'] === 'weight'
    );
    const reset = { value: '99' };
    await act(async () => {
      weights[0].props.onKeyDown({
        key: 'Escape',
        preventDefault: () => undefined,
        currentTarget: { ...reset, blur: () => undefined },
      });
      weights[1].props.onKeyDown({
        key: 'Enter',
        preventDefault: () => undefined,
        currentTarget: { value: '40' },
      });
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(0);
    root.unmount();
  });

  vaultIt('names the exercise the session marks live in the current-set panel', async () => {
    const { root } = await mount({ value: twoExercises() });
    expect(text(root, 'live-exercise')).toContain('Row');
    root.unmount();
  });

  vaultIt(
    'holds a checkbox per set, checked where the set is done, and no button in the rows',
    async () => {
      const { root } = await mount({ value: answer(2, null) });
      const table = root.root.findAll((node) => node.type === 'table')[0];
      const boxes = table.findAllByType(Checkbox);
      expect(boxes.map((box) => box.props.checked)).toEqual([true, true, false]);
      expect(boxes.every((box) => box.props['aria-label'])).toBe(true);
      const body = table.findAllByType('tbody')[0];
      expect(body.findAll((node) => node.type === 'button')).toHaveLength(0);
      root.unmount();
    }
  );

  vaultIt(
    'marks the set, reps and weight columns numeric so their figures line up right',
    async () => {
      const { root } = await mount({ value: answer(2, null) });
      const numeric = root.root.findAll(
        (node) => node.type === 'td' && node.props['data-numeric'] === true
      );
      expect(numeric).toHaveLength(3 * 3);
      root.unmount();
    }
  );

  it('completes an open set when its checkbox is ticked', async () => {
    const { root, phone } = await mount({ value: answer(2, null) });
    const boxes = root.root.findAllByType(Checkbox);
    await act(async () => {
      boxes[2].props.onChange(true);
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(0);
    await act(async () => {
      root.root.findByProps({ id: 'live-confirm-ok' }).props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: completeSet(0, 2, 8) } },
    ]);
    root.unmount();
  });

  it('reopens a done set when its checkbox is cleared', async () => {
    const { root, phone } = await mount({ value: answer(2, null) });
    const boxes = root.root.findAllByType(Checkbox);
    await act(async () => {
      boxes[0].props.onChange(false);
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: reopenSet(0, 0) } },
    ]);
    root.unmount();
  });
});

describe('ending a set and resting until the next', () => {
  const mountAt = async (held: { value: LiveAnswer }, now = 1_000_000) => {
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage nowSeconds={() => now} />));
    });
    await settle();
    return { phone, root };
  };

  const restingUp = (): LiveAnswer => {
    const base = answer(1, null) as unknown as { focus: object; session: object };
    return {
      ...base,
      focus: { ...base.focus, phase: 'rest', restStartedAt: 999_900, restSecs: null },
    } as unknown as LiveAnswer;
  };

  it('shows a rest with no end counting up, with Start set and no start-rest button', async () => {
    const { root, phone } = await mountAt({ value: restingUp() });
    expect(root.root.findByProps({ id: 'live-rest' }).props['data-time']).toBe('1:40');
    const labels = root.root
      .findAllByType('button')
      .map((button) => wordsOf(button.props.children));
    expect(labels).toContain('connectPage.live.startSet');
    expect(labels).not.toContain('connectPage.live.startRest');
    await act(async () => {
      root.root.findByProps({ id: 'live-start-set' }).props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: liveEdit('endRest') } },
    ]);
    root.unmount();
  });

  it('sends the count typed into the confirm, once', async () => {
    const { root, phone } = await mountAt({ value: answer(0, null) });
    await act(async () => {
      root.root.findByProps({ id: 'live-tick' }).props.onClick();
    });
    const field = root.root.findByProps({ 'data-cell': 'confirm' });
    expect(field.props.defaultValue).toBe('8');
    await act(async () => {
      field.props.onChange('4');
    });
    await act(async () => {
      root.root.findByProps({ id: 'live-confirm-ok' }).props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: completeSet(0, 0, 4) } },
    ]);
    expect(root.root.findAllByProps({ id: 'live-confirm' })).toHaveLength(0);
    root.unmount();
  });

  it('sends nothing when the confirm is cancelled, and unticking stays one click', async () => {
    const { root, phone } = await mountAt({ value: answer(2, null) });
    await act(async () => {
      root.root.findByProps({ id: 'live-tick' }).props.onClick();
    });
    await act(async () => {
      root.root.findByProps({ id: 'live-confirm-cancel' }).props.onClick();
    });
    expect(root.root.findAllByProps({ id: 'live-confirm' })).toHaveLength(0);
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(0);
    await act(async () => {
      root.root.findAllByType(Checkbox)[0].props.onChange(false);
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: reopenSet(0, 0) } },
    ]);
    root.unmount();
  });

  it('reads rest seconds: left with an end, elapsed without, null outside a rest', () => {
    expect(restSeconds(answer(1, 1_000_090).focus, 1_000_000)).toBe(90);
    expect(restSeconds(restingUp().focus, 1_000_000)).toBe(100);
    expect(restSeconds(restingUp().focus, 999_000)).toBe(0);
    expect(restSeconds(answer(0, null).focus, 1_000_000)).toBeNull();
    expect(restSeconds(null, 1)).toBeNull();
  });
});

describe('the live helpers', () => {
  vaultIt('counts the rest down to zero and not below, and only while resting', () => {
    const resting = answer(1, 1_000_090).focus;
    expect(restRemaining(resting, 1_000_000)).toBe(90);
    expect(restRemaining(resting, 1_000_089.2)).toBe(1);
    expect(restRemaining(resting, 1_000_200)).toBe(0);
    expect(restRemaining(answer(0, null).focus, 1)).toBeNull();
    expect(restRemaining(null, 1)).toBeNull();
  });

  it('reads a typed value: empty clears, a bad one is refused', () => {
    expect(typedValue('')).toBeNull();
    expect(typedValue(' 42.5 ')).toBe(42.5);
    expect(typedValue('-1')).toBeUndefined();
    expect(typedValue('abc')).toBeUndefined();
    expect(typedSet(0, 1, 'weight', 45)).toMatchObject({
      kind: 'setWeightEntered',
      exercise: 0,
      set: 1,
      value: 45,
    });
  });

  vaultIt('names the address under the strength sidebar entry', () => {
    expect(parse('#/live').screen).toBe('live');
    expect(pageFor(parse('#/live')).nav).toBe('strength');
  });
});

describe('the live session named in the top bar', () => {
  vaultIt('names the exercise and the set the focus shows', () => {
    expect(liveNow(answer(1, null))).toEqual({ exercise: 'Bench press', set: 2, of: 3 });
  });

  vaultIt('names no exercise when the session has none on view', () => {
    const base = answer(1, null);
    const between = { ...base, session: { ...base.session!, currentExercise: null } } as LiveAnswer;
    expect(liveNow(between)).toMatchObject({ exercise: null });
  });

  vaultIt('names nothing when the engine answers no session', () => {
    expect(liveNow({ session: null, focus: null } as LiveAnswer)).toBeNull();
    expect(liveNow(undefined)).toBeNull();
  });
});
