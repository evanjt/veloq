import { NAV, pageFor, navGroup, trail, type NavKey } from '../../../web/connect/pages';
import {
  PER_GROUP,
  digitTarget,
  groupResults,
  parseRecent,
  showAllRoute,
  type Kind,
  chordTarget,
  pageHref,
} from '../../../web/connect/palette';
import * as router from '../../../web/connect/router';
import { keyAction, parse } from '../../../web/connect/router';
import { parseShortcutsSetting } from '../../../web/connect/shortcuts';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { PageProps } from '../../../web/connect/pages/types';
import { StrengthPage } from '../../../web/connect/pages/Strength';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import { TextField } from '../../../web/connect/ui';
import {
  blankDraft,
  movedTo,
  withExercise,
  missingFields,
  editedSet,
  fromGroup,
  grouped,
  isChanged,
  leavesWorkout,
  movedExercise,
  movedBlock,
  duplicated,
  nextCell,
  previousCell,
  cellBelow,
  cellAbove,
  copiedFromAbove,
  isEmptySet,
  selectedRange,
  toggledSelection,
  groupedSelection,
  ungroupedSelection,
  withoutExercises,
  restoredExercises,
  openingPicker,
  pickerAsk,
  restoreAsk,
  restoredExercise,
  saveAsk,
  setsOfSame,
  toggledEquipment,
  typedNumber,
  typedRest,
  ungrouped,
  withoutExercise,
  withoutSet,
  withRest,
  withWorkoutRest,
  workoutRest,
  withSet,
  withSetsFrom,
  type DraftSet,
} from '../../../web/connect/workoutBuilder';
import { saveBytes, saveText } from '../../../web/connect/download';
import { mostWorkedMuscle } from '../../../web/connect/strengthView';
import { Button, LinkButton, Menu, ToastProvider } from '../../../web/connect/ui';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';
import { BodyFigure } from '../../../web/connect/BodyFigure';
import { createWithKit as createConnectPageWorkouts } from '../__shared__/connectKit';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { LIBRARY_SECTIONS, shownLibrarySection } from '../../../web/connect/library';
import { SETTINGS_SECTIONS, pane, shownSection } from '../../../web/connect/settings';

jest.mock('@mantine/core', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/core',
    [
      () => jest.requireActual('@mantine/core'),
      () => require('../__shared__/connectKitModal').withInlineModal(),
    ],
    1
  )
);

jest.mock('../../../web/connect/download', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/download',
    [
      () => jest.requireActual('../../../web/connect/download'),
      () => ({ saveText: jest.fn(), saveBytes: jest.fn() }),
    ],
    1
  )
);

jest.mock('@mantine/notifications', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/notifications',
    [
      () => jest.requireActual('@mantine/notifications'),
      () => ({
        ...jest.requireActual('@mantine/notifications'),
        ...require('../__shared__/connectNotificationsStandIn'),
      }),
    ],
    1
  )
);

const hit = (kind: Kind, label: string) => ({ id: `${kind}:${label}`, kind, label });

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

const SET = (reps: number | null, weight: number | null): DraftSet => ({
  reps,
  weight,
  durationSecs: null,
  side: null,
  warmUp: false,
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

async function settleConnectPageWorkouts() {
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

type Group = 'Training' | 'Analysis' | 'Strength' | 'foot';

const SITE_MAP: readonly { group: Group; address: string; chord: string }[] = [
  { group: 'Training', address: '#/activities', chord: 'f' },
  { group: 'Training', address: '#/calendar', chord: 'l' },
  { group: 'Training', address: '#/map', chord: 'm' },
  { group: 'Training', address: '#/routes', chord: 'r' },
  { group: 'Training', address: '#/sections', chord: 's' },
  { group: 'Analysis', address: '#/fitness', chord: 't' },
  { group: 'Analysis', address: '#/volume', chord: 'v' },
  { group: 'Analysis', address: '#/curves', chord: 'u' },
  { group: 'Analysis', address: '#/zones', chord: 'z' },
  { group: 'Analysis', address: '#/periods', chord: 'p' },
  { group: 'Analysis', address: '#/explore', chord: 'e' },
  { group: 'Analysis', address: '#/insights', chord: 'i' },
  { group: 'Strength', address: '#/strength', chord: 'x' },
  { group: 'Strength', address: '#/exercises', chord: 'y' },
  { group: 'Strength', address: '#/workouts', chord: 'w' },
  { group: 'foot', address: '#/library', chord: 'b' },
  { group: 'foot', address: '#/settings', chord: 'c' },
];

const GROUP_TITLE: Record<Group, string | null> = {
  Training: 'connectPage.nav.training',
  Analysis: 'connectPage.nav.analysis',
  Strength: 'connectPage.nav.strength',
  foot: null,
};

const entries = NAV.flatMap((group) =>
  group.entries.map((entry) => ({ ...entry, group: group.title }))
);

const SETTINGS_SITE_MAP = [
  'this-browser',
  'thresholds-settings',
  'strength-equipment',
  'display-settings',
  'map-settings',
  'summary-card-settings',
  'notification-settings',
  'detection-settings',
  'linked-devices',
];

const SETTINGS_MOVING = new Set(['link-settings']);

afterAll(settleVariants);

describe('pages', () => {
  beforeAll(() => {
    useVariant('@mantine/core', 1);
    useVariant('../../../web/connect/download', 1);
    useVariant('@mantine/notifications', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('connectPageSearch', () => {
    beforeAll(() => {
      useVariant('@mantine/core', 0);
      useVariant('../../../web/connect/download', 0);
      useVariant('@mantine/notifications', 0);
    });

    /**
     * Scenario: the connect page's one search opens a palette that groups what it
     * finds by kind, remembers what was opened, and lets the athlete turn the
     * single-key shortcuts off.
     *
     * Expected behaviour: a query returns groups of at most five hits in a fixed
     * kind order, each group that holds more than five carries a show-all route
     * into its list with the text as `q=`; every sidebar page has a digit and a
     * chord, and none is shared; with the shortcuts off no printable single key
     * does anything, while Ctrl+K, Escape and the arrows still do.
     */

    describe('grouping what a query finds', () => {
      it('keeps at most five hits per kind, kinds in the fixed order, and flags the groups with more', () => {
        const hits = [
          ...Array.from({ length: 8 }, (_, at) => hit('route', `Loop ${at}`)),
          hit('page', 'Routes'),
          ...Array.from({ length: 5 }, (_, at) => hit('activity', `Loop ride ${at}`)),
          hit('setting', 'Display'),
        ];
        const groups = groupResults(hits, { route: 8 });
        expect(groups.map((group) => group.kind)).toEqual(['page', 'setting', 'activity', 'route']);
        expect(groups.every((group) => group.hits.length <= PER_GROUP)).toBe(true);
        expect(groups.map((group) => [group.kind, group.total, group.showAll])).toEqual([
          ['page', 1, false],
          ['setting', 1, false],
          ['activity', 5, false],
          ['route', 8, true],
        ]);
        expect(groups.find((group) => group.kind === 'route')?.hits).toHaveLength(5);
      });

      it('takes the total a list reports over the hits it was given', () => {
        const hits = Array.from({ length: 5 }, (_, at) => hit('activity', `Ride ${at}`));
        const [group] = groupResults(hits, { activity: 212 });
        expect(group).toMatchObject({ total: 212, showAll: true });
      });
    });

    describe('the list a show-all row opens', () => {
      it('sets q on the list of the kind', () => {
        expect(showAllRoute('activity', 'tempo')).toEqual({
          screen: 'activities',
          id: null,
          query: [['q', 'tempo']],
        });
        expect(showAllRoute('route', 'lake loop')).toMatchObject({ screen: 'routes' });
        expect(showAllRoute('section', 'climb')).toMatchObject({ screen: 'sections' });
        expect(showAllRoute('workout', 'legs')).toMatchObject({ screen: 'workouts' });
        expect(showAllRoute('recording', 'x')).toMatchObject({ screen: 'recordings' });
        expect(showAllRoute('exercise', 'squat')).toEqual({
          screen: 'strength',
          id: null,
          query: [['q', 'squat']],
        });
      });
    });

    describe('recent items', () => {
      const entry = (id: string) => ({
        id,
        kind: 'activity' as const,
        label: id,
        route: { screen: 'activity', id, query: [] },
      });

      it('reads nothing back from text that is not a list of entries', () => {
        expect(parseRecent(null)).toEqual([]);
        expect(parseRecent('{')).toEqual([]);
        expect(parseRecent('{"a":1}')).toEqual([]);
        expect(parseRecent(JSON.stringify([{ id: 1 }, entry('ok')]))).toEqual([entry('ok')]);
      });
    });

    describe('single-key shortcuts that can be turned off', () => {
      const press = (key: string, shortcuts: boolean) =>
        keyAction({ key, target: { tagName: 'BODY' } }, shortcuts);

      it('opens the palette on / when they are on', () => {
        expect(press('/', true)).toEqual({ do: 'palette' });
      });

      it('reads the kept setting as on unless it says off', () => {
        expect(parseShortcutsSetting(null)).toBe(true);
        expect(parseShortcutsSetting('on')).toBe(true);
        expect(parseShortcutsSetting('off')).toBe(false);
        expect(parseShortcutsSetting('nonsense')).toBe(true);
      });
    });
  });

  describe('connectPageStrength', () => {
    beforeAll(() => {
      useVariant('@mantine/core', 1);
      useVariant('../../../web/connect/download', 1);
      useVariant('@mantine/notifications', 0);
    });

    describe('the demo strength weeks', () => {
      it('reports each week its own most-worked muscle, which is that week’s largest weighted sets', () => {
        const weekly = (
          results['strength.screen'] as {
            weekly: { maxWeightedSets: number; muscleVolumes: { weightedSets: number }[] }[];
          }
        ).weekly;
        for (const week of weekly) {
          expect(week.maxWeightedSets).toBe(
            Math.max(...week.muscleVolumes.map((m) => m.weightedSets))
          );
        }
        expect(new Set(weekly.map((week) => week.maxWeightedSets)).size).toBeGreaterThan(1);
      });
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
    });

    describe('the strength page', () => {
      it('lists every exercise of the period in the shared table', async () => {
        const phone = demoPhone();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = create(
            phone.wrap(<StrengthPage {...strengthProps('#/strength?range=last90Days')} />)
          );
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
      beforeAll(() => useVariant('@mantine/notifications', 1));
      afterAll(() => useVariant('@mantine/notifications', 0));

      const listed = async (phone: ReturnType<typeof fakePhone>) => {
        let root!: ReactTestRenderer;
        await act(async () => {
          root = create(
            phone.wrap(<WorkoutsPage route={{ screen: 'workouts', id: null, query: [] }} />)
          );
        });
        await settle();
        const menu = root.root
          .findAllByType(Menu)
          .find((candidate) => candidate.props.trigger === 'connectPage.activity.more')!;
        const ids = (menu.props.items as { id: string }[]).map((item) => item.id);
        return { root, menu, ids };
      };
      const answering = (method: string, params: object) => {
        if (method === 'export.strengthWorkout') {
          const { form } = params as { form: string };
          return { filename: `Push.${form}`, content: 'RklU' };
        }
        return results[method];
      };

      it('downloads the previewed workout in the form its menu entry names', async () => {
        const phone = fakePhone(answering);
        const saved = (results['strength.workouts'] as { workouts: { id: string }[] }).workouts[0];
        const { root, menu } = await listed(phone);
        for (const form of ['fit', 'json']) {
          jest.mocked(saveBytes).mockClear();
          const item = (menu.props.items as { id: string; onSelect: () => void }[]).find(
            (candidate) => candidate.id === `download-${form}`
          )!;
          await act(async () => item.onSelect());
          await settle();
          expect(phone.callsOf('export.strengthWorkout').at(-1)?.params).toEqual({
            id: saved.id,
            form,
          });
          expect(saveBytes).toHaveBeenCalledTimes(1);
          const [name, , bytes] = jest.mocked(saveBytes).mock.calls[0]!;
          expect(name).toBe(`Push.${form}`);
          expect(Array.from(bytes)).toEqual([70, 73, 84]);
        }
        await act(async () => root.unmount());
      });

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
        const save = buttons.find(
          (button) => button.props.children === 'connectPage.workouts.save'
        );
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
        expect(root.root.findAllByType('input').some((input) => input.props.value === name)).toBe(
          true
        );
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

    /** Reads CSV as RFC 4180 writes it: quoted fields may hold commas, doubled quotes and line breaks. */

    describe('saving the exercise table', () => {
      it('saves the rows the table shows, in the order shown, as CSV named for the table and period', async () => {
        jest.mocked(saveText).mockClear();
        const phone = demoPhone();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = create(
            phone.wrap(<StrengthPage {...strengthProps('#/strength?range=last90Days')} />)
          );
        });
        await settle();
        const shown = root.root
          .findAll(
            (node) =>
              node.type === 'tr' && String(node.props.id).startsWith('strength-exercises-row-')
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
  });

  describe('connectPageWorkouts', () => {
    beforeAll(() => {
      useVariant('@mantine/core', 1);
      useVariant('../../../web/connect/download', 0);
      useVariant('@mantine/notifications', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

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
        const exercises = [
          { category: 0, name: 1, groupNo: null, restSecs: null, sets: [SET(8, 60)] },
        ];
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

      describe('several exercises at once', () => {
        const four = () =>
          ['a', 'b', 'c', 'd'].reduce(
            (draft, _, at) => withExercise(draft, at, null, [SET(at + 1, 10)]),
            blankDraft()
          );
        const order = (draft: ReturnType<typeof four>) => draft.exercises.map((e) => e.category);

        it('moves a block of two down one place, in order and still grouped', () => {
          const draft = grouped(four(), 1);
          const moved = movedBlock(draft, [0, 1], 1);
          expect(order(moved.draft)).toEqual([2, 0, 1, 3]);
          expect(moved.selected).toEqual([1, 2]);
          expect(moved.draft.exercises.map((e) => e.groupNo)).toEqual([null, 1, 1, null]);
        });

        it('moves a block up over a group as one step, and stays put at an end', () => {
          const draft = grouped(four(), 2);
          expect(order(movedBlock(draft, [3], -1).draft)).toEqual([0, 3, 1, 2]);
          const top = movedBlock(draft, [0, 1], -1);
          expect(top.draft).toBe(draft);
          expect(top.selected).toEqual([0, 1]);
          expect(movedBlock(draft, [], 1).draft).toBe(draft);
        });

        it('selects a range or toggles one index', () => {
          expect(selectedRange(3, 1)).toEqual([1, 2, 3]);
          expect(toggledSelection([1, 3], 2)).toEqual([1, 2, 3]);
          expect(toggledSelection([1, 2, 3], 2)).toEqual([1, 3]);
        });

        it('groups the selection together, and takes it out of its groups', () => {
          const joined = groupedSelection(four(), [0, 2]);
          expect(order(joined)).toEqual([0, 2, 1, 3]);
          expect(joined.exercises.map((e) => e.groupNo)).toEqual([1, 1, null, null]);
          const freed = ungroupedSelection(joined, [0, 1]);
          expect(freed.exercises.every((e) => e.groupNo === null)).toBe(true);
          expect(freed.groups).toEqual([]);
          expect(groupedSelection(four(), [1])).toEqual(four());
        });

        it('removes the selection and puts it back where it was', () => {
          const draft = grouped(four(), 1);
          const gone = [0, 1];
          const taken = gone.map((at) => draft.exercises[at]!);
          const left = withoutExercises(draft, gone);
          expect(order(left)).toEqual([2, 3]);
          expect(left.groups).toEqual([]);
          const back = restoredExercises(
            left,
            gone.map((at, i) => ({ at, exercise: taken[i]! })),
            draft.groups
          );
          expect(back).toEqual(draft);
        });
      });

      describe('the sets as one grid', () => {
        const two = () =>
          withExercise(withExercise(blankDraft(), 0, null, [SET(5, 50), SET(6, 60)]), 1, null, [
            SET(7, 70),
          ]);

        it('steps from the last column of a row to the first of the next, and ends at the last row', () => {
          expect(nextCell(two(), { exercise: 0, set: 0, column: 2 })).toEqual({
            exercise: 0,
            set: 1,
            column: 0,
          });
          expect(nextCell(two(), { exercise: 0, set: 1, column: 2 })).toEqual({
            exercise: 1,
            set: 0,
            column: 0,
          });
          expect(nextCell(two(), { exercise: 0, set: 0, column: 0 })).toEqual({
            exercise: 0,
            set: 0,
            column: 1,
          });
          expect(nextCell(two(), { exercise: 1, set: 0, column: 2 })).toBeNull();
          expect(previousCell(two(), { exercise: 0, set: 0, column: 0 })).toBeNull();
          expect(previousCell(two(), { exercise: 1, set: 0, column: 0 })).toEqual({
            exercise: 0,
            set: 1,
            column: 2,
          });
        });

        it('moves up and down a column across exercises, and ends at either edge', () => {
          expect(cellBelow(two(), { exercise: 0, set: 1, column: 1 })).toEqual({
            exercise: 1,
            set: 0,
            column: 1,
          });
          expect(cellBelow(two(), { exercise: 1, set: 0, column: 1 })).toBeNull();
          expect(cellAbove(two(), { exercise: 1, set: 0, column: 1 })).toEqual({
            exercise: 0,
            set: 1,
            column: 1,
          });
          expect(cellAbove(two(), { exercise: 0, set: 0, column: 1 })).toBeNull();
        });

        it('copies the row above into a row, and leaves the first row alone', () => {
          const copied = copiedFromAbove(two(), 0, 1);
          expect(copied.exercises[0]!.sets[1]).toEqual(SET(5, 50));
          const first = two();
          expect(copiedFromAbove(first, 0, 0)).toBe(first);
        });

        it('knows an empty row', () => {
          expect(isEmptySet(SET(null, null))).toBe(true);
          expect(isEmptySet(SET(5, null))).toBe(false);
        });
      });

      describe('a copy of a workout', () => {
        it('has no id, the same exercises and groups, and counts as a change from a blank draft', () => {
          const source = {
            ...withRest(
              grouped(withExercise(withExercise(blankDraft(), 0, 1, [SET(8, 40)]), 7, 2, []), 1),
              { group: 1 },
              90
            ),
            id: 'saved-1',
            name: 'Pull day',
          };
          const copy = duplicated(source, 'copy');
          expect(copy.id).toBeNull();
          expect(copy.name).toBe('Pull day copy');
          expect(copy.exercises).toEqual(source.exercises);
          expect(copy.groups).toEqual(source.groups);
          expect(copy.exercises[0]).not.toBe(source.exercises[0]);
          expect(isChanged(copy, blankDraft())).toBe(true);
          expect(duplicated({ ...source, name: '' }, 'copy').name).toBe('copy');
        });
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

      describe('supersets and rests', () => {
        const three = () =>
          withExercise(withExercise(withExercise(blankDraft(), 0, 1, []), 7, 2, []), 9, 3, []);

        it('groups an exercise with the one above under one number and one group entry', () => {
          const draft = grouped(three(), 1);
          expect(draft.exercises.map((e) => e.groupNo)).toEqual([1, 1, null]);
          expect(draft.groups).toEqual([{ groupNo: 1, restSecs: null }]);
          expect(grouped(draft, 2).exercises.map((e) => e.groupNo)).toEqual([1, 1, 1]);
          expect(grouped(three(), 0)).toEqual(three());
        });

        it('dissolves a group left with one member and numbers the rest densely', () => {
          const all = grouped(grouped(three(), 1), 2);
          const one = ungrouped(all, 2);
          expect(one.exercises.map((e) => e.groupNo)).toEqual([1, 1, null]);
          const none = ungrouped(one, 0);
          expect(none.exercises.map((e) => e.groupNo)).toEqual([null, null, null]);
          expect(none.groups).toEqual([]);
          const two = grouped(withExercise(withExercise(three(), 4, 1, []), 5, 1, []), 4);
          const both = grouped(two, 2);
          expect(both.exercises.map((e) => e.groupNo)).toEqual([null, 1, 1, 2, 2]);
        });

        it('keeps a group rest when a member leaves and drops it with the group', () => {
          const rested = withRest(grouped(three(), 1), { group: 1 }, 90);
          expect(ungrouped(grouped(rested, 2), 1).groups).toEqual([{ groupNo: 1, restSecs: 90 }]);
          expect(ungrouped(rested, 1).groups).toEqual([]);
        });

        it('joins an exercise moved out of a block to the one above it', () => {
          const draft = grouped(three(), 1);
          expect(grouped(movedExercise(draft, 1, 1), 1).exercises.map((e) => e.category)).toEqual([
            0, 9, 7,
          ]);
        });

        it('moves an ungrouped exercise over a whole block, and a member out of it', () => {
          const block = grouped(three(), 1);
          expect(movedExercise(block, 2, -1).exercises.map((e) => e.category)).toEqual([9, 0, 7]);
          const out = movedExercise(block, 1, 1);
          expect(out.exercises.map((e) => [e.category, e.groupNo])).toEqual([
            [0, null],
            [9, null],
            [7, null],
          ]);
          expect(out.groups).toEqual([]);
        });

        it('sets the rest of an exercise or a group and reads it as seconds or m:ss', () => {
          const draft = withRest(grouped(three(), 1), { exercise: 2 }, 45);
          expect(draft.exercises[2].restSecs).toBe(45);
          expect(withRest(draft, { group: 1 }, 120).groups).toEqual([
            { groupNo: 1, restSecs: 120 },
          ]);
          expect(withRest(draft, { group: 4 }, 120)).toBe(draft);
          expect(typedRest('1:30')).toBe(90);
          expect(typedRest('90')).toBe(90);
          expect(typedRest(' ')).toBeNull();
          expect(typedRest('abc')).toBeUndefined();
          expect(typedRest('1:75')).toBeUndefined();
          expect(typedRest('-5')).toBeUndefined();
        });

        it('sends the groups and rests as built, and counts a rest alone as a change', () => {
          const base = grouped(three(), 1);
          const rested = withRest(base, { group: 1 }, 90);
          expect(saveAsk({ ...rested, name: 'A' }).groups).toEqual([{ groupNo: 1, restSecs: 90 }]);
          expect(saveAsk({ ...rested, name: 'A' }).exercises.map((e) => e.groupNo)).toEqual([
            1,
            1,
            null,
          ]);
          expect(isChanged(rested, base)).toBe(true);
          expect(isChanged(withRest(base, { exercise: 2 }, 30), base)).toBe(true);
        });
      });

      describe('the rest between sets of a workout', () => {
        const rests = (draft: { exercises: { restSecs: number | null }[] }) =>
          draft.exercises.map((exercise) => exercise.restSecs);

        it('gives a new workout the default, and none without one', () => {
          expect(rests(withExercise(blankDraft(), 0, 1, [], 90))).toEqual([90]);
          expect(rests(withExercise(blankDraft(), 0, 1, []))).toEqual([null]);
          const recent = { exercises: [{ ...withExercise(blankDraft(), 0, 1, []).exercises[0] }] };
          expect(rests(fromGroup(recent as never, 90))).toEqual([90]);
        });

        it('sets and removes it across the workout, and a later exercise follows', () => {
          const two = grouped(
            withExercise(withExercise(blankDraft(), 0, 1, [], 90), 7, 2, [], 90),
            1
          );
          const set = withWorkoutRest(two, 60);
          expect(rests(set)).toEqual([60, 60]);
          expect(set.groups).toEqual([{ groupNo: 1, restSecs: 60 }]);
          expect(workoutRest(set, 90)).toBe(60);
          expect(rests(withExercise(set, 9, 3, [], 90))).toEqual([60, 60, 60]);

          const none = withWorkoutRest(set, null);
          expect(rests(none)).toEqual([null, null]);
          expect(rests(withExercise(none, 9, 3, [], 90))).toEqual([null, null, null]);
        });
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
        expect(missingFields(draft)).toEqual(['name']);
        expect(missingFields({ ...blankDraft(), name: 'Push' })).toEqual(['exercises']);
        const named = { ...draft, name: '  Push ' };
        expect(missingFields(named)).toEqual([]);
        expect(saveAsk(named).name).toBe('Push');
        expect(saveAsk({ ...named, id: 'saved-1' }).id).toBe('saved-1');
      });

      it('reads a typed number: empty clears, a bad one is refused', () => {
        expect(typedNumber('')).toBeNull();
        expect(typedNumber('42.5')).toBe(42.5);
        expect(typedNumber('-1')).toBeUndefined();
        expect(typedNumber('abc')).toBeUndefined();
      });

      it('reads a decimal comma as the separator, and a trailing one as the whole number before it', () => {
        expect(typedNumber('22,5')).toBe(22.5);
        expect(typedNumber('22,')).toBe(22);
        expect(typedNumber('-0,5')).toBeUndefined();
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

    describe('the builder page', () => {
      it('lists the picker rows as the engine answered them, with how long ago each was done', async () => {
        const phone = fakeSession();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = createConnectPageWorkouts(
            phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
          );
        });
        await settleConnectPageWorkouts();
        const names = pickerRows(root).map((row) => row.findAllByType('td')[0].props.children);
        expect(names).toEqual(['Bench press', 'Incline press']);
        root.unmount();
      });

      it('adds an exercise with its last-time sets and saves the draft through the write', async () => {
        const phone = fakeSession();
        let root!: ReactTestRenderer;
        await act(async () => {
          root = createConnectPageWorkouts(
            phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'new', query: [] }} />)
          );
        });
        await settleConnectPageWorkouts();
        await act(async () => {
          pickerRows(root)[0].props.onClick({});
        });
        await settleConnectPageWorkouts();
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
        await settleConnectPageWorkouts();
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
          root = createConnectPageWorkouts(
            <ToastProvider dismissLabel="dismiss">
              {phone.wrap(<WorkoutsPage route={{ screen: 'workouts', id: null, query: [] }} />)}
            </ToastProvider>
          );
        });
        await settleConnectPageWorkouts();
        await act(async () => {
          root.root.findByProps({ tableId: 'workouts-saved' }).props.bulkActions[0].run(rows);
        });
        await act(async () => {
          root.root.findByProps({ confirmLabel: 'connectPage.workouts.delete' }).props.onConfirm();
        });
        await settleConnectPageWorkouts();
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
          await settleConnectPageWorkouts();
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
          root = createConnectPageWorkouts(phone().wrap(<WorkoutsPage route={route} />));
        });
        await settleConnectPageWorkouts();
        return root;
      }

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
          root = createConnectPageWorkouts(
            phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'saved-1', query: [] }} />)
          );
        });
        await settleConnectPageWorkouts();
        const menu = root.root
          .findAllByType(Menu)
          .find((candidate) => candidate.props.trigger === 'connectPage.workouts.copyFrom')!;
        expect(menu.props.items).toHaveLength(1);
        expect(root.root.findAllByProps({ id: 'set-0-1-reps' }).length).toBe(0);
        await act(async () => {
          menu.props.items[0].onSelect();
        });
        await settleConnectPageWorkouts();
        expect(root.root.findAllByProps({ id: 'set-0-1-reps' }).length).toBeGreaterThan(0);
        await act(async () => root.unmount());
      });

      it('adds a set when Enter is pressed in the last set, and copies the row above on Ctrl+D', async () => {
        globals.document = { activeElement: null, getElementById: () => null };
        const root = await open({ screen: 'workout', id: 'saved-1', query: [] });
        const key = (id: string, event: object) =>
          act(async () => {
            root.root
              .findAllByProps({ id })
              .find((node) => node.props.onKeyDown)!
              .props.onKeyDown({
                key: '',
                altKey: false,
                ctrlKey: false,
                metaKey: false,
                shiftKey: false,
                preventDefault: () => undefined,
                currentTarget: { value: '80', selectionStart: 2, selectionEnd: 2 },
                ...event,
              });
          });
        const present = (id: string) => root.root.findAllByProps({ id }).length > 0;
        expect(present('set-0-1-weight')).toBe(false);
        await key('set-0-0-weight', { key: 'Enter' });
        expect(present('set-0-1-weight')).toBe(true);
        expect(present('set-0-2-weight')).toBe(false);
        await key('set-0-1-weight', { key: 'Enter' });
        expect(present('set-0-2-weight')).toBe(true);
        await act(async () => root.unmount());
      });

      it('opens a copy of a saved workout as a new draft from its menu', async () => {
        const root = await open({ screen: 'workout', id: 'saved-1', query: [] });
        const menu = root.root
          .findAllByType(Menu)
          .find((candidate) => candidate.props.trigger === 'connectPage.workouts.more')!;
        const item = menu.props.items.find(
          (candidate: { id: string }) => candidate.id === 'duplicate'
        );
        const go = jest.spyOn(router, 'go').mockImplementation(() => undefined);
        await act(async () => item.onSelect());
        expect(go).toHaveBeenCalledWith({ screen: 'workout', id: 'new', query: [] });
        go.mockRestore();
        await act(async () => root.unmount());
        const copy = await open({ screen: 'workout', id: 'new', query: [] });
        expect(copy.root.findByProps({ id: 'workout-name' }).props.value).toBe(
          'Pull connectPage.workouts.copySuffix'
        );
        expect(copy.root.findAllByProps({ id: 'set-0-0-reps' }).length).toBeGreaterThan(0);
        await act(async () => copy.unmount());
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
          root = createConnectPageWorkouts(held.wrap(<WorkoutsPage route={route} />));
        });
        await settleConnectPageWorkouts();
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
        expect(root.root.findByProps({ id: 'workout-exercises' }).findAllByType('li')).toHaveLength(
          0
        );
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
        expect(
          builder.root.findByProps({ id: 'workout-exercises' }).findAllByType('li')
        ).toHaveLength(1);
        builder.unmount();
      });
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

      function phoneWithSaved(savedWorkout: () => unknown = () => held) {
        return fakePhone((method: string, params: object) => {
          if (method === 'strength.workouts') return { workouts: [row] };
          if (method === 'strength.workout') return { workout: savedWorkout() };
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
          root = createConnectPageWorkouts(
            <ToastProvider dismissLabel="dismiss">
              {phone.wrap(<WorkoutsPage route={{ screen: 'workout', id: 'saved-3', query: [] }} />)}
            </ToastProvider>
          );
        });
        await settleConnectPageWorkouts();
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
        await settleConnectPageWorkouts();
        expect(phone.callsOf('strength.renameWorkout')).toEqual([]);
        expect(phone.callsOf('strength.saveWorkout').map((call) => call.params)).toEqual([
          { id: 'saved-3', name: 'Pull day', exercises: held.exercises, groups: [] },
        ]);
        await act(async () => root.unmount());
      });

      // One key at a time, as the browser types it: each key is added to what the field shows
      // after the last one, so a key the field drops is lost from the next value as well.
      const fieldOf = (root: ReactTestRenderer, id: string) =>
        root.root.findAll((node) => node.type === TextField && node.props.id === id)[0]!;
      const typeKeys = (root: ReactTestRenderer, id: string, keys: string[]) => {
        for (const key of keys) {
          act(() => {
            const field = fieldOf(root, id);
            field.props.onChange(`${field.props.value}${key}`);
          });
        }
      };
      const clear = (root: ReactTestRenderer, id: string) =>
        act(() => {
          fieldOf(root, id).props.onChange('');
        });

      it('saves a decimal comma typed key by key as the weight it reads, not the digits', async () => {
        const phone = phoneWithSaved();
        const root = await open(phone);
        clear(root, 'set-0-0-weight');
        typeKeys(root, 'set-0-0-weight', ['2', '2', ',', '5']);
        expect(fieldOf(root, 'set-0-0-weight').props.value).toBe('22,5');
        await act(async () => {
          labelled(root, 'connectPage.workouts.save')[0].props.onClick();
        });
        await settleConnectPageWorkouts();
        const saved = phone.callsOf('strength.saveWorkout')[0]!.params as {
          exercises: { sets: unknown[] }[];
        };
        expect(saved.exercises[0]!.sets).toEqual([SET(8, 22.5)]);
        await act(async () => root.unmount());
      });

      it('saves a rest typed as m:ss key by key as the seconds it reads, not the digits', async () => {
        const phone = phoneWithSaved();
        const root = await open(phone);
        clear(root, 'workout-set-rest');
        typeKeys(root, 'workout-set-rest', ['1', ':', '3', '0']);
        expect(fieldOf(root, 'workout-set-rest').props.value).toBe('1:30');
        await act(async () => {
          labelled(root, 'connectPage.workouts.save')[0].props.onClick();
        });
        await settleConnectPageWorkouts();
        const saved = phone.callsOf('strength.saveWorkout')[0]!.params as {
          exercises: { restSecs: number | null }[];
        };
        expect(saved.exercises.map((exercise) => exercise.restSecs)).toEqual([90, 90, 90]);
        await act(async () => root.unmount());
      });

      it('keeps text that does not read on screen, and marks the field when it is left', async () => {
        const phone = phoneWithSaved();
        const root = await open(phone);
        act(() => {
          fieldOf(root, 'set-0-0-weight').props.onChange('abc');
        });
        expect(fieldOf(root, 'set-0-0-weight').props.value).toBe('abc');
        act(() => {
          fieldOf(root, 'set-0-0-weight').props.onBlur?.();
        });
        expect(fieldOf(root, 'set-0-0-weight').props.error).toBeTruthy();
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
        await settleConnectPageWorkouts();
        expect(exerciseNames(root)).toHaveLength(2);
        await act(async () => {
          undoButton(root).props.onClick();
        });
        await settleConnectPageWorkouts();
        const sets = root.root
          .findByProps({ id: 'workout-exercises' })
          .findAllByType('li')
          .map((card) => card.findAllByType('input')[0].props.value);
        expect(sets).toEqual(['8', '10', '12']);
        await act(async () => root.unmount());
      });

      const repsOfFirstSet = (root: ReactTestRenderer) =>
        root.root.findAllByProps({ id: 'set-0-0-reps' }).find((node) => node.props.onCommit)!.props
          .value;
      const editFirstSetReps = (root: ReactTestRenderer, reps: number) =>
        act(async () => {
          root.root
            .findAllByProps({ id: 'set-0-0-reps' })
            .find((node) => node.props.onCommit)!
            .props.onCommit(reps);
        });
      const reconnect = (phone: ReturnType<typeof phoneWithSaved>) =>
        act(async () => {
          phone.queries.disconnected();
          phone.queries.connected();
        });

      it('keeps an unsaved set edit when the phone answers the workout again with equal content', async () => {
        const phone = phoneWithSaved(() => JSON.parse(JSON.stringify(held)));
        const root = await open(phone);
        await editFirstSetReps(root, 12);
        await settleConnectPageWorkouts();
        await reconnect(phone);
        await settleConnectPageWorkouts();
        expect(phone.callsOf('strength.workout').length).toBeGreaterThan(1);
        expect(repsOfFirstSet(root)).toBe(12);
        await act(async () => root.unmount());
      });

      it('takes a saved change the phone answers with when the draft holds no edit', async () => {
        let saved: unknown = held;
        const phone = phoneWithSaved(() => saved);
        const root = await open(phone);
        expect(repsOfFirstSet(root)).toBe(8);
        saved = {
          ...held,
          exercises: [{ ...held.exercises[0]!, sets: [SET(9, 60)] }, ...held.exercises.slice(1)],
        };
        await reconnect(phone);
        await settleConnectPageWorkouts();
        expect(repsOfFirstSet(root)).toBe(9);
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
        await settleConnectPageWorkouts();
        expect(phone.callsOf('strength.deleteWorkout').map((call) => call.params)).toEqual([
          { id: 'saved-3' },
        ]);
        expect(went).toHaveBeenCalledWith({ screen: 'workouts', id: null, query: [] });
        await act(async () => {
          undoButton(root).props.onClick();
        });
        await settleConnectPageWorkouts();
        expect(phone.callsOf('strength.restoreWorkout')).toHaveLength(1);
        await act(async () => root.unmount());
      });

      it('asks the picker for the region chosen on the figure and lists only its rows', async () => {
        const phone = phoneWithSaved();
        const root = await open(phone);
        const figure = root.root.findByType(BodyFigure);
        await act(async () => {
          figure.props.onChoose('biceps');
        });
        await settleConnectPageWorkouts();
        const asks = phone
          .callsOf('strength.picker')
          .map((call) => call.params as { region?: string });
        expect(asks[asks.length - 1].region).toBe('arms');
        const names = pickerRows(root).map((r) => r.findAllByType('td')[0].props.children);
        expect(names).toEqual(['Incline press']);
        await act(async () => root.unmount());
      });
    });
  });
});

describe('connectPages', () => {
  beforeAll(() => {
    useVariant('@mantine/core', 0);
    useVariant('../../../web/connect/download', 0);
    useVariant('@mantine/notifications', 0);
  });

  /**
   * Scenario: the sidebar is the site map's table. Four groups, seventeen entries, each with its
   * address and the letter after `g`. An entry appears with the page that builds it, so the sidebar
   * holds the entries built so far, in the table's order.
   *
   * Expected behaviour: every built entry sits in the table's group, at its place in the order, with
   * its address and chord. Recordings is no sidebar entry: it renders inside Library and marks it,
   * and `g d` still opens it. The top bar's trail starts with the group of the entry the page marks.
   */

  describe('the sidebar against the site map', () => {
    it('lists the built entries in the site map order, group, address and chord', () => {
      const built = entries;
      const expected = SITE_MAP.filter((row) => built.some((entry) => entry.href === row.address));
      expect(built.map((entry) => entry.href)).toEqual(expected.map((row) => row.address));
      for (const row of expected) {
        const entry = built.find((each) => each.href === row.address);
        expect({ address: row.address, chord: entry?.chord, group: entry?.group }).toEqual({
          address: row.address,
          chord: row.chord,
          group: GROUP_TITLE[row.group],
        });
      }
    });

    it('holds every entry it lists, and only those, under a site map address', () => {
      const addresses = new Set(SITE_MAP.map((row) => row.address));
      expect(entries.filter((entry) => !addresses.has(entry.href))).toEqual([]);
    });

    it('keeps the groups in the site map order, the foot last and untitled', () => {
      const order = ['Training', 'Analysis', 'Strength', 'foot'] as const;
      const titles = NAV.map((group) => group.title);
      expect(titles).toEqual(
        order
          .filter((group) => titles.includes(GROUP_TITLE[group] as never))
          .map((g) => GROUP_TITLE[g])
      );
    });

    it('lists no Recordings entry in Training, and no two entries share a chord', () => {
      expect(entries.some((entry) => entry.href === '#/recordings')).toBe(false);
      const chords = entries.map((entry) => entry.chord);
      expect(new Set(chords).size).toBe(chords.length);
    });

    it('sends the digit keys to the first ten entries in sidebar order', () => {
      const first: (NavKey | null)[] = entries.slice(0, 10).map((entry) => entry.key);
      const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map(digitTarget);
      expect(digits).toEqual([...first, ...Array<null>(10 - first.length).fill(null)]);
    });
  });

  describe('the Library page', () => {
    it('puts Library then Settings in the foot group', () => {
      const foot = NAV.find((group) => group.title === null);
      expect(foot?.entries.map((entry) => entry.href)).toEqual(['#/library', '#/settings']);
    });

    it('opens #/library on Status and marks the Library entry', () => {
      const route = parse('#/library');
      expect(pageFor(route)).toMatchObject({ key: 'library', nav: 'library' });
      expect(shownLibrarySection(route.id)).toBe('status');
      expect(shownLibrarySection(parse('#/library/backup').id)).toBe('backup');
    });

    it('marks the Library entry on the recordings pages and keeps their addresses', () => {
      expect(pageFor(parse('#/recordings'))).toMatchObject({ key: 'recordings', nav: 'library' });
      expect(pageFor(parse('#/recording/r1'))).toMatchObject({ key: 'recording', nav: 'library' });
      expect(chordTarget('d')).toBe('recordings');
      expect(pageHref('recordings')).toBe('#/recordings');
    });

    it('lists the six sections in order, Recordings at its own address', () => {
      expect(LIBRARY_SECTIONS.map((section) => section.href)).toEqual([
        '#/library/status',
        '#/library/sources',
        '#/recordings',
        '#/library/import',
        '#/library/export',
        '#/library/backup',
      ]);
    });

    it('is not found for a section it does not have', () => {
      expect(parse('#/library/nowhere').screen).toBe('notfound');
    });
  });

  describe('the top bar trail', () => {
    const groupOf = (hash: string) => navGroup(pageFor(parse(hash)).nav);

    it('starts a page with the group of the entry it marks', () => {
      expect(groupOf('#/activities')).toBe('connectPage.nav.training');
      expect(groupOf('#/activity/a1')).toBe('connectPage.nav.training');
      expect(groupOf('#/insights')).toBe('connectPage.nav.analysis');
      expect(groupOf('#/live')).toBe('connectPage.nav.strength');
      expect(groupOf('#/compare?kind=sections&ids=s1,s2')).toBe('connectPage.nav.training');
    });

    it('names no group for the foot and for a page that marks no entry', () => {
      expect(groupOf('#/settings')).toBeNull();
      expect(groupOf('#/settings/display-settings')).toBeNull();
      expect(groupOf('#/nowhere')).toBeNull();
    });
  });

  describe('the crumbs before the title', () => {
    const words: Record<string, string> = {
      'connectPage.nav.training': 'Training',
      'connectPage.nav.strength': 'Strength',
      'connectPage.strength.heading': 'Strength',
      'connectPage.library.activities': 'Activities',
      'connectPage.screens.settings': 'Settings',
    };
    const say = (key: string) => words[key] ?? key;
    const crumbs = (hash: string, title: string) => trail(pageFor(parse(hash)), title, say);

    it('reads the group, then the pages above, the group as text and the pages as links', () => {
      expect(crumbs('#/activities', 'Activities')).toEqual([{ text: 'Training', href: null }]);
      expect(crumbs('#/activity/a1', 'Morning loop')).toEqual([
        { text: 'Training', href: null },
        { text: 'Activities', href: '#/activities' },
      ]);
    });

    it('drops a group that reads the same as the crumb or title after it', () => {
      expect(crumbs('#/strength', 'Strength')).toEqual([]);
      expect(crumbs('#/live', 'Live session')).toEqual([{ text: 'Strength', href: '#/strength' }]);
    });

    it('gives a foot page only the pages above it', () => {
      expect(crumbs('#/settings', 'Settings')).toEqual([]);
      expect(crumbs('#/settings/display-settings', 'Display')).toEqual([
        { text: 'Settings', href: '#/settings' },
      ]);
    });
  });

  /**
   * The site map's Settings table, in its order. A section appears with the build that makes it, so
   * the list holds the ones built so far in this order, then the rows the site map moves to Library
   * into Devices, which stay until their new home renders them. Garmin, backup, import and export
   * and storage are Library sections, not Settings rows.
   */

  describe('the settings sections against the site map', () => {
    const screens = SETTINGS_SECTIONS.map((section) => section.screen);

    it('lists the built sections in the site map order, ahead of the rows that move away', () => {
      const staying = screens.filter((screen) => !SETTINGS_MOVING.has(screen));
      expect(staying).toEqual(SETTINGS_SITE_MAP.filter((screen) => screens.includes(screen)));
      expect(screens.slice(0, staying.length)).toEqual(staying);
      expect(screens.filter((screen) => !SETTINGS_SITE_MAP.includes(screen))).toEqual(
        screens.filter((screen) => SETTINGS_MOVING.has(screen))
      );
    });

    it('lists no Garmin, backup, import or storage section', () => {
      for (const moved of [
        'garmin-settings',
        'backup-settings',
        'import-export',
        'cache-settings',
        'profile-settings',
      ]) {
        expect(screens).not.toContain(moved);
      }
    });

    it('opens #/settings on the first section, marked and titled as that section', () => {
      const route = parse('#/settings');
      expect(shownSection(route.id)).toBe(screens[0]);
      expect(pane(route.id)).toEqual(pane(screens[0]!));
      expect(pane(route.id).kind).toBe('readable');
    });

    it('keeps a named section, a phone-only screen and an unknown one as their own panes', () => {
      expect(shownSection('map-settings')).toBe('map-settings');
      expect(pane(parse('#/settings/sensor-settings').id).kind).toBe('phone');
      expect(pane(parse('#/settings/no-such-screen').id).kind).toBe('unknown');
    });
  });
});
