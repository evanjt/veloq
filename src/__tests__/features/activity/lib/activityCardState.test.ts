import { initialActivityTab } from '@/features/activity/lib/activityCardState';

it('opens a strength activity on Exercises when no tab is asked for', () => {
  expect(initialActivityTab(undefined, true)).toBe('exercises');
});

it('opens any other activity on Charts when no tab is asked for', () => {
  expect(initialActivityTab(undefined, false)).toBe('charts');
});

it('opens on the tab a link names, for a strength activity too', () => {
  expect(initialActivityTab('lengths', true)).toBe('lengths');
});

it('falls back to the sport default when the link names no known tab', () => {
  expect(initialActivityTab('nonsense', true)).toBe('exercises');
  expect(initialActivityTab('nonsense', false)).toBe('charts');
});
