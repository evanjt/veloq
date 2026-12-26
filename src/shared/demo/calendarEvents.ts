import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';

/** An event body in the shape intervals.icu sends, which the engine stores and reads. */
export interface DemoCalendarEventBody {
  id: number;
  start_date_local: string;
  [field: string]: unknown;
}

/**
 * Generate demo calendar events relative to the current date: planned workouts for today and
 * tomorrow, then one event of every other category the source sends, so each kind of entry shows.
 */
export function getDemoCalendarEvents(): DemoCalendarEventBody[] {
  const today = new Date();
  const tomorrow = addLocalDays(today, 1);
  const monday = addLocalDays(today, -((today.getDay() + 6) % 7));

  const fmt = (d: Date): string => formatLocalDate(d);
  const day = (offset: number): string => `${fmt(addLocalDays(today, offset))}T00:00:00`;

  return [
    {
      id: 90001,
      name: '3x8min Sweet Spot',
      start_date_local: `${fmt(today)}T00:00:00`,
      category: 'WORKOUT',
      type: 'Ride',
      description: '3x8min @88-93% FTP with 4min recovery',
      moving_time: 4500,
      icu_training_load: 75,
      target: 'POWER',
      workout_doc: {
        steps: [
          { text: 'Warm up', duration: 600, warmup: true, _power: { value: 150 } },
          {
            reps: 3,
            steps: [
              { text: 'Sweet Spot', duration: 480, _power: { start: 245, end: 260 } },
              { text: 'Recovery', duration: 240, _power: { value: 120 } },
            ],
          },
          { text: 'Cool down', duration: 600, cooldown: true, _power: { value: 130 } },
        ],
        duration: 4500,
        target: 'W',
        ftp: 280,
      },
    },
    {
      id: 90002,
      name: 'Easy Recovery Run',
      start_date_local: `${fmt(tomorrow)}T00:00:00`,
      category: 'WORKOUT',
      type: 'Run',
      description: '45min easy Z2',
      moving_time: 2700,
      icu_training_load: 35,
      target: 'HR',
      workout_doc: {
        steps: [
          { text: 'Warm up', duration: 300, warmup: true },
          { text: 'Easy Z2', duration: 2100, hr: { start: 130, end: 145, units: 'bpm' } },
          { text: 'Cool down', duration: 300, cooldown: true },
        ],
        duration: 2700,
        target: 'H',
        lthr: 165,
      },
    },
    {
      id: 90003,
      name: 'Harbour 10 km',
      start_date_local: `${fmt(addLocalDays(today, 5))}T09:30:00`,
      category: 'RACE_B',
      type: 'Run',
      moving_time: 2700,
    },
    {
      id: 90004,
      name: 'Bike in for a service',
      start_date_local: day(2),
      category: 'NOTE',
    },
    {
      id: 90005,
      name: 'Travel week: keep it easy',
      start_date_local: `${fmt(monday)}T00:00:00`,
      category: 'NOTE',
      for_week: true,
    },
    {
      id: 90006,
      name: 'Weekend at the coast',
      start_date_local: day(8),
      end_date_local: day(11),
      category: 'HOLIDAY',
    },
    {
      id: 90007,
      name: 'Head cold',
      start_date_local: day(-9),
      end_date_local: day(-7),
      category: 'SICK',
    },
    {
      id: 90008,
      name: 'Sore calf',
      start_date_local: day(-16),
      category: 'INJURED',
    },
    {
      id: 90009,
      name: 'Weekly running time',
      start_date_local: `${fmt(monday)}T00:00:00`,
      category: 'TARGET',
      type: 'Run',
      time_target: 14400,
    },
    {
      id: 90010,
      name: 'Spring season',
      start_date_local: day(-28),
      category: 'SEASON_START',
    },
    {
      id: 90011,
      name: 'Spring base',
      start_date_local: day(-27),
      category: 'PLAN',
      plan_name: 'Spring base',
    },
    {
      id: 90012,
      name: 'New eFTP',
      start_date_local: day(-20),
      category: 'SET_EFTP',
      type: 'Ride',
      icu_ftp: 280,
    },
    {
      id: 90013,
      name: 'Fitness days',
      start_date_local: day(-35),
      category: 'FITNESS_DAYS',
      ctl_days: 42,
      atl_days: 7,
    },
    {
      id: 90014,
      name: 'Fitness set',
      start_date_local: day(-35),
      category: 'SET_FITNESS',
    },
  ];
}
