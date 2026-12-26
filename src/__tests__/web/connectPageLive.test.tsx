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
  restSeconds,
  typedSet,
  typedValue,
  type LiveAnswer,
} from '../../../web/connect/liveSession';
import { Checkbox, TextField } from '../../../web/connect/ui';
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

  it('names a warm-up as a warm-up and numbers the working sets without it', async () => {
    const held = { value: answer(0, null) };
    const live = held.value as unknown as {
      session: { exercises: { sets: Record<string, unknown>[] }[] };
      focus: { current: Record<string, unknown> };
    };
    live.session.exercises[0].sets[0] = { ...live.session.exercises[0].sets[0], warmUp: true };
    live.session.exercises[0].sets[1] = { ...live.session.exercises[0].sets[1], workingNo: 1 };
    live.session.exercises[0].sets[2] = { ...live.session.exercises[0].sets[2], workingNo: 2 };
    live.focus.current = { ...live.focus.current, warmUp: true, setNumber: 1 };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage nowSeconds={() => 1_000_000} />));
    });
    await settle();
    expect(text(root, 'live-set')).toContain('strength.recorder.warmUp');
    expect(text(root, 'live-set')).not.toContain('connectPage.live.setOf');
    const rows = root.root
      .findByProps({ id: 'live-sets' })
      .findAllByType('tr')
      .filter((row) => row.props['data-row']);
    const setCells = rows.map((row) => String(row.findAllByType('td')[1].props.children));
    expect(setCells).toEqual(['strength.recorder.warmUpShort', '1', '2']);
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

  // The kit's text field a cell is drawn with, which carries the cell's handlers and its error.
  const cellOf = (root: ReactTestRenderer, field: 'reps' | 'weight', index: number) =>
    root.root.findAll((node) => node.type === TextField && node.props['data-cell'] === field)[
      index
    ]!;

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

  it('sends a weight typed with a decimal comma when the cell is left', async () => {
    const { root, phone } = await mount({ value: twoExercises() });
    await act(async () => {
      cellOf(root, 'weight', 0).props.onBlur({ currentTarget: { value: '62,5' } });
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toEqual([
      { method: 'strength.liveEdit', params: { edit: typedSet(0, 0, 'weight', 62.5) } },
    ]);
    root.unmount();
  });

  it('marks a weight cell left with text that does not read, and sends nothing for it', async () => {
    const { root, phone } = await mount({ value: twoExercises() });
    await act(async () => {
      cellOf(root, 'weight', 0).props.onBlur({ currentTarget: { value: 'abc' } });
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(0);
    expect(cellOf(root, 'weight', 0).props.error).toBeTruthy();
    await act(async () => {
      cellOf(root, 'weight', 0).props.onBlur({ currentTarget: { value: '62,5' } });
    });
    await settle();
    expect(cellOf(root, 'weight', 0).props.error).toBeFalsy();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(1);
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

  const withReps = (reps: number): LiveAnswer => {
    const base = answer(0, null);
    const first = base.session!.exercises[0];
    return {
      ...base,
      session: {
        ...base.session!,
        exercises: [{ ...first, sets: first.sets.map((each) => ({ ...each, reps })) }],
      },
    } as LiveAnswer;
  };

  const editsOf = (phone: Awaited<ReturnType<typeof mount>>['phone']) =>
    phone.callsOf('strength.liveEdit').map((call) => call.params);

  const enter = (root: ReactTestRenderer, value: string) =>
    act(async () => {
      cellOf(root, 'reps', 0).props.onKeyDown({
        key: 'Enter',
        preventDefault: () => undefined,
        currentTarget: { value },
      });
    });

  it('sends a retyped value after the phone changed the set', async () => {
    const held = { value: withReps(5) };
    const phone = fakePhone((method) => {
      if (method === 'strength.liveEdit') {
        held.value = withReps(8);
        return {};
      }
      return held.value;
    });
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />), {
        createNodeMock: () => ({
          focus: () => undefined,
          select: () => undefined,
          removeAttribute: () => undefined,
          setAttribute: () => undefined,
        }),
      });
    });
    await settle();
    await enter(root, '8');
    await settle();
    held.value = withReps(10);
    await act(async () => {
      phone.queries.changed();
    });
    await settle();
    await enter(root, '8');
    await settle();
    expect(phone.callsOf('strength.liveEdit').map((call) => call.params)).toEqual([
      { edit: typedSet(0, 0, 'reps', 8) },
      { edit: typedSet(0, 0, 'reps', 8) },
    ]);
    root.unmount();
  });

  it('sends the same value again after a refused write, and nothing for an untouched field', async () => {
    const held = { value: withReps(5) };
    const phone = fakePhone((method) => {
      if (method === 'strength.liveEdit') throw new Error('refused');
      return held.value;
    });
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage />), {
        createNodeMock: () => ({
          focus: () => undefined,
          select: () => undefined,
          removeAttribute: () => undefined,
          setAttribute: () => undefined,
        }),
      });
    });
    await settle();
    await enter(root, '8');
    await settle();
    await enter(root, '8');
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(2);
    await act(async () => {
      cellOf(root, 'reps', 1).props.onBlur({ currentTarget: { value: '5' } });
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(2);
    root.unmount();
  });

  it('sends Enter then the blur it causes once', async () => {
    const { root, phone } = await mount({ value: withReps(5) });
    await enter(root, '8');
    await act(async () => {
      cellOf(root, 'reps', 0).props.onBlur({ currentTarget: { value: '8' } });
    });
    await settle();
    expect(phone.callsOf('strength.liveEdit')).toHaveLength(1);
    root.unmount();
  });

  it('shows a timed hold as its time and sends a typed count as seconds', async () => {
    const base = answer(0, null);
    const first = base.session!.exercises[0];
    const timed = {
      ...base,
      session: {
        ...base.session!,
        exercises: [
          { ...first, sets: first.sets.map((each) => ({ ...each, reps: null, durationSecs: 60 })) },
        ],
      },
      focus: {
        ...base.focus!,
        current: { ...base.focus!.current!, reps: null, durationSecs: 60 },
      },
    } as LiveAnswer;
    const { root, phone } = await mount({ value: timed });
    expect(JSON.stringify(root.root.findByProps({ id: 'live-values' }).props.children)).toContain(
      '1:00'
    );
    expect(cellOf(root, 'reps', 0).props.defaultValue).toBe('60');
    await enter(root, '45');
    await settle();
    expect(editsOf(phone)).toEqual([{ edit: typedSet(0, 0, 'duration', 45) }]);
    expect((editsOf(phone)[0] as { edit: { kind: string } }).edit.kind).toBe('setDuration');
    root.unmount();
  });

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

  it('closes the confirm when the phone makes the set done meanwhile', async () => {
    const held = { value: answer(0, null) };
    const phone = phoneHolding(held);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LivePage nowSeconds={() => 1_000_000} />));
    });
    await settle();
    await act(async () => {
      root.root.findByProps({ id: 'live-tick' }).props.onClick();
    });
    expect(root.root.findAllByProps({ id: 'live-confirm' })).not.toHaveLength(0);
    held.value = answer(1, null);
    await act(async () => {
      phone.queries.changed();
    });
    await settle();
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
  it('reads a typed value: empty clears, a bad one is refused', () => {
    expect(typedValue('')).toBeNull();
    expect(typedValue(' 42.5 ')).toBe(42.5);
    expect(typedValue('62,5')).toBe(62.5);
    expect(typedValue('-1')).toBeUndefined();
    expect(typedValue('abc')).toBeUndefined();
    expect(typedSet(0, 1, 'weight', 45)).toMatchObject({
      kind: 'setWeightEntered',
      exercise: 0,
      set: 1,
      value: 45,
    });
  });
});
