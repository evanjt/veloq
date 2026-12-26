/**
 * Scenario: the activity, route and section screens all share a GPX file, and
 * the route and section screens also share a FIT course, through one hook. The
 * athlete has asked for the start and end of tracks near home to stay out of
 * exports.
 *
 * Expected behaviour: the file is the one the engine built, under the name the
 * engine chose, nothing is shared when the trim leaves too little, and nothing
 * is shared when the engine cannot answer.
 */

import { renderHook, act } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useGpxExport } from '@/features/settings/hooks/useGpxExport';
import { shareFile, shareFileBytes } from '@/shared/native/shareFile';
import { settings } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('@/shared/native/shareFile', () => ({
  shareFile: jest.fn(),
  shareFileBytes: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockShare = shareFile as jest.MockedFunction<typeof shareFile>;
const mockShareBytes = shareFileBytes as jest.MockedFunction<typeof shareFileBytes>;

async function run() {
  const { result } = await renderHook(() => useGpxExport());
  await act(async () => {
    await result.current.exportGpx({ id: 'a1' });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(settings.getSetting).mockReturnValue('0');
});

/** Start an export that is waiting on the question, without waiting for it to settle. */
async function startAsking(call: () => Promise<void>): Promise<{ pending: Promise<void> }> {
  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    pending = call();
  });
  // Boxed, because an async function returning a promise would wait for the export itself.
  return { pending };
}

/** Press the dialog button the athlete would, by its label, and let the export finish. */
async function answer(pending: Promise<void>, label: string) {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((b) => b.text === label);
  await act(async () => {
    await button?.onPress?.();
    await pending;
  });
}

/** Dismiss the dialog by back or a scrim tap, and let the export finish. */
async function dismiss(pending: Promise<void>) {
  const options = jest.mocked(Alert.alert).mock.calls.at(-1)?.[3];
  await act(async () => {
    options?.onDismiss?.();
    await pending;
  });
}

describe('before the athlete has said whether to leave the start and end out', () => {
  beforeEach(() => {
    jest.mocked(settings.getSetting).mockReturnValue(undefined);
    jest
      .mocked(settings.buildActivityGpxFile)
      .mockReturnValue({ filename: 'Morning_ride.gpx', content: '<gpx/>' });
  });

  it('asks before building anything, and shares nothing when it is dismissed', async () => {
    const { result } = await renderHook(() => useGpxExport());
    const { pending } = await startAsking(() => result.current.exportGpx({ id: 'a1' }));

    expect(Alert.alert).toHaveBeenCalledWith(
      'export.privacyAskTitle',
      'export.privacyAskMessage',
      expect.any(Array),
      expect.anything()
    );
    expect(settings.buildActivityGpxFile).not.toHaveBeenCalled();
    expect(mockShare).not.toHaveBeenCalled();

    await dismiss(pending);

    expect(settings.buildActivityGpxFile).not.toHaveBeenCalled();
    expect(mockShare).not.toHaveBeenCalled();
    expect(settings.setSettings).not.toHaveBeenCalled();
  });

  it('stores a no-home trim and shares when the athlete leaves the ends out', async () => {
    const { result } = await renderHook(() => useGpxExport());
    const { pending } = await startAsking(() => result.current.exportGpx({ id: 'a1' }));
    expect(mockShare).not.toHaveBeenCalled();
    await answer(pending, 'export.privacyAskLeaveOut');

    expect(settings.setSettings).toHaveBeenCalledWith([
      { key: '__export_privacy_radius_m', value: '250' },
      { key: '__export_home_chosen', value: '1' },
    ]);
    expect(mockShare).toHaveBeenCalledTimes(1);
  });

  it('stores a zero radius and shares when the athlete chooses the whole track', async () => {
    const { result } = await renderHook(() => useGpxExport());
    const { pending } = await startAsking(() => result.current.exportGpx({ id: 'a1' }));
    expect(mockShare).not.toHaveBeenCalled();
    await answer(pending, 'export.privacyAskWhole');

    expect(settings.setSettings).toHaveBeenCalledWith([
      { key: '__export_privacy_radius_m', value: '0' },
    ]);
    expect(mockShare).toHaveBeenCalledTimes(1);
  });

  it('asks before a route GPX is built, and shares nothing when it is dismissed', async () => {
    jest
      .mocked(settings.buildRouteGpxFile)
      .mockReturnValueOnce({ filename: 'Lake_loop.gpx', content: '<gpx/>' });
    const { result } = await renderHook(() => useGpxExport());

    const { pending } = await startAsking(() =>
      result.current.exportRouteGpx('g1', { sport: 'Ride' })
    );

    expect(Alert.alert).toHaveBeenCalledWith(
      'export.privacyAskTitle',
      'export.privacyAskMessage',
      expect.any(Array),
      expect.anything()
    );
    expect(settings.buildRouteGpxFile).not.toHaveBeenCalled();
    expect(mockShare).not.toHaveBeenCalled();

    await dismiss(pending);

    expect(settings.buildRouteGpxFile).not.toHaveBeenCalled();
    expect(mockShare).not.toHaveBeenCalled();
    expect(settings.setSettings).not.toHaveBeenCalled();
  });

  it('shares the route GPX once the athlete leaves the ends out', async () => {
    jest
      .mocked(settings.buildRouteGpxFile)
      .mockReturnValueOnce({ filename: 'Lake_loop.gpx', content: '<gpx/>' });
    const { result } = await renderHook(() => useGpxExport());
    const { pending } = await startAsking(() =>
      result.current.exportRouteGpx('g1', { sport: 'Ride' })
    );
    expect(settings.buildRouteGpxFile).not.toHaveBeenCalled();

    await answer(pending, 'export.privacyAskLeaveOut');

    expect(settings.buildRouteGpxFile).toHaveBeenCalledWith('g1', 'Ride');
    expect(mockShare).toHaveBeenCalledTimes(1);
  });

  it('asks before a route FIT course is built, and shares nothing when it is dismissed', async () => {
    // No queued return: a dismissed ask builds nothing, and an unread queue would leak to the next test.
    const { result } = await renderHook(() => useGpxExport());

    const { pending } = await startAsking(() =>
      result.current.exportRouteFit('g1', { sport: 'Ride' })
    );

    expect(Alert.alert).toHaveBeenCalledWith(
      'export.privacyAskTitle',
      'export.privacyAskMessage',
      expect.any(Array),
      expect.anything()
    );
    expect(settings.buildRouteFitCourse).not.toHaveBeenCalled();
    expect(mockShareBytes).not.toHaveBeenCalled();

    await dismiss(pending);

    expect(settings.buildRouteFitCourse).not.toHaveBeenCalled();
    expect(mockShareBytes).not.toHaveBeenCalled();
  });

  it('does not ask a section export', async () => {
    jest.mocked(settings.buildSectionGpxFile).mockReturnValue({ filename: 's.gpx', content: '' });
    const { result } = await renderHook(() => useGpxExport());
    await act(async () => {
      await result.current.exportSectionGpx('s1', {});
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockShare).toHaveBeenCalledTimes(1);
  });
});

it('does not ask once an answer is stored', async () => {
  jest
    .mocked(settings.buildActivityGpxFile)
    .mockReturnValueOnce({ filename: 'a.gpx', content: '<gpx/>' });

  await run();

  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockShare).toHaveBeenCalledTimes(1);
});

it('shares the file the engine built for the activity id, named as the engine named it', async () => {
  jest
    .mocked(settings.buildActivityGpxFile)
    .mockReturnValueOnce({ filename: 'Morning_ride.gpx', content: '<gpx/>' });

  await run();

  expect(settings.buildActivityGpxFile).toHaveBeenCalledWith('a1');
  expect(mockShare).toHaveBeenCalledWith({
    content: '<gpx/>',
    name: 'Morning_ride.gpx',
    kind: 'gpx',
    anchor: undefined,
  });
});

it('shares nothing and says why when the trim leaves too little of the track', async () => {
  jest.mocked(settings.buildActivityGpxFile).mockReturnValueOnce(null);

  await run();

  expect(mockShare).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith(
    'export.failedTitle',
    'export.gpxTrimmedAway',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
});

it('shares nothing when the engine cannot answer', async () => {
  jest.mocked(settings.buildActivityGpxFile).mockImplementationOnce(() => {
    throw new Error('Engine not ready');
  });

  await run();

  expect(mockShare).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith(
    'export.failedTitle',
    'export.error',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
});

describe('a route or section shared by its id', () => {
  it('hands the engine the route id and shares the file it built', async () => {
    jest
      .mocked(settings.buildRouteGpxFile)
      .mockReturnValueOnce({ filename: 'Lake_loop.gpx', content: '<gpx/>' });
    const { result } = await renderHook(() => useGpxExport());

    await act(async () => {
      await result.current.exportRouteGpx('g1', { sport: 'Ride' });
    });

    expect(settings.buildRouteGpxFile).toHaveBeenCalledWith('g1', 'Ride');
    expect(mockShare).toHaveBeenCalledWith({
      content: '<gpx/>',
      name: 'Lake_loop.gpx',
      kind: 'gpx',
      anchor: undefined,
    });
  });

  it('hands the engine the section id and shares nothing when the trim leaves too little', async () => {
    jest.mocked(settings.buildSectionGpxFile).mockReturnValueOnce(null);
    const { result } = await renderHook(() => useGpxExport());

    await act(async () => {
      await result.current.exportSectionGpx('sec-1', { sport: 'Ride' });
    });

    expect(settings.buildSectionGpxFile).toHaveBeenCalledWith('sec-1', 'Ride');
    expect(mockShare).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'export.failedTitle',
      'export.gpxTrimmedAway',
      undefined,
      expect.objectContaining({ cancelable: true })
    );
  });
});

describe('a route or section FIT course shared by its id', () => {
  it('shares the engine bytes unchanged, as a fit file the engine named', async () => {
    const content = new Uint8Array([0x0e, 0x10, 0xff]).buffer;
    jest.mocked(settings.buildRouteFitCourse).mockReturnValueOnce({
      filename: 'Lake_loop.fit',
      content,
    });
    const { result } = await renderHook(() => useGpxExport());

    await act(async () => {
      await result.current.exportRouteFit('g1', { sport: 'Ride' });
    });

    expect(settings.buildRouteFitCourse).toHaveBeenCalledWith('g1', 'Ride');
    expect(mockShareBytes).toHaveBeenCalledTimes(1);
    const shared = jest.mocked(shareFileBytes).mock.calls[0][0];
    expect(shared.bytes).toBe(content);
    expect(shared).toMatchObject({ name: 'Lake_loop.fit', kind: 'fit', anchor: undefined });
    expect(mockShare).not.toHaveBeenCalled();
  });

  it('shares nothing and says why when the trim leaves too little of a section', async () => {
    jest.mocked(settings.buildSectionFitCourse).mockReturnValueOnce(null);
    const { result } = await renderHook(() => useGpxExport());

    await act(async () => {
      await result.current.exportSectionFit('sec-1', { sport: 'Ride' });
    });

    expect(settings.buildSectionFitCourse).toHaveBeenCalledWith('sec-1', 'Ride');
    expect(mockShareBytes).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'export.failedTitle',
      'export.gpxTrimmedAway',
      undefined,
      expect.objectContaining({ cancelable: true })
    );
  });
});

describe('an activity shared as FIT by its id', () => {
  async function runFit() {
    const { result } = await renderHook(() => useGpxExport());
    await act(async () => {
      await result.current.exportFit({ id: 'a1' });
    });
  }

  it('shares the bytes the engine wrote, named as the engine named them', async () => {
    const content = new Uint8Array([14, 16, 1, 2]).buffer;
    jest
      .mocked(settings.buildActivityFitFile)
      .mockReturnValueOnce({ filename: 'Morning_ride.fit', content });

    await runFit();

    expect(settings.buildActivityFitFile).toHaveBeenCalledWith('a1');
    expect(mockShareBytes).toHaveBeenCalledWith({
      bytes: content,
      name: 'Morning_ride.fit',
      kind: 'fit',
      anchor: undefined,
    });
  });

  it('shares nothing when the engine builds no file, and says why', async () => {
    jest.mocked(settings.buildActivityFitFile).mockReturnValueOnce(null);

    await runFit();

    expect(mockShareBytes).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'export.failedTitle',
      'export.gpxTrimmedAway',
      undefined,
      expect.objectContaining({ cancelable: true })
    );
  });

  it('reports the FIT failure when the engine cannot answer', async () => {
    jest.mocked(settings.buildActivityFitFile).mockImplementationOnce(() => {
      throw new Error('Engine not ready');
    });

    await runFit();

    expect(mockShareBytes).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'export.failedTitle',
      'export.fitError',
      undefined,
      expect.objectContaining({ cancelable: true })
    );
  });
});

/**
 * Scenario: the export sheet lists a GPX row and a FIT row and shows progress on the one chosen.
 *
 * Expected behaviour: while a FIT course is being shared the hook names the format in progress as
 * `fit`, and reports no format once it settles, so only the FIT row shows busy.
 */
it('names the format being shared while a route FIT export runs', async () => {
  let release: () => void = () => undefined;
  jest.mocked(settings.buildRouteFitCourse).mockReturnValueOnce({
    filename: 'Route.fit',
    content: new ArrayBuffer(1),
  });
  mockShareBytes.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
  const { result } = await renderHook(() => useGpxExport());
  expect(result.current.exportingKind).toBeNull();

  let pending: Promise<void> = Promise.resolve();
  await act(async () => {
    pending = result.current.exportRouteFit('g1', {});
  });
  expect(result.current.exportingKind).toBe('fit');
  expect(result.current.exporting).toBe(true);

  await act(async () => {
    release();
    await pending;
  });
  expect(result.current.exportingKind).toBeNull();
  expect(settings.buildRouteGpxFile).not.toHaveBeenCalled();
});
