/**
 * Scenario: the remote build host keeps one cargo target cache per tree, each
 * 8 to 20 GB, and nothing removed them, so its root disk filled and every run
 * failed partway through a toolchain install or a package extract.
 *
 * Expected behaviour: before a run, below a free-space floor, the caches idle
 * longer than the age limit are pruned oldest first until free space reaches a
 * high-water mark, never one a running container holds and never the tree
 * being run. When pruning cannot lift free space over the floor the run is
 * refused, naming the largest idle caches, and no container starts. Each tree
 * is keyed on the machine it is sent from as well as its directory name, so
 * two machines with a tree of the same name never share a build directory.
 */

const { planPreflight } = require('../../../scripts/lib/remote-build-prune.js');

const GB = 1024 ** 3;
const HOUR = 3600;
const NOW = 1_800_000_000;
const LIMITS = {
  floor: 30 * GB,
  mark: 80 * GB,
  maxIdle: 24 * HOUR,
  now: NOW,
  self: 'orchard-slot2',
};

const slot = (name: string, sizeGb: number, idleHours: number, busy = false) => ({
  name,
  size: sizeGb * GB,
  lastWrite: NOW - idleHours * HOUR,
  busy,
});

describe('planPreflight', () => {
  it('prunes idle caches oldest first until the mark is reached, never a busy one', () => {
    const slots = [
      slot('orchard-slot5', 18, 30),
      slot('orchard-slot6', 20, 500, true),
      slot('orchard-slot7', 15, 90),
      slot('orchard-slot8', 12, 48),
      slot('orchard-slot9', 30, 26),
    ];
    const plan = planPreflight({ ...LIMITS, free: 10 * GB, slots });
    // 10 + 15 (90 h) + 12 (48 h) + 18 (30 h) = 55, + 30 (26 h) = 85 reaches 80.
    expect(plan.prune).toEqual([
      'orchard-slot7',
      'orchard-slot8',
      'orchard-slot5',
      'orchard-slot9',
    ]);
    expect(plan.refuse).toBeNull();
  });

  it('stops as soon as the mark is reached', () => {
    const slots = [slot('orchard-slot7', 52, 90), slot('orchard-slot8', 40, 48)];
    expect(planPreflight({ ...LIMITS, free: 29 * GB, slots }).prune).toEqual(['orchard-slot7']);
  });

  it('never selects a cache younger than the age limit or the tree being run', () => {
    const slots = [
      slot('orchard-slot2', 40, 300),
      slot('orchard-slot3', 40, 23),
      slot('orchard-slot4', 5, 25),
    ];
    const plan = planPreflight({ ...LIMITS, free: 20 * GB, slots });
    expect(plan.prune).toEqual(['orchard-slot4']);
    expect(plan.refuse).toMatch(/25\.0 GB free/);
    expect(plan.refuse).toMatch(/orchard-slot3 40\.0 GB idle 23 h/);
    expect(plan.refuse).not.toMatch(/orchard-slot[24] /);
  });

  it('refuses, naming the largest idle caches, when nothing is prunable below the floor', () => {
    const slots = [
      slot('orchard-slot3', 9, 2),
      slot('orchard-slot4', 19, 5),
      slot('orchard-slot5', 40, 1, true),
    ];
    const plan = planPreflight({ ...LIMITS, free: 2 * GB, slots });
    expect(plan.prune).toEqual([]);
    expect(plan.refuse).toMatch(/2\.0 GB free/);
    expect(plan.refuse).toMatch(/orchard-slot4 19\.0 GB idle 5 h/);
    expect(plan.refuse).toMatch(/orchard-slot3 9\.0 GB idle 2 h/);
    expect(plan.refuse!.indexOf('orchard-slot4')).toBeLessThan(
      plan.refuse!.indexOf('orchard-slot3')
    );
    expect(plan.refuse).not.toMatch(/orchard-slot5/);
  });

  it('prunes what it can and still refuses when that leaves free space under the floor', () => {
    const slots = [slot('orchard-slot3', 5, 50), slot('orchard-slot4', 19, 5)];
    const plan = planPreflight({ ...LIMITS, free: 2 * GB, slots });
    expect(plan.prune).toEqual(['orchard-slot3']);
    expect(plan.refuse).toMatch(/7\.0 GB free/);
    expect(plan.refuse).toMatch(/orchard-slot4/);
  });
});
