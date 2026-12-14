/**
 * The keys of the set editor's keypad as a pure reducer. The entry is the digits typed so far: a
 * first key starts from nothing, so it replaces the value shown. A time takes digits only and
 * fills from the right, so 1, 3, 0 reads 1:30.
 */

export type KeypadMode = 'weight' | 'reps' | 'time';
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back';

export interface KeypadState {
  /** The digits typed, with at most one decimal point for a weight. */
  text: string;
}

export const emptyEntry: KeypadState = { text: '' };

const MAX_DIGITS: Record<KeypadMode, number> = { weight: 6, reps: 3, time: 4 };

export function keypadEntry(state: KeypadState, key: KeypadKey, mode: KeypadMode): KeypadState {
  if (key === 'back') return { text: state.text.slice(0, -1) };
  if (key === '.') {
    if (mode !== 'weight' || state.text.includes('.')) return state;
    return { text: `${state.text === '' ? '0' : state.text}.` };
  }
  if (state.text.length >= MAX_DIGITS[mode]) return state;
  // A zero before a digit is no digit at all: 007 reads 7, while 0.5 keeps its zero.
  const base = state.text === '0' ? '' : state.text;
  return { text: `${base}${key}` };
}

/** The entry as it is drawn: a time as m:ss, the rest as typed. Empty while nothing is typed. */
export function entryText(state: KeypadState, mode: KeypadMode): string {
  if (state.text === '') return '';
  if (mode !== 'time') return state.text;
  const digits = state.text.padStart(3, '0');
  return `${Number(digits.slice(0, -2))}:${digits.slice(-2)}`;
}

/** The number the entry stands for: kilograms or pounds, a count, or seconds. None when empty. */
export function entryValue(state: KeypadState, mode: KeypadMode): number | undefined {
  if (state.text === '') return undefined;
  if (mode === 'time') {
    const digits = state.text.padStart(3, '0');
    return Number(digits.slice(0, -2)) * 60 + Number(digits.slice(-2));
  }
  const value = Number(state.text.endsWith('.') ? state.text.slice(0, -1) : state.text);
  return Number.isFinite(value) ? value : undefined;
}
