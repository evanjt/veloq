/**
 * `react-i18next` for suites that assert on translation keys rather than on
 * text. Each spreads the real module, so `Trans`, `initReactI18next` and the
 * rest are still there for anything else in the graph.
 *
 *   jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
 *
 * A suite that renders real text initialises i18n and mocks nothing.
 */

type Values = Record<string, unknown>;

function withT(t: (key: string, arg?: unknown) => unknown) {
  return { ...jest.requireActual('react-i18next'), useTranslation: () => ({ t }) };
}

/** `t` answers the key alone. */
export function keysOnly() {
  return withT((key) => key);
}

/** `t` answers the key, then the interpolation values as JSON when there are any. */
export function keysWithValues() {
  return withT((key, values) => (values ? `${key}:${JSON.stringify(values as Values)}` : key));
}

/** `t` answers a string default where the caller gives one, and the key otherwise. */
export function fallbackOrKey() {
  return withT((key, fallback) => (typeof fallback === 'string' ? fallback : key));
}

/**
 * `fallbackOrKey`, except that interpolation values are written after the key as JSON, as
 * `keysWithValues` does, so a suite can assert the count a plural string was given.
 */
export function fallbackOrKeyWithValues() {
  return withT((key, arg) => {
    if (typeof arg === 'string') return arg;
    return arg ? `${key}:${JSON.stringify(arg as Values)}` : key;
  });
}

/**
 * `t` answers the key alone, except for the keys given, which answer what their function
 * returns for the interpolation values. For a suite that asserts on one string's value.
 */
export function keysExcept(answers: Record<string, (values: Values) => string>) {
  return withT((key, values) => (answers[key] ? answers[key](values as Values) : key));
}
