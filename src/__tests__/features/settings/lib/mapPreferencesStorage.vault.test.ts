import {
  DEFAULT_PREFERENCES,
  migrateBooleanTerrain,
  parseStoredOverrides,
  parseStoredPreferences,
} from '@/features/settings/lib/mapPreferencesStorage';

describe('migrateBooleanTerrain', () => {
  it('turns a legacy boolean default into a mode', () => {
    expect(migrateBooleanTerrain({ terrain3DDefault: true }).terrain3DMode).toBe('always');
    expect(migrateBooleanTerrain({ terrain3DDefault: false }).terrain3DMode).toBe('off');
  });

  it('turns legacy per-type booleans into modes and skips unknown types', () => {
    const { terrain3DModeByType } = migrateBooleanTerrain({
      terrain3DByType: { Ride: true, Run: false, NotAType: true },
    });
    expect(terrain3DModeByType).toEqual({ Ride: 'always', Run: 'off' });
  });

  it('keeps a valid current mode and falls back to the default for junk', () => {
    expect(migrateBooleanTerrain({ terrain3DMode: 'off' }).terrain3DMode).toBe('off');
    expect(migrateBooleanTerrain({ terrain3DMode: 'sideways' }).terrain3DMode).toBe(
      DEFAULT_PREFERENCES.terrain3DMode
    );
  });

  it('drops invalid per-type modes', () => {
    const { terrain3DModeByType } = migrateBooleanTerrain({
      terrain3DModeByType: { Ride: 'smart', Run: 'bad' },
    });
    expect(terrain3DModeByType).toEqual({ Ride: 'smart' });
  });
});

describe('parseStoredPreferences', () => {
  it('returns null for junk and for a missing or invalid default style', () => {
    expect(parseStoredPreferences(null)).toBeNull();
    expect(parseStoredPreferences('text')).toBeNull();
    expect(parseStoredPreferences({})).toBeNull();
    expect(parseStoredPreferences({ defaultStyle: 'neon' })).toBeNull();
  });

  it('migrates a legacy boolean terrain value', () => {
    const parsed = parseStoredPreferences({ defaultStyle: 'dark', terrain3DDefault: true });
    expect(parsed?.terrain3DMode).toBe('always');
    expect(parsed?.defaultStyle).toBe('dark');
    expect(parsed?.smartFallback).toBe('theme');
  });
});

describe('parseStoredOverrides', () => {
  it('keeps valid entries and drops empty or invalid ones', () => {
    expect(
      parseStoredOverrides(
        JSON.stringify({ a: { style: 'dark' }, b: { terrain3D: false }, c: { style: 'x' }, d: 3 })
      )
    ).toEqual({ a: { style: 'dark' }, b: { terrain3D: false } });
  });

  it('returns an empty record for invalid JSON', () => {
    expect(parseStoredOverrides('{oops')).toEqual({});
  });
});
