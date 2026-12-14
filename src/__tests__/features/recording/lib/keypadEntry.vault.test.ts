import {
  emptyEntry,
  entryText,
  entryValue,
  keypadEntry,
  type KeypadKey,
  type KeypadMode,
} from '@/features/recording/lib/keypadEntry';

function press(mode: KeypadMode, ...keys: KeypadKey[]) {
  return keys.reduce((state, key) => keypadEntry(state, key, mode), emptyEntry);
}

describe('keypadEntry', () => {
  it('ignores a second decimal', () => {
    const state = press('weight', '4', '2', '.', '.', '5');
    expect(entryText(state, 'weight')).toBe('42.5');
    expect(entryValue(state, 'weight')).toBe(42.5);
  });

  it('refuses a decimal for reps and time', () => {
    expect(entryText(press('reps', '1', '.', '2'), 'reps')).toBe('12');
    expect(entryText(press('time', '1', '.', '2'), 'time')).toBe('0:12');
  });

  it('backspaces to empty and reads no value', () => {
    const state = press('reps', '1', '2', 'back', 'back');
    expect(entryText(state, 'reps')).toBe('');
    expect(entryValue(state, 'reps')).toBeUndefined();
    expect(entryValue(keypadEntry(state, 'back', 'reps'), 'reps')).toBeUndefined();
  });

  it('fills time from the right', () => {
    expect(entryText(press('time', '1'), 'time')).toBe('0:01');
    expect(entryText(press('time', '1', '3'), 'time')).toBe('0:13');
    expect(entryText(press('time', '1', '3', '0'), 'time')).toBe('1:30');
    expect(entryValue(press('time', '1', '3', '0'), 'time')).toBe(90);
    expect(entryValue(press('time', '1', '3', '0', 'back'), 'time')).toBe(13);
  });

  it('drops leading zeros and caps the length', () => {
    expect(entryText(press('reps', '0', '0', '7'), 'reps')).toBe('7');
    expect(entryText(press('reps', '1', '2', '3', '4', '5'), 'reps')).toBe('123');
    expect(entryText(press('time', '1', '2', '3', '4', '5'), 'time')).toBe('12:34');
  });

  it('keeps 0.5 typed from a leading decimal', () => {
    expect(entryValue(press('weight', '.', '5'), 'weight')).toBe(0.5);
  });
});
