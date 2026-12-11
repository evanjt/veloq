// A `fitness.activities` answer built from a few rows, as the phone packs it: figures as
// little-endian 64-bit floats, NaN where an activity has none.

const floats = (values: number[]): string => {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return btoa(String.fromCharCode(...bytes));
};

export type ActivityRow = {
  activityId: string;
  name: string;
  sportType: string;
  family: string;
  startDateLocal: string;
  movingTime: number;
  distance: number;
  load: number;
};

export function activityColumns(rows: ActivityRow[]) {
  const blank = floats(rows.map(() => Number.NaN));
  return {
    ids: rows.map((r) => r.activityId),
    names: rows.map((r) => r.name),
    startDateLocal: rows.map((r) => r.startDateLocal),
    sports: rows.map((r) => r.sportType),
    families: rows.map((r) => r.family),
    distance: floats(rows.map((r) => r.distance)),
    movingTime: floats(rows.map((r) => r.movingTime)),
    climb: blank,
    load: floats(rows.map((r) => r.load)),
    averageHeartRate: blank,
    maxHeartRate: blank,
    averagePower: blank,
    normalisedPower: blank,
    intensity: blank,
    efficiencyFactor: blank,
    decoupling: blank,
    averageSpeed: blank,
    calories: blank,
    matchedCount: rows.length,
    trend: null,
  };
}
