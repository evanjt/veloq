import type { ActivityType } from '@/types';

/** The input to the picker for a day with several activities, a sheet opened with `openSheet` and answered with the chosen activity id. */
export interface DayActivitiesInput {
  activities: {
    id: string;
    name: string;
    type: ActivityType;
    load: number;
    startDateLocal: string;
    /** Seconds. */
    movingTime: number;
    /** Metres, zero for an activity that covers no ground. */
    distance: number;
  }[];
}
