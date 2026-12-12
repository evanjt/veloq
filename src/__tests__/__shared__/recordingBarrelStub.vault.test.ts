/**
 * Scenario: a suite replaces `@/features/recording` with the barrel stub and reads the names a
 * production module imports through the barrel.
 *
 * Expected behaviour: every runtime export of the real barrel resolves to a defined value through
 * the stub; a name the barrel does not export throws instead of answering undefined; interop
 * probes such as `__esModule` and `then` still answer undefined.
 */
import { withRecordingOverrides } from './recordingBarrelStub';

describe('recording barrel stub', () => {
  it('resolves every runtime export of the real barrel to a defined value', () => {
    const barrel = withRecordingOverrides();
    const names = Object.keys(jest.requireActual('@/features/recording'));

    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => barrel[name] === undefined)).toEqual([]);
  });

  it('throws on a name the barrel does not export', () => {
    const barrel = withRecordingOverrides();

    expect(() => barrel.noSuchRecordingExport).toThrow('noSuchRecordingExport');
  });

  it('answers undefined for interop probes', () => {
    const barrel = withRecordingOverrides();

    expect(barrel.__esModule).toBeUndefined();
    expect(barrel.default).toBeUndefined();
    expect(barrel.then).toBeUndefined();
  });

  it('returns the same export on every read', () => {
    const barrel = withRecordingOverrides();

    expect(barrel.FAB_VISIBILITY_START).toBe(barrel.FAB_VISIBILITY_START);
    expect(barrel.FAB_VISIBILITY_START).toBeDefined();
  });
});
