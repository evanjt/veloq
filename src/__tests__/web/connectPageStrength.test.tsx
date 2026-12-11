/**
 * Scenario: an athlete opens the strength page and the workout builder in a desktop browser
 * linked to a phone that holds a library with strength sessions.
 *
 * Expected behaviour: `#/strength` is its own page under the insights tab; the exercise list is a
 * shared table with a row per exercise; each week's most-worked figure is that week's own maximum;
 * a recent session's exercises find their names whether the engine sent a name number or none;
 * dragging moves an exercise to the place it is dropped; renaming a saved workout sends the
 * rename write and not a full save.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { pageFor } from '../../../web/connect/pages';
import type { PageProps } from '../../../web/connect/pages/types';
import { StrengthPage } from '../../../web/connect/pages/Strength';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import { parse } from '../../../web/connect/router';
import {
  blankDraft,
  exerciseKey,
  movedTo,
  namesOf,
  withExercise,
} from '../../../web/connect/workoutBuilder';
import { createInstance } from 'i18next';
import { saveText } from '../../../web/connect/download';
import { dayText } from '../../../web/connect/format';

import { mostWorkedMuscle, muscleSplit, splitText } from '../../../web/connect/strengthView';
import en from '../../i18n/locales/en-GB.json';
import { Button } from '../../../web/connect/ui';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());
jest.mock('../../../web/connect/download', () => ({ saveText: jest.fn(), saveBytes: jest.fn() }));

const results = demoResults() as unknown as Record<string, unknown>;

const demoPhone = () =>
  fakePhone((method) => {
    if (method in results) return results[method];
    if (method === 'strength.renameWorkout' || method === 'strength.deleteWorkout') {
      return { ok: true };
    }
    throw new Error(`unexpected read ${method}`);
  });

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const strengthProps = (hash: string) =>
  ({ route: parse(hash), session: undefined, snapshot: undefined }) as unknown as PageProps;

describe('the address', () => {
  vaultIt(
    'names the strength page under the strength sidebar entry, with its period in the query',
    () => {
      expect(parse('#/strength').screen).toBe('strength');
      expect(parse('#/strength?range=last90Days').query).toEqual([['range', 'last90Days']]);
      expect(pageFor(parse('#/strength')).key).toBe('strength');
      expect(pageFor(parse('#/strength')).nav).toBe('strength');
      expect(parse('#/strength/7').screen).toBe('notfound');
    }
  );
});

describe('the demo strength weeks', () => {
  it('reports each week its own most-worked muscle, which is that week’s largest weighted sets', () => {
    const weekly = (
      results['strength.screen'] as {
        weekly: { maxWeightedSets: number; muscleVolumes: { weightedSets: number }[] }[];
      }
    ).weekly;
    for (const week of weekly) {
      expect(week.maxWeightedSets).toBe(Math.max(...week.muscleVolumes.map((m) => m.weightedSets)));
    }
    expect(new Set(weekly.map((week) => week.maxWeightedSets)).size).toBeGreaterThan(1);
  });
});

describe('exercise names', () => {
  const rows = [
    { category: 0, name: 0, displayName: 'Bench press' },
    { category: 0, name: 1, displayName: 'Incline press' },
    { category: 5, name: 3, displayName: 'Row' },
  ] as never;

  vaultIt('finds the name of an exercise the engine sent without a name number', () => {
    const names = namesOf(rows);
    expect(names.get(exerciseKey(0, null))).toBe('Bench press');
    expect(names.get(exerciseKey(0, 1))).toBe('Incline press');
  });

  vaultIt(
    'gives a category with no zero row the first row it has, and an unknown one nothing',
    () => {
      const names = namesOf(rows);
      expect(names.get(exerciseKey(5, null))).toBe('Row');
      expect(names.get(exerciseKey(9, null))).toBeUndefined();
    }
  );
});

describe('dragging an exercise', () => {
  const draft = [3, 4, 5, 6].reduce(
    (held, category) => withExercise(held, category, null, []),
    blankDraft()
  );
  const order = (value: typeof draft) => value.exercises.map((exercise) => exercise.category);

  it('moves it to the place it is dropped, over any distance', () => {
    expect(order(movedTo(draft, 0, 2))).toEqual([4, 5, 3, 6]);
    expect(order(movedTo(draft, 3, 0))).toEqual([6, 3, 4, 5]);
  });

  vaultIt('leaves the draft alone when dropped where it was or off the list', () => {
    expect(movedTo(draft, 1, 1)).toBe(draft);
    expect(movedTo(draft, 1, 9)).toBe(draft);
    expect(movedTo(draft, -1, 0)).toBe(draft);
  });
});

describe('the strength page', () => {
  it('lists every exercise of the period in the shared table', async () => {
    const phone = demoPhone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<StrengthPage {...strengthProps('#/strength?range=last90Days')} />));
    });
    await settle();
    const rows = root.root.findAll(
      (node) =>
        node.type === 'tr' &&
        typeof node.props['data-row'] === 'string' &&
        String(node.props.id).startsWith('strength-exercises-row-')
    );
    const screen = results['strength.screen'] as {
      exercises: { exercises: { exerciseCategory: number }[] }[];
    };
    const categories = new Set(
      screen.exercises.flatMap((group) => group.exercises.map((e) => e.exerciseCategory))
    );
    expect(rows.length).toBe(categories.size);
    expect(phone.callsOf('strength.screen')[0]?.params).toMatchObject({ periodDays: 90 });
    root.unmount();
  });
});

describe('the workouts page', () => {
  it('renames a saved workout through Save, with its exercises, and not a rename write', async () => {
    const phone = demoPhone();
    const saved = (results['strength.workouts'] as { workouts: { id: string }[] }).workouts[0];
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: saved.id, query: [] }} />)
      );
    });
    await settle();
    await act(async () => {
      root.root
        .findAll((node) => node.type === 'input' && node.props.id === 'workout-name')[0]
        .props.onChange({ currentTarget: { value: 'Pull day' } });
    });
    const buttons = root.root.findAllByType(Button);
    expect(
      buttons.filter((button) => button.props.children === 'connectPage.routes.actionRename')
    ).toHaveLength(0);
    const save = buttons.find((button) => button.props.children === 'connectPage.workouts.save');
    await act(async () => {
      save?.props.onClick();
    });
    await settle();
    expect(phone.callsOf('strength.renameWorkout')).toHaveLength(0);
    const sent = phone.callsOf('strength.saveWorkout');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.params).toMatchObject({ id: saved.id, name: 'Pull day' });
    expect((sent[0]?.params as { exercises: unknown[] }).exercises.length).toBeGreaterThan(0);
    root.unmount();
  });
});

describe('a muscle over the period', () => {
  const groups = [
    {
      muscleSlug: 'chest',
      exercises: [
        { exerciseCategory: 1, isPrimary: true },
        { exerciseCategory: 2, isPrimary: true },
        { exerciseCategory: 3, isPrimary: false },
      ],
    },
    { muscleSlug: 'triceps', exercises: [{ exerciseCategory: 1, isPrimary: false }] },
  ] as never;

  vaultIt('counts the exercises that target it first and those that only assist', () => {
    expect(muscleSplit(groups, 'chest')).toEqual({ primary: 2, secondary: 1 });
    expect(muscleSplit(groups, 'triceps')).toEqual({ primary: 0, secondary: 1 });
  });

  vaultIt('has no split for no muscle or one the period did not train', () => {
    expect(muscleSplit(groups, null)).toBeNull();
    expect(muscleSplit(groups, 'calves')).toBeNull();
  });

  vaultIt('shows the split on the page when a muscle is chosen', async () => {
    const screen = results['strength.screen'] as {
      exercises: { muscleSlug: string; exercises: { isPrimary: boolean }[] }[];
    };
    const group = screen.exercises[0];
    const phone = demoPhone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(
          <StrengthPage
            {...strengthProps(`#/strength?range=last90Days&muscle=${group.muscleSlug}`)}
          />
        )
      );
    });
    await settle();
    const split = root.root.findByProps({ id: 'strength-muscle-split' });
    const primary = group.exercises.filter((e) => e.isPrimary).length;
    expect(split.props['data-primary']).toBe(primary);
    expect(split.props['data-secondary']).toBe(group.exercises.length - primary);
    root.unmount();
  });

  it('narrows the exercise table to the filter text in the address and shows it in the field', async () => {
    const screen = results['strength.screen'] as {
      exercises: { exercises: { exerciseCategory: number; exerciseName: string }[] }[];
    };
    const names = new Map(
      screen.exercises.flatMap((group) =>
        group.exercises.map((e) => [e.exerciseCategory, e.exerciseName] as const)
      )
    );
    const [category, name] = [...names][0]!;
    const phone = demoPhone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        phone.wrap(
          <StrengthPage
            {...strengthProps(`#/strength?range=last90Days&q=${encodeURIComponent(name)}`)}
          />
        )
      );
    });
    await settle();
    const rows = root.root.findAll(
      (node) =>
        node.type === 'tr' &&
        typeof node.props['data-row'] === 'string' &&
        String(node.props.id).startsWith('strength-exercises-row-')
    );
    const expected = [...names.values()].filter((other) =>
      other.toLowerCase().includes(name.toLowerCase())
    );
    expect(rows.length).toBe(expected.length);
    expect(rows.length).toBeLessThan(names.size);
    expect(rows.some((row) => String(row.props.id).endsWith(String(category)))).toBe(true);
    expect(root.root.findAllByProps({ role: 'search' }).length).toBeGreaterThan(0);
    expect(root.root.findAllByType('input').some((input) => input.props.value === name)).toBe(true);
    root.unmount();
  });
});

describe('a week’s most-worked muscle', () => {
  it('is the muscle with the largest weighted sets, and none for an untrained week', () => {
    const week = {
      muscleVolumes: [
        { slug: 'chest', weightedSets: 6 },
        { slug: 'quads', weightedSets: 9.5 },
        { slug: 'lats', weightedSets: 9 },
      ],
    } as never;
    expect(mostWorkedMuscle(week)).toEqual({ slug: 'quads', weightedSets: 9.5 });
    expect(mostWorkedMuscle({ muscleVolumes: [] } as never)).toBeNull();
  });
});

describe('the split of a chosen muscle in words', () => {
  const i18n = createInstance();
  void i18n.init({
    lng: 'en-GB',
    resources: { 'en-GB': { translation: en } },
    initAsync: false,
  });

  vaultIt('agrees each count with its noun', () => {
    expect(splitText(i18n.t, { primary: 1, secondary: 1 })).toBe(
      '1 exercise targets it first, 1 assists it'
    );
    expect(splitText(i18n.t, { primary: 3, secondary: 0 })).toBe(
      '3 exercises target it first, 0 assist it'
    );
  });
});

/** Reads CSV as RFC 4180 writes it: quoted fields may hold commas, doubled quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (quoted) {
      if (ch === '"' && text[at + 1] === '"') {
        field += '"';
        at += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\r' && text[at + 1] === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      at += 1;
    } else {
      field += ch;
    }
  }
  return records;
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

describe('saving the exercise table', () => {
  it('saves the rows the table shows, in the order shown, as CSV named for the table and period', async () => {
    jest.mocked(saveText).mockClear();
    const phone = demoPhone();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<StrengthPage {...strengthProps('#/strength?range=last90Days')} />));
    });
    await settle();
    const shown = root.root
      .findAll(
        (node) => node.type === 'tr' && String(node.props.id).startsWith('strength-exercises-row-')
      )
      .map((row) =>
        row
          .findAll((cell) => cell.type === 'td' && cell.props['data-box'] === undefined)
          .map(textOf)
      );
    expect(shown.length).toBeGreaterThan(1);

    const save = root.root
      .findAllByType(Button)
      .find((button) => button.props.children === 'connectPage.table.saveCsv');
    await act(async () => {
      save?.props.onClick();
    });

    expect(saveText).toHaveBeenCalledTimes(1);
    const [name, mime, text] = jest.mocked(saveText).mock.calls[0]!;
    expect(name).toBe('strength-exercises-last90days.csv');
    expect(mime).toBe('text/csv');
    expect(parseCsv(text)).toEqual([
      [
        'connectPage.strength.exercise',
        'connectPage.strength.muscles',
        'connectPage.strength.colSets',
        'connectPage.strength.colReps',
        'connectPage.strength.colVolume',
      ],
      ...shown,
    ]);
    root.unmount();
  });
});

describe('the weeks chart on the strength page', () => {
  vaultIt(
    'writes each week’s start day in the page’s day format, with no ISO day beside it',
    async () => {
      const phone = demoPhone();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          phone.wrap(<StrengthPage {...strengthProps('#/strength?range=last90Days')} />)
        );
      });
      await settle();
      const screen = results['strength.screen'] as { weekly: { startTs: number }[] };
      const oldest = Math.min(...screen.weekly.map((week) => week.startTs));
      const weeks = root.root.findAll(
        (node) => node.props.kind === 'bar' && Array.isArray(node.props.categories)
      );
      expect(weeks.length).toBeGreaterThan(0);
      const categories = weeks[0]!.props.categories as string[];
      expect(categories[0]).toBe(dayText(oldest));
      expect(categories.some((text) => /^\d{4}-\d{2}-\d{2}$/.test(text))).toBe(false);
      root.unmount();
    }
  );

  vaultIt(
    'captions the weeks chart as sets per week, in the header that carries its title',
    async () => {
      const phone = demoPhone();
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          phone.wrap(<StrengthPage {...strengthProps('#/strength?range=last90Days')} />)
        );
      });
      await settle();
      const headers = root.root.findAll(
        (node) => node.type === 'header' && node.props['data-kit'] === 'card-header'
      );
      const captioned = headers.filter((node) => {
        const text = textOf(node);
        return (
          text.includes('connectPage.strength.weeks') &&
          text.includes('connectPage.strength.setsPerWeek')
        );
      });
      expect(captioned).toHaveLength(1);
      root.unmount();
    }
  );
});
