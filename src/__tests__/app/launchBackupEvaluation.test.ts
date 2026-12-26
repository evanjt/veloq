const evaluated: string[] = [];

jest.mock('@/features/settings/lib/backup/backup', () => {
  evaluated.push('backup');
  return {};
});

describe('launch module graph', () => {
  // backup.ts is heavy and only an export or import needs it, so a cold launch must not load it.
  it('does not evaluate backup.ts when the launch module loads', () => {
    jest.isolateModules(() => {
      require('@/composition/launch');
    });
    expect(evaluated).toEqual([]);
  });
});
