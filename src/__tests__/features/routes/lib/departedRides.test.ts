import { Alert } from 'react-native';
import {
  MAX_NAMED_RIDES,
  announceDepartedRides,
  departedRideLines,
} from '@/features/routes/lib/departedRides';

const t = ((key: string, options?: Record<string, string>) =>
  options ? `${key}|${options.name}|${options.date}` : key) as never;

const ride = { activityId: 'a1', name: 'Morning ride', date: 1_710_200_000 };

describe('departedRideLines', () => {
  it('has no lines when nothing left', () => {
    expect(departedRideLines([], t)).toEqual([]);
  });

  it('names every ride, and counts none, when there are few', () => {
    const counted = jest.fn(t);
    const rides = Array.from({ length: MAX_NAMED_RIDES }, (_, index) => ({
      ...ride,
      activityId: `a${index}`,
      name: `Ride ${index}`,
    }));

    expect(departedRideLines(rides, counted as never)).toHaveLength(MAX_NAMED_RIDES);
    expect(counted).not.toHaveBeenCalledWith('sections.mergeDroppedMore', expect.anything());
  });

  it('names the first few rides and counts the rest, so a long list stays on screen', () => {
    const counted = jest.fn(t);
    const rides = Array.from({ length: 40 }, (_, index) => ({
      ...ride,
      activityId: `a${index}`,
      name: `Ride ${index}`,
    }));

    const lines = departedRideLines(rides, counted as never);

    expect(lines).toHaveLength(MAX_NAMED_RIDES + 1);
    expect(lines[0]).toMatch(/^sections\.rideLeft\|Ride 0\|/);
    expect(lines[MAX_NAMED_RIDES - 1]).toMatch(/^sections\.rideLeft\|Ride 4\|/);
    expect(counted).toHaveBeenLastCalledWith('sections.mergeDroppedMore', {
      count: 40 - MAX_NAMED_RIDES,
    });
  });

  /**
   * The engine stamps the athlete's wall clock as UTC, so the day a ride is named by is the day of
   * those components whatever zone the device is in. Jest freezes the process zone, so the bug only
   * shows where the process zone is not UTC (`TZ=Australia/Sydney npx jest ...`); on a UTC runner
   * these pass before and after the fix.
   */
  describe('the date a ride is named by', () => {
    /** 5 March 2026 at the given wall-clock time, stamped as UTC the way the engine stores it. */
    const rideAt = (hour: number, minute = 0) => Date.UTC(2026, 2, 5, hour, minute) / 1000;

    it.each([
      ['an evening ride', 20, 0],
      ['a ride just before midnight', 23, 30],
      ['an early ride', 2, 0],
    ])('names %s by the day it was ridden on', (_label, hour, minute) => {
      const [line] = departedRideLines([{ ...ride, date: rideAt(hour, minute) }], t);

      expect(line).toBe('sections.rideLeft|Morning ride|5 Mar');
    });
  });
});

describe('announceDepartedRides', () => {
  beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('shows nothing when no ride left', () => {
    announceDepartedRides([], t);

    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
