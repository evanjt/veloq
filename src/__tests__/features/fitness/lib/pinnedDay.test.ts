/**
 * Scenario: a card pins a day with no wellness row.
 * Expected behaviour: the readout is empty for that day, never the newest
 * day's or the last scrub's values.
 */
import { displayedDay, headerDay } from '@/features/fitness/lib/pinnedDay';

const newest = { date: '2026-03-04', fitness: 60 };

describe('displayedDay', () => {
  it('shows nothing for a pinned day with no row', () => {
    expect(
      displayedDay({ selectedDate: '2026-03-03', isActive: false, selected: null, newest })
    ).toBeNull();
  });

  it('falls back to the newest day while a scrub has not reported yet', () => {
    expect(
      displayedDay({ selectedDate: '2026-03-03', isActive: true, selected: null, newest })
    ).toBe(newest);
  });
});

describe('headerDay', () => {
  const today = '2026-03-04';

  it('names a pinned day outside the rows by the newest day, which reads as today', () => {
    expect(
      headerDay({
        selectedDate: '2026-03-18',
        isActive: false,
        selectedRowDate: undefined,
        newestDate: today,
        today,
      })
    ).toEqual({ date: today, isToday: true });
  });

  it('names a scrub over no row by the newest day, not the held day', () => {
    expect(
      headerDay({
        selectedDate: '2026-03-18',
        isActive: true,
        selectedRowDate: undefined,
        newestDate: '2026-03-02',
        today,
      })
    ).toEqual({ date: '2026-03-02', isToday: false });
  });

  it('names a pinned day with a row by that row', () => {
    expect(
      headerDay({
        selectedDate: '2026-03-02',
        isActive: false,
        selectedRowDate: '2026-03-02',
        newestDate: today,
        today,
      })
    ).toEqual({ date: '2026-03-02', isToday: false });
  });

  it('names a scrub over a row by that row', () => {
    expect(
      headerDay({
        selectedDate: '2026-03-02',
        isActive: true,
        selectedRowDate: '2026-03-02',
        newestDate: today,
        today,
      })
    ).toEqual({ date: '2026-03-02', isToday: false });
  });
});
