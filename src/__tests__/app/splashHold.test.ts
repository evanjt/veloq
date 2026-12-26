const mockPrevent = jest.fn();
const mockHide = jest.fn();
const mockSetOptions = jest.fn();

jest.mock('expo-splash-screen', () => ({
  ...jest.requireActual('expo-splash-screen'),
  preventAutoHideAsync: (...args: unknown[]) => mockPrevent(...args),
  hideAsync: (...args: unknown[]) => mockHide(...args),
  setOptions: (...args: unknown[]) => mockSetOptions(...args),
}));

function load() {
  let mod: typeof import('@/shared/app/splash');
  jest.isolateModules(() => {
    mod = require('@/shared/app/splash');
  });
  return mod!;
}

describe('splash hold', () => {
  beforeEach(() => {
    mockPrevent.mockReset().mockResolvedValue(undefined);
    mockHide.mockReset().mockResolvedValue(undefined);
    mockSetOptions.mockReset();
  });

  it('survives a rejected hold and a rejected hide', async () => {
    mockPrevent.mockRejectedValue(new Error('no splash'));
    mockHide.mockRejectedValue(new Error('already hidden'));
    const { releaseSplash } = load();
    expect(() => releaseSplash()).not.toThrow();
    await Promise.resolve();
  });

  it('runs work queued for after the splash only once the splash is released', () => {
    const { releaseSplash, afterSplash } = load();
    const work = jest.fn();
    afterSplash(work);
    expect(work).not.toHaveBeenCalled();

    releaseSplash();
    releaseSplash();
    expect(work).toHaveBeenCalledTimes(1);

    const late = jest.fn();
    afterSplash(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('still hides when setting the fade throws', () => {
    mockSetOptions.mockImplementation(() => {
      throw new Error('no native module');
    });
    const { releaseSplash } = load();
    releaseSplash();
    expect(mockSetOptions).toHaveBeenCalledTimes(1);
    expect(mockHide).toHaveBeenCalledTimes(1);
  });
});

describe('splash release gate', () => {
  const base = { appReady: true, authLoading: false, signedIn: true, feedSettled: false };

  it('holds a signed-in launch until the first feed read settles', () => {
    const { shouldReleaseSplash } = load();
    expect(shouldReleaseSplash(base)).toBe(false);
    expect(shouldReleaseSplash({ ...base, feedSettled: true })).toBe(true);
  });

  it('releases a launch with no feed to wait for as soon as it is ready', () => {
    const { shouldReleaseSplash } = load();
    expect(shouldReleaseSplash({ ...base, signedIn: false })).toBe(true);
  });

  it('holds while the app is not ready or the session is still loading', () => {
    const { shouldReleaseSplash } = load();
    expect(shouldReleaseSplash({ ...base, appReady: false, feedSettled: true })).toBe(false);
    expect(shouldReleaseSplash({ ...base, authLoading: true, signedIn: false })).toBe(false);
  });
});
