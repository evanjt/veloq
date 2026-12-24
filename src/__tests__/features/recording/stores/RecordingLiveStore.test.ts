/**
 * Scenario: the live store decides what counts as the phone's heading. A course is taken only
 * from a fix that carries a real one while the athlete is moving.
 *
 * Expected behaviour: a fix with no course, a negative one, or one at a standstill does not
 * replace the course held from a moving fix. The held course is dropped once it is older than the
 * hold, and until a moving fix gives a course again the heading is null.
 */

import {
  HEADING_HOLD_MS,
  MIN_COURSE_SPEED_MPS,
  useRecordingLiveStore,
} from '@/features/recording/stores/RecordingLiveStore';

const here = { latitude: 51.5, longitude: -0.12 };
const moving = MIN_COURSE_SPEED_MPS + 2;
const store = () => useRecordingLiveStore.getState();

describe('RecordingLiveStore heading', () => {
  let now: number;

  beforeEach(() => {
    now = 1_700_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    store().reset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('takes the course of a moving fix, due north included', () => {
    store().setFix(here, 5, 0, moving);
    expect(store().heading).toBe(0);

    store().setFix(here, 5, 180, moving);
    expect(store().heading).toBe(180);
  });

  it('takes no course from a fix whose course is negative', () => {
    store().setFix(here, 5, -1, moving);
    expect(store().heading).toBeNull();
  });

  it('takes no course from a fix at or below the speed floor', () => {
    store().setFix(here, 5, 90, MIN_COURSE_SPEED_MPS);
    expect(store().heading).toBeNull();

    store().setFix(here, 5, 90, 0);
    expect(store().heading).toBeNull();
  });

  it('takes no course from a fix that gives no speed', () => {
    store().setFix(here, 5, 90, null);
    expect(store().heading).toBeNull();
  });

  it('keeps the moving course through a standing fix that reads north', () => {
    store().setFix(here, 5, 180, moving);
    now += 1_000;
    store().setFix(here, 5, 0, 0);
    expect(store().heading).toBe(180);
  });

  it('keeps the moving course through a fix with a negative course', () => {
    store().setFix(here, 5, 180, moving);
    now += 1_000;
    store().setFix(here, 5, -1, null);
    expect(store().heading).toBe(180);
  });

  it('holds the last course up to the hold, then holds null', () => {
    store().setFix(here, 5, 180, moving);

    now += HEADING_HOLD_MS - 1;
    store().setFix(here, 5, -1, null);
    expect(store().heading).toBe(180);

    now += 2;
    store().setFix(here, 5, -1, null);
    expect(store().heading).toBeNull();
  });

  it('takes a new course once the hold has lapsed', () => {
    store().setFix(here, 5, 180, moving);
    now += HEADING_HOLD_MS + 1;
    store().setFix(here, 5, -1, null);
    expect(store().heading).toBeNull();

    store().setFix(here, 5, 45, moving);
    expect(store().heading).toBe(45);
  });

  it('forgets the held course on reset', () => {
    store().setFix(here, 5, 180, moving);
    store().reset();

    now += 1;
    store().setFix(here, 5, -1, null);
    expect(store().heading).toBeNull();
  });
});
