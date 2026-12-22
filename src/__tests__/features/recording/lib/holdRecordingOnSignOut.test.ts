import {
  heldRideStart,
  holdRecordingOnSignOut,
  resumeHeldRecordingForAthlete,
} from '@/features/recording/lib/holdRecordingOnSignOut';
import { saveRecordingBackup } from '@/features/recording/lib/storage/recordingBackup';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';

// The library's own id differs from the account id, as it does for a real
// account: the owner of a recording is the library, whichever account is in.
const LIBRARY = 'lib-9';
const OTHER_LIBRARY = 'lib-2';

const mockLoadBackup = jest.fn(async () => null);
const mockResumeBackup = jest.fn(async () => '/recording/review');
const mockRestoreBackup = jest.fn((_backup: unknown) => '/recording/review');
const mockLibraryHoldsRide = jest.fn((_backup: unknown) => false);

const mockEndSurfaces = jest.fn();
jest.mock('@/features/recording/lib/strengthSurfaces', () => ({
  endStrengthSurfaces: () => mockEndSurfaces(),
}));

jest.mock('@/features/recording/lib/recordingOwner', () => ({
  recordingOwnerId: () => 'lib-9',
  ownLibraryId: () => 'lib-9',
  useRecordingOwner: () => 'lib-9',
  connectedIntervalsAccount: () => null,
}));

jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
  saveRecordingBackup: jest.fn(async () => true),
  loadRecordingBackup: () => mockLoadBackup(),
}));
jest.mock('@/features/recording/lib/restoreRecordingBackup', () => ({
  resumeRecordingBackup: () => mockResumeBackup(),
  restoreRecordingBackup: (backup: unknown) => mockRestoreBackup(backup),
  libraryHoldsRide: (backup: unknown) => mockLibraryHoldsRide(backup),
}));

function startLiveRide(): void {
  useRecordingStore.getState().startRecording('Ride', 'gps');
}

function savedBackup(): unknown {
  return (saveRecordingBackup as jest.Mock).mock.calls[0]?.[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadBackup.mockResolvedValue(null);
  mockResumeBackup.mockResolvedValue('/recording/review');
  mockLibraryHoldsRide.mockReturnValue(false);
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
});

it('stops and holds a live ride for the library without opening review', async () => {
  useRecordingStore.getState().startRecording('Ride', 'gps');
  useRecordingStore.getState().addGpsPoint({
    latitude: 47,
    longitude: 8,
    altitude: 400,
    accuracy: 5,
    speed: 1,
    heading: 0,
    timestamp: Date.now(),
  });
  await holdRecordingOnSignOut(LIBRARY);

  expect(saveRecordingBackup).toHaveBeenCalledWith(
    expect.objectContaining({
      athleteId: LIBRARY,
      status: 'stopped',
      streams: expect.objectContaining({ latlng: [[47, 8]] }),
    })
  );
  expect(useRecordingStore.getState().status).toBe('idle');
});

it('keeps a stopped ride in memory when its backup cannot be written', async () => {
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  startLiveRide();
  await holdRecordingOnSignOut(LIBRARY);
  expect(useRecordingStore.getState().status).toBe('stopped');
  expect(useRecordingStore.getState().athleteId).toBe(LIBRARY);
});

it('takes the strength workout off the lock screen even with no ride', async () => {
  await holdRecordingOnSignOut(null);
  expect(mockEndSurfaces).toHaveBeenCalled();
});

it('does not hold a live ride of another library', async () => {
  startLiveRide();
  await holdRecordingOnSignOut(OTHER_LIBRARY);
  expect(saveRecordingBackup).not.toHaveBeenCalled();
  expect(useRecordingStore.getState().status).toBe('recording');
});

it('does not turn a manual entry into a stopped ride on sign-out', async () => {
  useRecordingStore.getState().startRecording('Yoga', 'manual');
  await holdRecordingOnSignOut(LIBRARY);
  expect(saveRecordingBackup).not.toHaveBeenCalled();
  expect(useRecordingStore.getState().status).toBe('idle');
});

it('reopens a held ride for the library after sign-in to the same account', async () => {
  startLiveRide();
  await holdRecordingOnSignOut(LIBRARY);
  mockLoadBackup.mockResolvedValueOnce(savedBackup() as never);
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBe('/recording/review');
  expect(mockResumeBackup).toHaveBeenCalledTimes(1);
});

it('keeps a live ride of the library when a different account signs in', async () => {
  startLiveRide();
  useAuthStore.setState({ athleteId: 'i5', isAuthenticated: true });
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBeNull();
  expect(useRecordingStore.getState().status).toBe('recording');
  expect(saveRecordingBackup).not.toHaveBeenCalled();
  expect(mockRestoreBackup).not.toHaveBeenCalled();
});

it('keeps a failed-write ride from another library and reopens it for its owner', async () => {
  startLiveRide();
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  await holdRecordingOnSignOut(LIBRARY);
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  expect(await resumeHeldRecordingForAthlete(OTHER_LIBRARY)).toBeNull();
  expect(useRecordingStore.getState().status).toBe('idle');
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBe('/recording/review');
  expect(mockRestoreBackup).toHaveBeenCalledWith(expect.objectContaining({ athleteId: LIBRARY }));
});

it('does not keep in memory a ride whose backup was written', async () => {
  startLiveRide();
  expect(await resumeHeldRecordingForAthlete(OTHER_LIBRARY)).toBeNull();
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBeNull();
  expect(mockRestoreBackup).not.toHaveBeenCalled();
});

it('opens a stopped backup for its library after relaunch', async () => {
  mockLoadBackup.mockResolvedValueOnce({ athleteId: LIBRARY, status: 'stopped' } as never);
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBe('/recording/review');
  expect(mockResumeBackup).toHaveBeenCalledTimes(1);
});

it('names a ride held for the library once its session has ended', async () => {
  startLiveRide();
  const startTime = useRecordingStore.getState().startTime;
  await holdRecordingOnSignOut(LIBRARY);
  useAuthStore.setState({ athleteId: null, isAuthenticated: false });
  mockLoadBackup.mockResolvedValueOnce(savedBackup() as never);
  expect(await heldRideStart(LIBRARY)).toBe(startTime);
});

it('names no ride for a library that holds none', async () => {
  startLiveRide();
  await holdRecordingOnSignOut(LIBRARY);
  mockLoadBackup.mockResolvedValueOnce(savedBackup() as never);
  expect(await heldRideStart(OTHER_LIBRARY)).toBeNull();
});

it('opens the new library’s ride while retaining an unwritable prior ride in memory', async () => {
  startLiveRide();
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  await holdRecordingOnSignOut(LIBRARY);
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  mockLoadBackup.mockResolvedValueOnce({ athleteId: OTHER_LIBRARY, status: 'stopped' } as never);
  expect(await resumeHeldRecordingForAthlete(OTHER_LIBRARY)).toBe('/recording/review');
  expect(useRecordingStore.getState().status).toBe('idle');
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBe('/recording/review');
  expect(mockRestoreBackup).toHaveBeenCalledWith(expect.objectContaining({ athleteId: LIBRARY }));
});

it('drops a ride held in memory that the library holds, and still opens a backup of another', async () => {
  startLiveRide();
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  await holdRecordingOnSignOut(LIBRARY);
  (saveRecordingBackup as jest.Mock).mockResolvedValueOnce(false);
  expect(await resumeHeldRecordingForAthlete(OTHER_LIBRARY)).toBeNull();

  mockLibraryHoldsRide.mockReturnValue(true);
  mockLoadBackup.mockResolvedValueOnce({ athleteId: LIBRARY, status: 'stopped' } as never);
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBe('/recording/review');
  expect(mockRestoreBackup).not.toHaveBeenCalled();
  expect(mockResumeBackup).toHaveBeenCalledTimes(1);

  mockLibraryHoldsRide.mockReturnValue(false);
  expect(await resumeHeldRecordingForAthlete(LIBRARY)).toBeNull();
  expect(mockRestoreBackup).not.toHaveBeenCalled();
});

it('does not reset a new ride after a slow sign-out backup finishes', async () => {
  let finishWrite!: (saved: boolean) => void;
  (saveRecordingBackup as jest.Mock).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishWrite = resolve;
      })
  );
  startLiveRide();
  const pending = holdRecordingOnSignOut(LIBRARY);
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true });
  useRecordingStore.getState().startRecording('Run', 'gps');
  finishWrite(true);
  await pending;
  expect(useRecordingStore.getState().activityType).toBe('Run');
});

it('does not reset a new ride after a slow cross-library hold finishes', async () => {
  let finishWrite!: (saved: boolean) => void;
  (saveRecordingBackup as jest.Mock).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishWrite = resolve;
      })
  );
  startLiveRide();
  useRecordingStore.getState().stopRecording();
  const pending = resumeHeldRecordingForAthlete(OTHER_LIBRARY);
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true });
  useRecordingStore.getState().startRecording('Run', 'gps');
  finishWrite(true);
  await pending;
  expect(useRecordingStore.getState().activityType).toBe('Run');
});
