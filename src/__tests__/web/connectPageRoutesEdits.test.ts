/**
 * Scenario: the section, route and activity panes send the engine's edits, and
 * the edits that can be reversed offer the undo a toast shows.
 *
 * Expected behaviour: each edit is sent as the one write method it names. A
 * refusal returns the engine's text. An edit that changes something offers a
 * notice and an undo that sends the edit which puts back what it changed; an
 * edit nothing reverts offers neither.
 */

import type { Optimistic } from '../../../web/connect/query';
import methods from '../../../web/connect/methods.json';
import {
  applyEdit,
  callOf,
  invalidatesOf,
  undoOf,
  WRITE_POLICY,
  type Edit,
} from '../../../web/connect/routesEdits';

const EDITS: [Edit, string, object][] = [
  [
    { kind: 'renameSection', id: 's1', name: 'Hill', was: 'Col' },
    'section.rename',
    { id: 's1', name: 'Hill' },
  ],
  [{ kind: 'setLift', id: 's1', isLift: true }, 'section.setLift', { id: 's1', isLift: true }],
  [{ kind: 'accept', id: 's1' }, 'section.accept', { id: 's1' }],
  [{ kind: 'acceptMany', ids: ['s1', 's2'] }, 'section.acceptMany', { ids: ['s1', 's2'] }],
  [{ kind: 'setEnabled', id: 's1', enabled: true }, 'section.enable', { id: 's1' }],
  [{ kind: 'setEnabled', id: 's1', enabled: false }, 'section.disable', { id: 's1' }],
  [
    { kind: 'setEnabledMany', ids: ['s1', 's2'], enabled: false },
    'section.setEnabledMany',
    { ids: ['s1', 's2'], enabled: false },
  ],
  [{ kind: 'deleteSection', id: 's1' }, 'section.delete', { id: 's1' }],
  [
    { kind: 'sectionPass', id: 's1', activityId: 'a1', excluded: true },
    'section.excludeActivity',
    { id: 's1', activityId: 'a1' },
  ],
  [
    { kind: 'sectionPass', id: 's1', activityId: 'a1', excluded: false },
    'section.includeActivity',
    { id: 's1', activityId: 'a1' },
  ],
  [
    { kind: 'renameRoute', id: 'r1', name: 'Loop', was: 'Lap' },
    'route.rename',
    { id: 'r1', name: 'Loop' },
  ],
  [
    { kind: 'routePass', id: 'r1', activityId: 'a1', excluded: true },
    'route.excludeActivity',
    { id: 'r1', activityId: 'a1' },
  ],
  [
    { kind: 'routePass', id: 'r1', activityId: 'a1', excluded: false },
    'route.includeActivity',
    { id: 'r1', activityId: 'a1' },
  ],
  [
    { kind: 'heatmap', activityId: 'a1', hidden: true },
    'heatmap.setHidden',
    { activityId: 'a1', hidden: true },
  ],
  [
    { kind: 'heatmapMany', activityIds: ['a1', 'a2'], hidden: true },
    'heatmap.setHiddenMany',
    { activityIds: ['a1', 'a2'], hidden: true },
  ],
  [
    { kind: 'correctSets', activityId: 's1', setOrders: [3, 4], category: 28, name: 3 },
    'strength.correctSets',
    { activityId: 's1', setOrders: [3, 4], category: 28, name: 3 },
  ],
  [
    { kind: 'revertSets', activityId: 's1', setOrders: [3] },
    'strength.revertSets',
    { activityId: 's1', setOrders: [3] },
  ],
  [
    { kind: 'activityEdit', activityId: 'a1', edit: { name: 'Gravel loop' }, was: {} },
    'activity.setEdit',
    { activityId: 'a1', edit: { name: 'Gravel loop' } },
  ],
];

describe('applyEdit', () => {
  it.each(EDITS)('sends %j as %s', async (edit, method, params) => {
    expect(callOf(edit)).toEqual({ method, params });
    const sent: unknown[] = [];
    const outcome = await applyEdit(async (m, p) => {
      sent.push([m, p]);
      return { ok: true };
    }, edit);
    expect(outcome).toEqual({ ok: true });
    expect(sent).toEqual([[method, params]]);
  });

  it('returns the engine refusal text', async () => {
    const outcome = await applyEdit(
      async () => {
        throw new Error('that name is already taken');
      },
      { kind: 'renameSection', id: 's1', name: 'Hill', was: 'Col' }
    );
    expect(outcome).toEqual({ ok: false, refusal: 'that name is already taken' });
  });

  vaultIt('treats ok false as a refusal with no text', async () => {
    const outcome = await applyEdit(async () => ({ ok: false }), { kind: 'accept', id: 's1' });
    expect(outcome).toEqual({ ok: false, refusal: '' });
  });

  it('passes the notice and an undo that sends the reverse edit', async () => {
    const calls: [string, unknown, unknown][] = [];
    await applyEdit(
      async (method, params, options) => {
        calls.push([method, params, options]);
        return { ok: true };
      },
      { kind: 'heatmap', activityId: 'a1', hidden: true }
    );
    const [method, params, options] = calls[0] as [
      string,
      object,
      { notice: string; undo: () => unknown },
    ];
    expect(method).toBe('heatmap.setHidden');
    expect(params).toEqual({ activityId: 'a1', hidden: true });
    expect(options.notice).toBe('connectPage.undo.hidden');
    expect(options.undo()).toEqual({
      method: 'heatmap.setHidden',
      params: { activityId: 'a1', hidden: false },
    });
  });

  it('sends many activities as one write whose undo is the same write with the flag inverted', async () => {
    const calls: [string, unknown, unknown][] = [];
    await applyEdit(
      async (method, params, options) => {
        calls.push([method, params, options]);
        return { ok: true };
      },
      { kind: 'heatmapMany', activityIds: ['a1', 'a2', 'a3'], hidden: true }
    );
    expect(calls).toHaveLength(1);
    const [method, params, options] = calls[0] as [
      string,
      object,
      { notice: string; invalidates: string[]; undo: () => unknown },
    ];
    expect(method).toBe('heatmap.setHiddenMany');
    expect(params).toEqual({ activityIds: ['a1', 'a2', 'a3'], hidden: true });
    expect(options.notice).toBe('connectPage.undo.hidden');
    expect(options.invalidates).toEqual(['activity.detail']);
    expect(options.undo()).toEqual({
      method: 'heatmap.setHiddenMany',
      params: { activityIds: ['a1', 'a2', 'a3'], hidden: false },
    });
  });

  it('sends many accepts as one write whose undo takes back the sections the phone accepted', async () => {
    const calls: [string, unknown, unknown][] = [];
    await applyEdit(
      async (method, params, options) => {
        calls.push([method, params, options]);
        return { ok: true };
      },
      { kind: 'acceptMany', ids: ['s1', 's2', 's3'] }
    );
    expect(calls).toHaveLength(1);
    const [method, params, options] = calls[0] as [
      string,
      object,
      { notice: string; undo: (params: object, result: object) => unknown },
    ];
    expect(method).toBe('section.acceptMany');
    expect(params).toEqual({ ids: ['s1', 's2', 's3'] });
    expect(options.notice).toBe('connectPage.undo.accepted');
    expect(options.undo(params, { ok: true, ids: ['s1', 's3'] })).toEqual({
      method: 'section.unaccept',
      params: { ids: ['s1', 's3'] },
    });
  });

  it('names the reads a heatmap edit changes', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'heatmap', activityId: 'a1', hidden: true }
    );
    expect(calls[0][2]).toMatchObject({ invalidates: ['activity.detail'] });
  });

  it('shows a rename at once in the section detail it changes', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'renameSection', id: 's1', name: 'Hill', was: 'Col' }
    );
    const options = calls[0][2] as { optimistic: Optimistic[] };
    expect(options.optimistic).toHaveLength(1);
    const [change] = options.optimistic;
    expect(change.method).toBe('section.detail');
    expect(change.args).toEqual({ id: 's1' });
    const shown = change.update(
      { section: { name: 'Col' }, activityRows: [], excludedActivityIds: [] } as never,
      undefined as never
    ) as { section: { name: string } };
    expect(shown.section.name).toBe('Hill');
  });

  it('shows a rename at once in the route detail it changes', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'renameRoute', id: 'r1', name: 'Loop', was: 'Lap' }
    );
    const options = calls[0][2] as { optimistic: Optimistic[] };
    expect(options.optimistic).toEqual([
      expect.objectContaining({ method: 'route.detail', args: { id: 'r1' } }),
    ]);
    const shown = options.optimistic[0].update(
      { group: { customName: 'Lap' }, excludedAttempts: [] } as never,
      undefined as never
    ) as { group: { customName: string } };
    expect(shown.group.customName).toBe('Loop');
  });

  it('moves an excluded pass out of the section rows at once', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'sectionPass', id: 's1', activityId: 'a1', excluded: true }
    );
    const options = calls[0][2] as { optimistic: Optimistic[] };
    const [change] = options.optimistic;
    expect(change.method).toBe('section.detail');
    const shown = change.update(
      {
        section: { name: 'Col' },
        activityRows: [{ activityId: 'a1' }, { activityId: 'a2' }],
        excludedActivityIds: ['gone'],
      } as never,
      undefined as never
    ) as { activityRows: { activityId: string }[]; excludedActivityIds: string[] };
    expect(shown.activityRows.map((row) => row.activityId)).toEqual(['a2']);
    expect(shown.excludedActivityIds).toEqual(['gone', 'a1']);
  });

  it('takes an included pass off the route excluded list at once', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'routePass', id: 'r1', activityId: 'a1', excluded: false }
    );
    const options = calls[0][2] as { optimistic: Optimistic[] };
    expect(options.optimistic[0].method).toBe('route.detail');
    const shown = options.optimistic[0].update(
      {
        group: { customName: 'Loop' },
        excludedAttempts: [
          { activityId: 'a1', name: 'One', date: 1, movingTime: 2 },
          { activityId: 'gone', name: 'Two', date: 3, movingTime: 4 },
        ],
      } as never,
      undefined as never
    ) as { excludedAttempts: { activityId: string }[] };
    expect(shown.excludedAttempts.map((row) => row.activityId)).toEqual(['gone']);
  });

  vaultIt('sends no undo for an edit nothing reverts', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'accept', id: 's1' }
    );
    expect((calls[0][2] as { undo?: unknown }).undo).toBeUndefined();
  });
});

describe('undoOf', () => {
  it.each<[Edit, string, Edit]>([
    [
      { kind: 'renameRoute', id: 'r1', name: 'Loop', was: 'Lap' },
      'connectPage.undo.renamed',
      { kind: 'renameRoute', id: 'r1', name: 'Lap', was: 'Loop' },
    ],
    [
      { kind: 'renameSection', id: 's1', name: 'Hill', was: 'Col' },
      'connectPage.undo.renamed',
      { kind: 'renameSection', id: 's1', name: 'Col', was: 'Hill' },
    ],
    [
      { kind: 'sectionPass', id: 's1', activityId: 'a1', excluded: true },
      'connectPage.undo.excluded',
      { kind: 'sectionPass', id: 's1', activityId: 'a1', excluded: false },
    ],
    [
      { kind: 'routePass', id: 'r1', activityId: 'a1', excluded: false },
      'connectPage.undo.included',
      { kind: 'routePass', id: 'r1', activityId: 'a1', excluded: true },
    ],
    [
      { kind: 'heatmap', activityId: 'a1', hidden: false },
      'connectPage.undo.shown',
      { kind: 'heatmap', activityId: 'a1', hidden: true },
    ],
    [
      { kind: 'setEnabledMany', ids: ['s1', 's2'], enabled: false },
      'connectPage.undo.sectionsHidden',
      { kind: 'setEnabledMany', ids: ['s1', 's2'], enabled: true },
    ],
    [
      { kind: 'setEnabledMany', ids: ['s1', 's2'], enabled: true },
      'connectPage.undo.sectionsShown',
      { kind: 'setEnabledMany', ids: ['s1', 's2'], enabled: false },
    ],
    [
      { kind: 'setReference', id: 'r1', activityId: 'a2', was: 'a1' },
      'connectPage.undo.reference',
      { kind: 'setReference', id: 'r1', activityId: 'a1', was: 'a2' },
    ],
    [
      { kind: 'activityEdit', activityId: 'a1', edit: { name: 'Gravel loop' }, was: { rpe: 4 } },
      'connectPage.undo.activityEdited',
      { kind: 'activityEdit', activityId: 'a1', edit: { rpe: 4 }, was: { name: 'Gravel loop' } },
    ],
    [
      { kind: 'resetReference', id: 'r1', was: 'a1' },
      'connectPage.undo.reference',
      { kind: 'setReference', id: 'r1', activityId: 'a1', was: null },
    ],
  ])('offers the reverse of %j with its notice', (edit, notice, reverse) => {
    expect(undoOf(edit)).toEqual({ notice, reverse });
  });

  vaultIt('offers nothing when the route had no reference to go back to', () => {
    expect(undoOf({ kind: 'setReference', id: 'r1', activityId: 'a2', was: null })).toBeNull();
    expect(undoOf({ kind: 'resetReference', id: 'r1', was: null })).toBeNull();
  });

  vaultIt('offers nothing for an edit nothing reverts', () => {
    expect(undoOf({ kind: 'accept', id: 's1' })).toBeNull();
  });
});

describe('invalidatesOf', () => {
  const named = (edit: Edit): string[] => {
    const matcher = invalidatesOf(edit);
    if (typeof matcher === 'function') throw new Error('an edit names its reads, not a test');
    return [...matcher];
  };
  const known = new Set((methods as { methods: { name: string }[] }).methods.map((m) => m.name));

  it('asks again the route reads for a route rename and none of another screen', () => {
    const reads = named({ kind: 'renameRoute', id: 'r1', name: 'Loop', was: 'Lap' });
    expect(reads).toEqual(expect.arrayContaining(['routes.screen', 'route.detail']));
    expect(reads).not.toContain('fitness.screen');
    expect(reads).not.toContain('section.detail');
    expect(reads).not.toContain('strength.workouts');
  });

  it('asks again the section reads for a section edit and not the route detail', () => {
    const reads = named({ kind: 'sectionPass', id: 's1', activityId: 'a1', excluded: true });
    expect(reads).toEqual(expect.arrayContaining(['routes.screen', 'section.detail']));
    expect(reads).not.toContain('route.detail');
    expect(reads).not.toContain('fitness.screen');
  });

  it.each(EDITS.map(([edit]) => [edit.kind, edit] as const))(
    'names only reads the engine serves for %s',
    (_kind, edit) => {
      const reads = named(edit);
      expect(reads.length).toBeGreaterThan(0);
      for (const read of reads) expect(known.has(read)).toBe(true);
    }
  );

  it('names the strength reads a correction changes, and its undo sends the revert of the same sets', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'correctSets', activityId: 's1', setOrders: [3, 4], category: 28, name: 3 }
    );
    const options = calls[0][2] as { invalidates: string[]; notice: string; undo: () => unknown };
    expect(options.invalidates).toEqual(
      expect.arrayContaining(['activity.exerciseSets', 'activity.detail', 'strength.screen'])
    );
    expect(options.notice).toBe('connectPage.undo.exercise');
    expect(options.undo()).toEqual({
      method: 'strength.revertSets',
      params: { activityId: 's1', setOrders: [3, 4] },
    });
  });

  it('gives a revert no undo, since the exercise it drops is not kept', async () => {
    const calls: unknown[][] = [];
    await applyEdit(
      async (...args) => {
        calls.push(args);
        return { ok: true };
      },
      { kind: 'revertSets', activityId: 's1', setOrders: [3] }
    );
    const options = calls[0][2] as { invalidates: string[]; undo?: unknown };
    expect(options.undo).toBeUndefined();
    expect(options.invalidates).toContain('activity.exerciseSets');
  });
});

describe('label edits', () => {
  const sent = async (edit: Edit) => {
    const calls: [string, unknown, unknown][] = [];
    await applyEdit(async (method, params, options) => {
      calls.push([method, params, options]);
      return { ok: true };
    }, edit);
    return calls[0] as [
      string,
      object,
      {
        notice: string;
        noticeValues?: object;
        invalidates: string[];
        undo: (p: unknown, r: unknown) => unknown;
      },
    ];
  };

  it.each<[Edit, string, object]>([
    [
      { kind: 'labels', activityIds: ['a1', 'a2'], add: ['gravel'], remove: ['road'] },
      'activity.setLabels',
      { activityIds: ['a1', 'a2'], add: ['gravel'], remove: ['road'] },
    ],
    [
      { kind: 'renameLabel', from: 'gravel', to: 'dirt', merges: false },
      'labels.rename',
      { from: 'gravel', to: 'dirt' },
    ],
    [{ kind: 'removeLabel', label: 'gravel' }, 'labels.remove', { label: 'gravel' }],
  ])('sends %j as %s', (edit, method, params) => {
    expect(callOf(edit)).toEqual({ method, params });
  });

  it('names the reads a label change asks again', () => {
    for (const edit of [
      { kind: 'labels', activityIds: ['a1'], add: ['x'], remove: [] },
      { kind: 'renameLabel', from: 'x', to: 'y', merges: false },
      { kind: 'removeLabel', label: 'x' },
    ] satisfies Edit[]) {
      const named = invalidatesOf(edit) as string[];
      expect(named).toEqual(
        expect.arrayContaining(['labels.list', 'activity.detail', 'feed.labelTotals'])
      );
    }
  });

  it('takes an added label back from the activities that gained it, not the ones that held it', async () => {
    const [method, , options] = await sent({
      kind: 'labels',
      activityIds: ['a1', 'a2', 'a3'],
      add: ['gravel'],
      remove: [],
    });
    expect(method).toBe('activity.setLabels');
    expect(options.notice).toBe('connectPage.undo.labelled');
    const result = { changes: [{ label: 'Gravel', added: true, activityIds: ['a1', 'a3'] }] };
    expect(options.undo({}, result)).toEqual({
      method: 'activity.setLabels',
      params: { activityIds: ['a1', 'a3'], add: [], remove: ['Gravel'] },
    });
  });

  it('puts a removed label back on the activities that lost it, with the spelling the library holds', async () => {
    const [, , options] = await sent({
      kind: 'labels',
      activityIds: ['a1', 'a2'],
      add: [],
      remove: ['gravel'],
    });
    const result = { changes: [{ label: 'Gravel', added: false, activityIds: ['a2'] }] };
    expect(options.undo({}, result)).toEqual({
      method: 'activity.setLabels',
      params: { activityIds: ['a2'], add: ['Gravel'], remove: [] },
    });
  });

  it('sends one undo write per distinct set of activities, merging labels that changed the same ones', async () => {
    const [, , options] = await sent({
      kind: 'labels',
      activityIds: ['a1', 'a2'],
      add: ['x', 'y', 'z'],
      remove: [],
    });
    const result = {
      changes: [
        { label: 'x', added: true, activityIds: ['a1', 'a2'] },
        { label: 'y', added: true, activityIds: ['a1'] },
        { label: 'z', added: true, activityIds: ['a2', 'a1'] },
      ],
    };
    expect(options.undo({}, result)).toEqual([
      {
        method: 'activity.setLabels',
        params: { activityIds: ['a1', 'a2'], add: [], remove: ['x', 'z'] },
      },
      { method: 'activity.setLabels', params: { activityIds: ['a1'], add: [], remove: ['y'] } },
    ]);
  });

  it('offers no undo when the write changed nothing', async () => {
    const [, , options] = await sent({
      kind: 'labels',
      activityIds: ['a1'],
      add: ['x'],
      remove: [],
    });
    expect(options.undo({}, { changes: [] })).toBeNull();
  });

  it('renames back when nothing was merged, and offers no undo for a merge', async () => {
    const plain = await sent({ kind: 'renameLabel', from: 'a', to: 'b', merges: false });
    expect(plain[2].notice).toBe('connectPage.undo.labelRenamed');
    expect(plain[2].undo({}, { activityIds: ['a1'] })).toEqual({
      method: 'labels.rename',
      params: { from: 'b', to: 'a' },
    });
    const merged = await sent({ kind: 'renameLabel', from: 'a', to: 'b', merges: true });
    expect(merged[2].undo).toBeUndefined();
  });

  it('puts a removed label back on the activities the answer named', async () => {
    const [, , options] = await sent({ kind: 'removeLabel', label: 'gravel' });
    expect(options.notice).toBe('connectPage.undo.labelRemoved');
    expect(options.undo({}, { activityIds: ['a1', 'a4'] })).toEqual({
      method: 'activity.setLabels',
      params: { activityIds: ['a1', 'a4'], add: ['gravel'], remove: [] },
    });
    expect(options.undo({}, { activityIds: [] })).toBeNull();
  });

  it('names the label and the count in each label notice', async () => {
    const labelled = await sent({
      kind: 'labels',
      activityIds: ['a1', 'a2', 'a3'],
      add: ['gravel'],
      remove: [],
    });
    expect(labelled[2].noticeValues).toEqual({ count: 3 });
    const renamed = await sent({ kind: 'renameLabel', from: 'a', to: 'b', merges: false });
    expect(renamed[2].noticeValues).toEqual({ from: 'a', to: 'b' });
    const removed = await sent({ kind: 'removeLabel', label: 'gravel', count: 4 });
    expect(removed[2].noticeValues).toEqual({ label: 'gravel', count: 4 });
  });

  it('lists every label write in the policy table', () => {
    for (const name of ['activity.setLabels', 'labels.rename', 'labels.remove']) {
      expect(Object.keys(WRITE_POLICY)).toContain(name);
    }
    expect(methods.methods.filter((m) => m.name.includes('abel') && m.write)).toHaveLength(3);
  });
});
