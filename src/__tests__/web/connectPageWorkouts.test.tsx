/**
 * Scenario: an athlete builds a strength workout in the linked browser: adds
 * exercises from the picker, edits their sets, copies sets from another
 * session and saves.
 *
 * Expected behaviour: the picker lists the rows the engine's read answered, in
 * its order; an added exercise carries the sets the engine gave for its last
 * time; saving sends the draft as the one write the link allows for it; the
 * address names the workout being edited.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { pageFor } from '../../../web/connect/pages';
import * as router from '../../../web/connect/router';
import { parse, write } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { Button, LinkButton, Menu, ToastProvider } from '../../../web/connect/ui';
import { BodyFigure } from '../../../web/connect/BodyFigure';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import {
  blankDraft,
  canSave,
  missingFields,
  editedSet,
  fromGroup,
  isChanged,
  leavesWorkout,
  movedExercise,
  reorderStep,
  openingPicker,
  pickerAsk,
  restoreAsk,
  restoredExercise,
  saveAsk,
  setsOfSame,
  toggledEquipment,
  typedNumber,
  withExercise,
  withoutExercise,
  withoutSet,
  withSet,
  withSetsFrom,
  type DraftSet,
} from '../../../web/connect/workoutBuilder';
import { createWithKit as create, textContent } from '../__shared__/connectKit';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));

const SET = (reps: number, weight: number): DraftSet => ({
  reps,
  weight,
  durationSecs: null,
  side: null,
  warmUp: false,
});

describe('restoring a deleted workout', () => {
  it('asks for the workout back under its id, with its content and the times its row had', () => {
    const row = {
      id: 'saved-3',
      name: 'Pull',
      exerciseCount: 1,
      setCount: 1,
      lastUsedAt: 1_800_000_500,
      createdAt: 1_800_000_000,
    };
    const exercises = [{ category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] }];
    expect(
      restoreAsk(row, {
        id: 'saved-3',
        name: 'Pull',
        exercises,
        groups: [{ groupNo: 1, restSecs: 90 }],
      })
    ).toEqual({
      id: 'saved-3',
      name: 'Pull',
      exercises,
      groups: [{ groupNo: 1, restSecs: 90 }],
      createdAt: 1_800_000_000,
      lastUsedAt: 1_800_000_500,
    });
  });
});

describe('the draft', () => {
  it('adds an exercise with the sets the engine gave, or one blank set', () => {
    const given = withExercise(blankDraft(), 0, 1, [SET(8, 40), SET(6, 45)]);
    expect(given.exercises[0].sets).toEqual([SET(8, 40), SET(6, 45)]);
    const fresh = withExercise(blankDraft(), 7, null, []);
    expect(fresh.exercises[0].sets).toHaveLength(1);
    expect(fresh.exercises[0].sets[0].reps).toBeNull();
  });

  it('adds a set as a copy of the last, and keeps the last set when removing', () => {
    const one = withExercise(blankDraft(), 0, 1, [SET(8, 40)]);
    const two = withSet(one, 0);
    expect(two.exercises[0].sets).toEqual([SET(8, 40), SET(8, 40)]);
    expect(withoutSet(withoutSet(two, 0, 1), 0, 0).exercises[0].sets).toEqual([SET(8, 40)]);
  });

  it('edits one value of one set and leaves the others', () => {
    const draft = withExercise(blankDraft(), 0, 1, [SET(8, 40), SET(8, 40)]);
    const edited = editedSet(draft, 0, 1, 'weight', 42.5);
    expect(edited.exercises[0].sets.map((set) => set.weight)).toEqual([40, 42.5]);
    expect(editedSet(draft, 3, 0, 'reps', 1)).toBe(draft);
  });

  it('moves an exercise by one place and not past either end', () => {
    const draft = withExercise(withExercise(blankDraft(), 0, 1, []), 7, 2, []);
    expect(movedExercise(draft, 1, -1).exercises.map((e) => e.category)).toEqual([7, 0]);
    expect(movedExercise(draft, 0, -1)).toBe(draft);
    expect(movedExercise(draft, 1, 1)).toBe(draft);
  });

  vaultIt('reads Alt with an arrow as a move of the focused card, and nothing else', () => {
    expect(reorderStep({ key: 'ArrowUp', altKey: true })).toBe(-1);
    expect(reorderStep({ key: 'ArrowDown', altKey: true })).toBe(1);
    expect(reorderStep({ key: 'ArrowDown', altKey: false })).toBeNull();
    expect(reorderStep({ key: 'Enter', altKey: true })).toBeNull();
  });

  it('is changed once it differs from what it started as, and not after the change is undone', () => {
    const base = withExercise(blankDraft(), 0, 1, [SET(8, 40)]);
    expect(isChanged(base, base)).toBe(false);
    expect(isChanged(blankDraft(), blankDraft())).toBe(false);
    expect(isChanged(editedSet(base, 0, 0, 'reps', 9), base)).toBe(true);
    expect(isChanged(editedSet(editedSet(base, 0, 0, 'reps', 9), 0, 0, 'reps', 8), base)).toBe(
      false
    );
    expect(isChanged({ ...base, name: 'Push' }, base)).toBe(true);
  });

  it('leaves the workout when the screen or the workout changes, not when only the filter does', () => {
    const open = { screen: 'workout', id: 'a', query: [] as [string, string][] };
    expect(leavesWorkout(open, { ...open, query: [['q', 'press']] })).toBe(false);
    expect(leavesWorkout(open, { ...open, id: 'b' })).toBe(true);
    expect(leavesWorkout(open, { screen: 'workouts', id: null, query: [] })).toBe(true);
    expect(leavesWorkout(open, { screen: 'activities', id: null, query: [] })).toBe(true);
  });

  it('drops a group once the exercises in it are removed', () => {
    const base = withExercise(blankDraft(), 0, 1, []);
    const grouped = {
      ...base,
      exercises: [{ ...base.exercises[0], groupNo: 1 }],
      groups: [{ groupNo: 1, restSecs: 90 }],
    };
    expect(withoutExercise(grouped, 0).groups).toEqual([]);
  });

  it('copies sets from the same exercise of another session, and nothing for a different one', () => {
    const draft = withExercise(blankDraft(), 0, 1, [SET(5, 20)]);
    const source = [
      { category: 7, name: null, groupNo: null, restSecs: null, sets: [SET(10, 10)] },
      { category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60), SET(8, 60)] },
    ];
    const copied = setsOfSame(source, draft.exercises[0]);
    expect(withSetsFrom(draft, 0, copied).exercises[0].sets).toEqual([SET(8, 60), SET(8, 60)]);
    expect(setsOfSame(source, { ...draft.exercises[0], name: 9 })).toEqual([]);
    expect(withSetsFrom(draft, 0, [])).toBe(draft);
  });

  it('starts from a recent group with the sets read for it', () => {
    const draft = fromGroup({
      signature: '0.1',
      times: 3,
      lastDone: 1,
      latestActivityId: 'a1',
      muscles: [],
      equipment: [],
      exercises: [{ category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] }],
    });
    expect(draft.id).toBeNull();
    expect(draft.exercises[0].sets).toEqual([SET(8, 60)]);
  });

  it('saves only with a name and an exercise, and sends the name trimmed', () => {
    const draft = withExercise(blankDraft(), 0, 1, []);
    expect(canSave(draft)).toBe(false);
    expect(canSave({ ...blankDraft(), name: 'Push' })).toBe(false);
    const named = { ...draft, name: '  Push ' };
    expect(canSave(named)).toBe(true);
    expect(saveAsk(named).name).toBe('Push');
    expect(saveAsk({ ...named, id: 'saved-1' }).id).toBe('saved-1');
  });

  vaultIt('names each missing field of an unsaveable draft, and none for a saveable one', () => {
    expect(missingFields(blankDraft())).toEqual(['name', 'exercises']);
    expect(missingFields({ ...blankDraft(), name: '   ' })).toEqual(['name', 'exercises']);
    expect(missingFields({ ...blankDraft(), name: 'Push' })).toEqual(['exercises']);
    const exercised = withExercise(blankDraft(), 0, 1, []);
    expect(missingFields(exercised)).toEqual(['name']);
    expect(missingFields({ ...exercised, name: 'Push' })).toEqual([]);
  });

  it('reads a typed number: empty clears, a bad one is refused', () => {
    expect(typedNumber('')).toBeNull();
    expect(typedNumber('42.5')).toBe(42.5);
    expect(typedNumber('-1')).toBeUndefined();
    expect(typedNumber('abc')).toBeUndefined();
  });
});

describe('the picker ask', () => {
  it('names the filters, the query and the exercise the draft ends with', () => {
    const draft = withExercise(blankDraft(), 0, 1, []);
    const picker = toggledEquipment({ ...openingPicker(), query: 'press' }, 'barbell');
    expect(pickerAsk(picker, draft, 100)).toEqual({
      equipment: ['barbell'],
      region: null,
      muscle: null,
      query: 'press',
      afterCategory: 0,
      afterName: 1,
      nowWallSeconds: 100,
    });
    expect(toggledEquipment(picker, 'barbell').equipment).toEqual([]);
    expect(pickerAsk(openingPicker(), blankDraft(), 1).afterCategory).toBeNull();
  });
});

describe('the address', () => {
  vaultIt('names a new workout and an edited one, both under the workouts sidebar entry', () => {
    expect(parse(write({ screen: 'workouts', id: null, query: [] }))).toEqual({
      screen: 'workouts',
      id: null,
      query: [],
    });
    expect(parse('#/workout/saved-1')).toEqual({ screen: 'workout', id: 'saved-1', query: [] });
    expect(pageFor(parse('#/workout/saved-1')).nav).toBe('workouts');
    expect(pageFor(parse('#/workouts')).nav).toBe('workouts');
    expect(parse('#/workout').screen).toBe('notfound');
  });
});

const ROWS = [
  {
    category: 0,
    name: 1,
    labelKey: 'a',
    displayName: 'Bench press',
    equipment: 'barbell',
    lastDoneDays: 3,
    usuallyNext: false,
  },
  {
    category: 0,
    name: 2,
    labelKey: 'b',
    displayName: 'Incline press',
    equipment: 'dumbbell',
    lastDoneDays: null,
    usuallyNext: false,
  },
];

function fakeSession() {
  return fakePhone((method: string, params: unknown) => {
    if (method === 'strength.picker') {
      const asked = params as { query: string };
      return {
        rows: asked.query === 'zzz' ? [] : ROWS,
        equipment: ['barbell', 'dumbbell'],
        muscles: [],
      };
    }
    if (method === 'strength.workouts') return { workouts: [] };
    if (method === 'strength.groups') return { groups: [] };
    if (method === 'strength.lastTime') {
      return { lastTime: { daysAgo: 3, sets: [SET(8, 60), SET(8, 60)] } };
    }
    if (method === 'strength.saveWorkout') return { id: 'saved-9' };
    throw new Error(`unexpected read ${method}`);
  });
}

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const pickerRows = (root: ReactTestRenderer) =>
  root.root.findAll(
    (node) =>
      node.type === 'tr' &&
      typeof node.props.id === 'string' &&
      node.props.id.startsWith('workout-picker-row-')
  );

const buttonsOf = (root: ReactTestRenderer) => root.root.findAllByType(Button);

describe('the builder page', () => {
  it('lists the picker rows as the engine answered them, with how long ago each was done', async () => {
    const phone = fakeSession();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
      );
    });
    await settle();
    const names = pickerRows(root).map((row) => row.findAllByType('td')[0].props.children);
    expect(names).toEqual(['Bench press', 'Incline press']);
    root.unmount();
  });

  vaultIt('names each remove-set button for its set and exercise', async () => {
    const phone = fakeSession();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
      );
    });
    await settle();
    await act(async () => {
      pickerRows(root)[0].props.onClick({});
    });
    await settle();
    const names = buttonsOf(root)
      .map((button) => button.props['aria-label'])
      .filter((name) => typeof name === 'string' && name.includes('removeSetOf'));
    expect(names.length).toBeGreaterThan(0);
    root.unmount();
  });

  it('adds an exercise with its last-time sets and saves the draft through the write', async () => {
    const phone = fakeSession();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
      );
    });
    await settle();
    await act(async () => {
      pickerRows(root)[0].props.onClick({});
    });
    await settle();
    expect(phone.callsOf('strength.lastTime')).toEqual([
      {
        method: 'strength.lastTime',
        params: { category: 0, name: 1, nowWallSeconds: expect.any(Number) },
      },
    ]);
    const sets = root.root
      .findByProps({ id: 'workout-exercises' })
      .findAllByType('tr')
      .filter((row) => row.findAllByType('td').length > 1);
    expect(sets).toHaveLength(2);

    await act(async () => {
      root.root
        .findAll((node) => node.type === 'input' && node.props.id === 'workout-name')[0]
        .props.onChange({ currentTarget: { value: 'Push' } });
    });
    const save = buttonsOf(root).find(
      (button) => button.props.children === 'connectPage.workouts.save'
    );
    expect(save?.props.disabled).toBe(false);
    await act(async () => {
      save?.props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.saveWorkout')).toEqual([
      {
        method: 'strength.saveWorkout',
        params: {
          id: null,
          name: 'Push',
          exercises: [
            {
              category: 0,
              name: 1,
              groupNo: null,
              restSecs: null,
              sets: [SET(8, 60), SET(8, 60)],
            },
          ],
          groups: [],
        },
      },
    ]);
    root.unmount();
  });
});

describe('saving an unsaveable draft on the page', () => {
  vaultIt(
    'keeps Save enabled, and a click names each missing field and writes nothing',
    async () => {
      const phone = fakeSession();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
        );
      });
      await settle();
      const save = () =>
        buttonsOf(root).find((button) => button.props.children === 'connectPage.workouts.save');
      expect(save()?.props.disabled).toBe(false);
      expect(root.root.findAllByProps({ id: 'workout-missing' })).toHaveLength(0);
      await act(async () => {
        save()?.props.onClick();
      });
      await settle();
      const alert = root.root.findByProps({ id: 'workout-missing' });
      expect(alert.props.tone).toBe('error');
      const text = JSON.stringify(root.toJSON());
      expect(text).toContain('connectPage.workouts.missingName');
      expect(text).toContain('connectPage.workouts.missingExercises');
      expect(phone.callsOf('strength.saveWorkout')).toEqual([]);
      root.unmount();
    }
  );
});

describe('reordering on the page', () => {
  vaultIt(
    'moves the focused card down on Alt+Down and offers icon buttons for the same move',
    async () => {
      const phone = fakeSession();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
        );
      });
      await settle();
      for (const row of [0, 1]) {
        await act(async () => {
          pickerRows(root)[row].props.onClick({});
        });
        await settle();
      }
      const cards = () => root.root.findAll((node) => node.props.className === 'workout-exercise');
      const titles = () => cards().map((card) => card.findAllByType('h3')[0].props.children);
      const before = titles();
      expect(before).toHaveLength(2);
      expect(cards()[0].props.tabIndex).toBe(0);
      const focused: string[] = [];
      (document as unknown as { getElementById: (id: string) => unknown }).getElementById = (
        id
      ) => ({
        focus: () => focused.push(id),
      });
      const preventDefault = jest.fn();
      await act(async () => {
        cards()[0].props.onKeyDown({ key: 'ArrowDown', altKey: true, preventDefault });
      });
      expect(preventDefault).toHaveBeenCalled();
      expect(titles()).toEqual([before[1], before[0]]);
      expect(focused).toEqual(['workout-card-1']);
      const handles = root.root.findAll(
        (node) => node.props['aria-label'] === 'connectPage.workouts.dragHandle'
      );
      expect(handles.length).toBeGreaterThan(0);
      root.unmount();
    }
  );
});

describe('deleting saved workouts', () => {
  const row = {
    id: 'saved-3',
    name: 'Pull',
    exerciseCount: 1,
    setCount: 2,
    lastUsedAt: null,
    createdAt: 1_800_000_000,
  };
  const held = {
    id: 'saved-3',
    name: 'Pull',
    exercises: [{ category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] }],
    groups: [],
  };

  // The confirm dialog reads the focused element when it opens; the test runner has no DOM.
  const globals = globalThis as { document?: unknown };
  const originalDocument = globals.document;
  beforeAll(() => {
    globals.document = { activeElement: null };
  });
  afterAll(() => {
    globals.document = originalDocument;
  });

  const rows = ['saved-1', 'saved-2', 'saved-3'].map((id, at) => ({
    ...row,
    id,
    name: `Pull ${at + 1}`,
    createdAt: 1_800_000_000 + at,
  }));

  /** Accepts every write but the delete numbered `refuseDelete` (from one), which the phone locks. */
  function phoneWithRows(refuseDelete: number | null = null) {
    let deletes = 0;
    return fakePhone((method: string, params: object) => {
      if (method === 'strength.workouts') return { workouts: rows };
      if (method === 'strength.workout') {
        return { workout: { ...held, id: (params as { id: string }).id } };
      }
      if (method === 'strength.groups') return { groups: [] };
      if (method === 'strength.picker') return { rows: [], equipment: [], muscles: [] };
      if (method === 'strength.deleteWorkout') {
        deletes += 1;
        if (deletes === refuseDelete) throw new Error('phone locked');
        return { ok: true };
      }
      if (method === 'strength.restoreWorkout') return { ok: true };
      throw new Error(`unexpected read ${method}`);
    });
  }

  async function deleteAll(phone: ReturnType<typeof phoneWithRows>) {
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        <ToastProvider dismissLabel="dismiss">
          {phone.wrap(<WorkoutsPage route={{ screen: 'workouts', id: null, query: [] }} />)}
        </ToastProvider>
      );
    });
    await settle();
    await act(async () => {
      root.root.findByProps({ tableId: 'workouts-saved' }).props.bulkActions[0].run(rows);
    });
    await act(async () => {
      root.root.findByProps({ confirmLabel: 'connectPage.workouts.delete' }).props.onConfirm();
    });
    await settle();
    const toasts = root.root.findAll(
      (node) => node.type === 'div' && node.props['data-kit'] === 'toast'
    );
    const undoButton = root.root.findAll(
      (node) =>
        node.type === 'button' &&
        node.findAll((inner) => inner.children.includes('connectPage.workouts.undo')).length > 0
    )[0];
    // The toast leads with a decorative mark, so the message is the first span the page reads.
    const message = toasts[0]
      ?.findAll((node) => node.type === 'span' && node.props['aria-hidden'] !== 'true')[0]
      ?.children.join('');
    const undo = async () => {
      await act(async () => {
        undoButton?.props.onClick();
      });
      await settle();
    };
    return { root, toasts, message, undoButton, undo };
  }

  const restores = (
    phone: ReturnType<typeof phoneWithRows>,
    from: readonly (typeof rows)[number][]
  ) =>
    from.map((workout) => ({
      method: 'strength.restoreWorkout',
      params: { ...held, id: workout.id, createdAt: workout.createdAt, lastUsedAt: null },
    }));

  it('deletes the selection as one edit with one toast, and one undo restores every workout', async () => {
    const phone = phoneWithRows();
    const { root, toasts, message, undo } = await deleteAll(phone);
    expect(phone.callsOf('strength.deleteWorkout').map((call) => call.params)).toEqual(
      rows.map(({ id }) => ({ id }))
    );
    expect(toasts).toHaveLength(1);
    expect(message).toBe('connectPage.workouts.deleted');
    await undo();
    expect(phone.callsOf('strength.restoreWorkout')).toEqual(restores(phone, rows));
    root.unmount();
  });

  it('reads every workout before the first delete, because a delete leaves nothing to restore from', async () => {
    const phone = phoneWithRows();
    const { root } = await deleteAll(phone);
    const order = phone.calls.map((call) => call.method);
    const firstDelete = order.indexOf('strength.deleteWorkout');
    expect(
      order.slice(0, firstDelete).filter((method) => method === 'strength.workout')
    ).toHaveLength(rows.length);
    root.unmount();
  });

  it('stops at a refused delete, names the refusal and restores only the workouts already deleted', async () => {
    const phone = phoneWithRows(2);
    const { root, toasts, message, undo } = await deleteAll(phone);
    expect(phone.callsOf('strength.deleteWorkout')).toHaveLength(2);
    expect(toasts).toHaveLength(1);
    expect(message).toBe('connectPage.notice.phoneLocked');
    await undo();
    expect(phone.callsOf('strength.restoreWorkout')).toEqual(restores(phone, rows.slice(0, 1)));
    root.unmount();
  });

  it('offers no undo when the first delete is refused', async () => {
    const phone = phoneWithRows(1);
    const { root, toasts, undoButton } = await deleteAll(phone);
    expect(phone.callsOf('strength.deleteWorkout')).toHaveLength(1);
    expect(toasts).toHaveLength(0);
    expect(undoButton).toBeUndefined();
    expect(root.root.findByProps({ title: 'connectPage.notice.phoneLocked' })).toBeTruthy();
    expect(phone.callsOf('strength.restoreWorkout')).toEqual([]);
    root.unmount();
  });
});

describe('the column headers of the workouts page', () => {
  /** The header text a sighted reader sees: a header the page hides for its label reads as blank. */
  const headersOf = (root: ReactTestRenderer) =>
    root.root
      .findAll((node) => node.type === 'th')
      .map((node) =>
        node.findAll((child) => child.props['data-kit'] === 'visually-hidden').length > 0
          ? ''
          : textContent(node)
      );

  vaultIt('names the picker’s button column and the recent sessions’ button column', async () => {
    const phone = fakePhone((method: string) => {
      if (method === 'strength.picker') return { rows: ROWS, equipment: [], muscles: [] };
      if (method === 'strength.workouts') return { workouts: [] };
      if (method === 'strength.groups') {
        return {
          groups: [
            {
              signature: '0.1',
              times: 2,
              lastDone: 1,
              latestActivityId: 'a1',
              muscles: [],
              equipment: [],
              exercises: [
                { category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] },
              ],
            },
          ],
        };
      }
      throw new Error(`unexpected read ${method}`);
    });
    const headersAt = async (route: router.Route) => {
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(phone.wrap(<WorkoutsPage route={route} />));
      });
      await settle();
      const headers = headersOf(root);
      root.unmount();
      return headers;
    };
    const list = await headersAt({ screen: 'workouts', id: null, query: [] });
    const builder = await headersAt({ screen: 'workout', id: 'new', query: [] });
    expect(list).toContain('connectPage.workouts.colStart');
    expect(builder).toContain('connectPage.workouts.addExercise');
    expect([...list, ...builder].filter((text) => text === '')).toEqual([]);
  });
});

describe('the rows that act on the page', () => {
  const globals = globalThis as { document?: unknown };
  const originalDocument = globals.document;
  beforeAll(() => {
    globals.document = { activeElement: null };
  });
  afterAll(() => {
    globals.document = originalDocument;
  });

  const group = {
    signature: '0.1',
    times: 3,
    lastDone: 1,
    latestActivityId: 'a1',
    muscles: [],
    equipment: [],
    exercises: [{ category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] }],
  };
  const saved = {
    id: 'saved-1',
    name: 'Pull',
    exercises: [{ category: 0, name: 2, groupNo: null, restSecs: null, sets: [SET(5, 80)] }],
    groups: [],
  };
  const phone = () =>
    fakePhone((method: string) => {
      if (method === 'strength.picker') return { rows: ROWS, equipment: [], muscles: [] };
      if (method === 'strength.workouts') {
        return {
          workouts: [
            {
              id: 'saved-1',
              name: 'Pull',
              exerciseCount: 1,
              setCount: 1,
              lastUsedAt: null,
              createdAt: 1,
            },
          ],
        };
      }
      if (method === 'strength.workout') return { workout: saved };
      if (method === 'strength.groups') return { groups: [group] };
      throw new Error(`unexpected read ${method}`);
    });

  async function open(route: { screen: string; id: string | null; query: [] }) {
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone().wrap(<WorkoutsPage route={route} />));
    });
    await settle();
    return root;
  }
  vaultIt(
    'labels each picker row on the builder and each recent session row on the list with a button that acts',
    async () => {
      const builder = await open({ screen: 'workout', id: 'new', query: [] });
      expect(
        buttonsOf(builder).filter(
          (button) => button.props.children === 'connectPage.workouts.addExercise'
        )
      ).toHaveLength(2);
      builder.unmount();
      const list = await open({ screen: 'workouts', id: null, query: [] });
      expect(
        buttonsOf(list).filter(
          (button) => button.props.children === 'connectPage.workouts.startFrom'
        )
      ).toHaveLength(1);
      list.unmount();
    }
  );

  it('offers Copy sets from as a menu of the sessions that did the same exercise, and fills the sets from the one picked', async () => {
    const same = {
      ...group,
      exercises: [{ ...group.exercises[0]!, sets: [SET(8, 60), SET(8, 60)] }],
    };
    const phone = fakePhone((method: string) => {
      if (method === 'strength.picker') return { rows: ROWS, equipment: [], muscles: [] };
      if (method === 'strength.workouts') return { workouts: [] };
      if (method === 'strength.workout') {
        return {
          workout: {
            ...saved,
            exercises: [{ ...saved.exercises[0]!, name: 1, sets: [SET(5, 80)] }],
          },
        };
      }
      if (method === 'strength.groups') return { groups: [same] };
      throw new Error(`unexpected read ${method}`);
    });
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'saved-1', query: [] }} />)
      );
    });
    await settle();
    const menu = root.root
      .findAllByType(Menu)
      .find((candidate) => candidate.props.trigger === 'connectPage.workouts.copyFrom')!;
    expect(menu.props.items).toHaveLength(1);
    expect(root.root.findAllByProps({ id: 'set-0-1-reps' }).length).toBe(0);
    await act(async () => {
      menu.props.items[0].onSelect();
    });
    await settle();
    expect(root.root.findAllByProps({ id: 'set-0-1-reps' }).length).toBeGreaterThan(0);
    await act(async () => root.unmount());
  });
});

describe('the workouts list and the builder', () => {
  const globals = globalThis as { document?: unknown };
  const originalDocument = globals.document;
  let went: jest.SpyInstance;
  beforeAll(() => {
    globals.document = { activeElement: null };
  });
  afterAll(() => {
    globals.document = originalDocument;
  });
  beforeEach(() => {
    went = jest.spyOn(router, 'go').mockImplementation(() => undefined);
  });
  afterEach(() => {
    went.mockRestore();
  });

  const group = {
    signature: '0.1',
    times: 3,
    lastDone: 1,
    latestActivityId: 'a1',
    muscles: [],
    equipment: [],
    exercises: [{ category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] }],
  };
  const saved = {
    id: 'saved-1',
    name: 'Pull',
    exercises: [
      { category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(5, 80), SET(5, 80)] },
      { category: 0, name: 2, groupNo: null, restSecs: null, sets: [SET(8, 40)] },
    ],
    groups: [],
  };
  const phone = () =>
    fakePhone((method: string) => {
      if (method === 'strength.picker') return { rows: ROWS, equipment: [], muscles: [] };
      if (method === 'strength.workouts') {
        return {
          workouts: [
            {
              id: 'saved-1',
              name: 'Pull',
              exerciseCount: 2,
              setCount: 3,
              lastUsedAt: null,
              createdAt: 1,
            },
          ],
        };
      }
      if (method === 'strength.workout') return { workout: saved };
      if (method === 'strength.groups') return { groups: [group] };
      throw new Error(`unexpected read ${method}`);
    });

  async function open(held: ReturnType<typeof phone>, route: router.Route) {
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(held.wrap(<WorkoutsPage route={route} />));
    });
    await settle();
    return root;
  }
  const LIST: router.Route = { screen: 'workouts', id: null, query: [] };
  const NEW: router.Route = { screen: 'workout', id: 'new', query: [] };
  const builderShown = (root: ReactTestRenderer) =>
    root.root.findAll((node) => node.props.id === 'workout-exercises').length > 0;

  it('lists the saved workouts and recent sessions with no builder on the list address', async () => {
    const root = await open(phone(), LIST);
    expect(builderShown(root)).toBe(false);
    expect(pickerRows(root)).toHaveLength(0);
    expect(root.root.findAllByProps({ tableId: 'workouts-saved' }).length).toBeGreaterThan(0);
    root.unmount();
  });

  it('offers New workout as a link to the empty builder at its own address', async () => {
    const root = await open(phone(), LIST);
    const link = root.root
      .findAllByType(LinkButton)
      .find((button) => button.props.children === 'connectPage.workouts.blank');
    expect(link?.props.href).toBe('#/workout/new');
    root.unmount();
  });

  it('opens the builder empty at the new address, with the picker and no saved workout read', async () => {
    const held = phone();
    const root = await open(held, NEW);
    expect(builderShown(root)).toBe(true);
    expect(root.root.findByProps({ id: 'workout-exercises' }).findAllByType('li')).toHaveLength(0);
    expect(pickerRows(root)).toHaveLength(2);
    expect(held.callsOf('strength.workout')).toEqual([]);
    root.unmount();
  });

  it('starts the builder from a recent session at the new address, holding its exercises', async () => {
    const list = await open(phone(), LIST);
    await act(async () => {
      buttonsOf(list)
        .find((button) => button.props.children === 'connectPage.workouts.startFrom')
        ?.props.onClick();
    });
    expect(went).toHaveBeenCalledWith(NEW);
    list.unmount();
    const builder = await open(phone(), NEW);
    expect(builder.root.findByProps({ id: 'workout-exercises' }).findAllByType('li')).toHaveLength(
      1
    );
    builder.unmount();
  });

  vaultIt(
    'previews the first saved workout with each exercise and its sets, and links to its builder',
    async () => {
      const root = await open(phone(), LIST);
      const preview = root.root.findByProps({ id: 'workouts-preview' });
      const text = (node: { children: unknown[] }): string =>
        node.children
          .map((child) => (typeof child === 'string' ? child : text(child as never)))
          .join(' ');
      expect(text(preview as never)).toContain('Bench press');
      expect(text(preview as never)).toContain('Incline press');
      const edit = preview
        .findAllByType(LinkButton)
        .find((button) => button.props.children === 'connectPage.workouts.edit');
      expect(edit?.props.href).toBe('#/workout/saved-1');
      root.unmount();
    }
  );
});

describe('putting a removed exercise back', () => {
  it('inserts it at its place, with a group the removal emptied, and at the end when the list shrank', () => {
    const keep = { category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] };
    const grouped = { ...keep, name: 2, groupNo: 1 };
    const group = { groupNo: 1, label: null, restSecs: null } as never;
    const draft = { ...blankDraft(), exercises: [keep, grouped], groups: [group] };
    const removed = withoutExercise(draft, 1);
    expect(removed.groups).toEqual([]);
    expect(restoredExercise(removed, 1, grouped, [group])).toEqual(draft);
    expect(restoredExercise(withoutExercise(draft, 0), 0, keep, [])).toEqual({
      ...draft,
      exercises: [keep, grouped],
    });
    expect(restoredExercise(blankDraft(), 5, keep, []).exercises).toEqual([keep]);
  });
});

describe('the editor of a saved workout', () => {
  const globals = globalThis as { document?: unknown };
  const originalDocument = globals.document;
  let went: jest.SpyInstance;
  beforeAll(() => {
    globals.document = { activeElement: null };
    went = jest.spyOn(router, 'go').mockImplementation(() => undefined);
  });
  afterAll(() => {
    globals.document = originalDocument;
    went.mockRestore();
  });

  const exercise = (name: number, reps: number) => ({
    category: 0,
    name,
    groupNo: null,
    restSecs: null,
    sets: [SET(reps, 60)],
  });
  const held = {
    id: 'saved-3',
    name: 'Pull',
    exercises: [exercise(1, 8), exercise(2, 10), exercise(3, 12)],
    groups: [],
  };
  const row = {
    id: 'saved-3',
    name: 'Pull',
    exerciseCount: 3,
    setCount: 3,
    lastUsedAt: null,
    createdAt: 1_800_000_000,
  };
  const MUSCLES = [
    { slug: 'biceps', region: 'arms' },
    { slug: 'pectoralis', region: 'chest' },
  ];
  const REGION_OF: Record<string, string> = { a: 'chest', b: 'arms' };

  function phoneWithSaved() {
    return fakePhone((method: string, params: object) => {
      if (method === 'strength.workouts') return { workouts: [row] };
      if (method === 'strength.workout') return { workout: held };
      if (method === 'strength.groups') return { groups: [] };
      if (method === 'strength.picker') {
        const asked = params as { region?: string | null };
        return {
          rows: ROWS.filter(
            (picked) => !asked.region || REGION_OF[picked.labelKey] === asked.region
          ),
          equipment: ['barbell', 'dumbbell'],
          muscles: MUSCLES,
        };
      }
      if (method === 'strength.saveWorkout') return { id: 'saved-3' };
      if (method === 'strength.deleteWorkout') return { ok: true };
      if (method === 'strength.restoreWorkout') return { ok: true };
      throw new Error(`unexpected read ${method}`);
    });
  }

  async function open(phone: ReturnType<typeof phoneWithSaved>) {
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        <ToastProvider dismissLabel="dismiss">
          {phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'saved-3', query: [] }} />)}
        </ToastProvider>
      );
    });
    await settle();
    return root;
  }

  const labelled = (root: ReactTestRenderer, label: string) =>
    buttonsOf(root).filter((button) => button.props.children === label);
  const exerciseNames = (root: ReactTestRenderer) =>
    root.root
      .findByProps({ id: 'workout-exercises' })
      .findAllByType('li')
      .map((card) => card.findAllByType('h3')[0].children.join(''));
  const undoButton = (root: ReactTestRenderer) =>
    root.root.findAll(
      (node) =>
        node.type === 'button' &&
        node.findAll((inner) => inner.children.includes('connectPage.workouts.undo')).length > 0
    )[0];

  it('saves a renamed workout through the one save write, and offers no separate Rename', async () => {
    const phone = phoneWithSaved();
    const root = await open(phone);
    await act(async () => {
      root.root
        .findAll((node) => node.type === 'input' && node.props.id === 'workout-name')[0]
        .props.onChange({ currentTarget: { value: 'Pull day' } });
    });
    expect(labelled(root, 'connectPage.routes.actionRename').length).toBe(0);
    await act(async () => {
      labelled(root, 'connectPage.workouts.save')[0].props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.renameWorkout')).toEqual([]);
    expect(phone.callsOf('strength.saveWorkout').map((call) => call.params)).toEqual([
      { id: 'saved-3', name: 'Pull day', exercises: held.exercises, groups: [] },
    ]);
    await act(async () => root.unmount());
  });

  it('removes an exercise quietly and puts it back at its place on Undo', async () => {
    const phone = phoneWithSaved();
    const root = await open(phone);
    const before = exerciseNames(root).length;
    expect(before).toBe(3);
    const remove = labelled(root, 'connectPage.workouts.removeExercise');
    expect(remove.map((button) => button.props.variant)).toEqual(['ghost', 'ghost', 'ghost']);
    await act(async () => {
      remove[1].props.onClick();
    });
    await settle();
    expect(exerciseNames(root)).toHaveLength(2);
    await act(async () => {
      undoButton(root).props.onClick();
    });
    await settle();
    const sets = root.root
      .findByProps({ id: 'workout-exercises' })
      .findAllByType('li')
      .map((card) => card.findAllByType('input')[0].props.value);
    expect(sets).toEqual(['8', '10', '12']);
    await act(async () => root.unmount());
  });

  it('deletes the open workout from the editor menu after a confirm, and Undo restores it', async () => {
    const phone = phoneWithSaved();
    const root = await open(phone);
    const menu = root.root
      .findAllByType(Menu)
      .find((item) => item.props.label === 'connectPage.workouts.more');
    const item = menu?.props.items.find((entry: { id: string }) => entry.id === 'delete');
    expect(item).toBeDefined();
    await act(async () => {
      item.onSelect();
    });
    expect(phone.callsOf('strength.deleteWorkout')).toEqual([]);
    await act(async () => {
      root.root.findByProps({ confirmLabel: 'connectPage.workouts.delete' }).props.onConfirm();
    });
    await settle();
    expect(phone.callsOf('strength.deleteWorkout').map((call) => call.params)).toEqual([
      { id: 'saved-3' },
    ]);
    expect(went).toHaveBeenCalledWith({ screen: 'workouts', id: null, query: [] });
    await act(async () => {
      undoButton(root).props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.restoreWorkout')).toHaveLength(1);
    await act(async () => root.unmount());
  });

  vaultIt('labels each equipment chip with its translation, never its slug', async () => {
    const phone = phoneWithSaved();
    const root = await open(phone);
    const chips = root.root
      .findByProps({ label: 'connectPage.workouts.equipment' })
      .findAllByType('button')
      .map((chip) =>
        chip
          .findAll((n) => typeof n.children[0] === 'string')
          .map((n) => n.children.join(''))
          .join('')
      );
    expect(chips.length).toBe(2);
    for (const text of chips) expect(['barbell', 'dumbbell']).not.toContain(text);
    expect(chips.join(' ')).toContain('strength.picker.equipment.barbell');
    await act(async () => root.unmount());
  });

  it('asks the picker for the region chosen on the figure and lists only its rows', async () => {
    const phone = phoneWithSaved();
    const root = await open(phone);
    const figure = root.root.findByType(BodyFigure);
    await act(async () => {
      figure.props.onChoose('biceps');
    });
    await settle();
    const asks = phone.callsOf('strength.picker').map((call) => call.params as { region?: string });
    expect(asks[asks.length - 1].region).toBe('arms');
    const names = pickerRows(root).map((r) => r.findAllByType('td')[0].props.children);
    expect(names).toEqual(['Incline press']);
    await act(async () => root.unmount());
  });
});
