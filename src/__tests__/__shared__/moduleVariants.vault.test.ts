/**
 * Scenario: test files that mock one module in different ways are merged into one file, each file's
 * cases in its own block, and the module's stand-in answers with the variant the running block
 * selected.
 *
 * Expected behaviour: reads, writes and spies reach the selected variant; the initial variant
 * answers before any block selects one; a variant is built once, on its first read; once settled
 * after a block, a stand-in answers with the variant read last, so a timer left running reads a
 * module that was built; and a selection survives a module registry reset.
 */
import { settleVariants, useVariant, variants } from './moduleVariants';

type Stand = Record<string, unknown>;

function standIn(key: string, initial?: number) {
  const builds = [0, 0, 0];
  const factories = [
    () => {
      builds[0]++;
      return { name: () => 'first', __esModule: true, default: 'first default' };
    },
    () => {
      builds[1]++;
      return { name: () => 'second' };
    },
    () => {
      builds[2]++;
      return { name: () => 'third', shared: 1 };
    },
  ];
  const module = variants(key, factories, initial) as Stand;
  return { module, builds };
}

const call = (module: Stand) => (module.name as () => string)();

describe('before any block selects a variant', () => {
  it('answers with variant 0', () => {
    const { module } = standIn('unselected-module');
    expect(call(module)).toBe('first');
  });

  it('answers with the initial variant it was given', () => {
    const { module } = standIn('initial-module', 2);
    expect(call(module)).toBe('third');
  });
});

describe('a selected variant', () => {
  it('answers every read until another is selected', () => {
    const { module } = standIn('selected-module');
    useVariant('selected-module', 1);
    expect(call(module)).toBe('second');
    useVariant('selected-module', 2);
    expect(call(module)).toBe('third');
    expect(module.shared).toBe(1);
  });

  it('is built once, on its first read, and not when it is selected', () => {
    const { module, builds } = standIn('built-module');
    useVariant('built-module', 1);
    expect(builds).toEqual([0, 0, 0]);
    call(module);
    call(module);
    useVariant('built-module', 2);
    expect(builds).toEqual([0, 1, 0]);
  });

  it('takes writes and spies, and keeps them to itself', () => {
    const { module } = standIn('written-module');
    useVariant('written-module', 1);
    const spy = jest.spyOn(module as { name: () => string }, 'name').mockReturnValue('spied');
    expect(call(module)).toBe('spied');
    useVariant('written-module', 2);
    expect(call(module)).toBe('third');
    useVariant('written-module', 1);
    expect(call(module)).toBe('spied');
    spy.mockRestore();
    expect(call(module)).toBe('second');
  });

  it('lists its own keys', () => {
    const { module } = standIn('listed-module');
    useVariant('listed-module', 2);
    expect(Object.keys(module).sort()).toEqual(['name', 'shared']);
    expect('shared' in module).toBe(true);
  });
});

describe('an ES module import of the stand-in', () => {
  it('reads the default export of a variant marked as an ES module', () => {
    const { module } = standIn('default-module');
    expect(module.__esModule).toBe(true);
    expect(module.default).toBe('first default');
  });

  it('reads a variant not marked as an ES module whole, as its default', () => {
    const { module } = standIn('whole-module');
    useVariant('whole-module', 1);
    expect(call(module.default as Stand)).toBe('second');
  });
});

describe('a stand-in settled after a block', () => {
  let module: Stand = {};
  let builds: number[] = [];

  describe('a block that reads one variant and selects another it never reads', () => {
    ({ module, builds } = standIn('late-module'));
    afterAll(settleVariants);

    it('reads variant 0, then selects variant 1', () => {
      expect(call(module)).toBe('first');
      useVariant('late-module', 1);
    });
  });

  it('answers with the variant read last, and builds none afresh', () => {
    expect(call(module)).toBe('first');
    expect(builds).toEqual([1, 0, 0]);
  });
});

describe('a module registry reset', () => {
  it('keeps the selection for the stand-in built afresh', () => {
    useVariant('reset-module', 1);
    jest.resetModules();
    const fresh = jest.requireActual<typeof import('./moduleVariants')>('./moduleVariants');
    const module = fresh.variants('reset-module', [
      () => ({ v: 'a' }),
      () => ({ v: 'b' }),
    ]) as Stand;
    expect(module.v).toBe('b');
  });
});
