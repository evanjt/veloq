/**
 * One module mocked a different way in each `describe` of a test file.
 *
 * Jest takes one factory per module per file, so two suites that mock a module differently cannot
 * share a file on their own. This gives the module one stand-in whose every read goes to the variant
 * the running `describe` selected, built from that suite's own factory the first time it is read:
 *
 *     jest.mock('expo-router', () =>
 *       require('../__shared__/moduleVariants').variants('expo-router', [
 *         () => ({ useRouter: () => mockRouter }),
 *         () => jest.requireActual('expo-router'),
 *       ])
 *     );
 *
 *     describe('with a router spy', () => {
 *       beforeAll(() => useVariant('expo-router', 0));
 *     });
 *
 * Variant `initial`, 0 unless given, is the one in force until a `describe` selects another, which
 * covers the imports the file makes when it loads. The file calls `afterAll(settleVariants)` at its
 * top level, so after its last case each stand-in answers with the variant read last, and a timer a
 * suite leaves running reads a module built while the suite ran, not one a factory would build once
 * the test environment is gone. The selection is held on the test file's global object, so it
 * survives `jest.resetModules()`, and a reset registry builds each variant afresh, as it would a
 * factory.
 */

type Variant = Record<PropertyKey, unknown>;

const SELECTED = Symbol.for('moduleVariants.selected');
const LAST_READ = Symbol.for('moduleVariants.lastRead');

function held(symbol: symbol): Map<string, number> {
  const holder = globalThis as unknown as Record<symbol, Map<string, number> | undefined>;
  holder[symbol] ??= new Map();
  return holder[symbol];
}

const selected = () => held(SELECTED);

/** Select variant `index` of `key` for the reads that follow. */
export function useVariant(key: string, index: number): void {
  selected().set(key, index);
}

/** Select, for every stand-in, the variant it was read through last. */
export function settleVariants(): void {
  for (const [key, index] of held(LAST_READ)) selected().set(key, index);
}

/** The module stand-in: every read, write and listing goes to the selected variant. */
export function variants(key: string, factories: (() => unknown)[], initial = 0): Variant {
  const built = new Map<number, Variant>();
  const current = (): Variant => {
    const index = selected().get(key) ?? initial;
    if (!built.has(index)) built.set(index, factories[index]() as Variant);
    held(LAST_READ).set(key, index);
    return built.get(index) as Variant;
  };
  return new Proxy({} as Variant, {
    get(_target, property) {
      const variant = current();
      // An ES module import reads `default` from a module marked `__esModule`, and the whole
      // object otherwise, so the stand-in is always marked and answers `default` that way.
      if (property === '__esModule') return true;
      if (property === 'default') return variant?.__esModule ? variant.default : variant;
      return variant?.[property];
    },
    set(_target, property, value) {
      current()[property] = value;
      return true;
    },
    has(_target, property) {
      return property === '__esModule' || property in current();
    },
    ownKeys() {
      return Reflect.ownKeys(current());
    },
    getOwnPropertyDescriptor(_target, property) {
      const descriptor = Reflect.getOwnPropertyDescriptor(current(), property);
      return descriptor && { ...descriptor, configurable: true };
    },
    defineProperty(_target, property, descriptor) {
      return Reflect.defineProperty(current(), property, descriptor);
    },
    deleteProperty(_target, property) {
      return Reflect.deleteProperty(current(), property);
    },
  });
}

/**
 * A handle on a mock function that a module variant owns. A name bound as the file loads, such as
 * `const mockSave = save as jest.Mock`, holds the function of the variant in force then. This reads
 * the function through `read` on every access, so a `describe` that selected another variant
 * drives and inspects that variant's function.
 */
export function liveMock<T extends jest.Mock>(read: () => T): T {
  return new Proxy(function liveMock() {}, {
    get: (_target, property) => (read() as unknown as Record<PropertyKey, unknown>)[property],
    apply: (_target, thisArg, args) => Reflect.apply(read(), thisArg, args),
  }) as unknown as T;
}
