/** The ride the Fitness card reports, and the value stored for it. */
export interface DecouplingSource {
  activityId: string;
  name: string;
  /** `start_date_local` as stored. */
  date: string;
  /** Percentage, as intervals.icu or Veloq computed it. */
  decoupling: number;
  /** Whether Veloq worked the figure out on this phone. */
  computedHere: boolean;
}
