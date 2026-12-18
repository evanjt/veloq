import { heartRateKcalPerMinute } from '@/features/recording/lib/heartRateCalories';
import { createAutoPauseDetector } from '@/features/recording/lib/autoPause';
import { EMPTY_ELEVATION_TRACK, addAltitude, elevationChange } from '@/features/recording/lib/elevationChange';
import { divergingStep } from '@/features/maps/lib/divergingStep';
import { getSportCategory, getMaxPlausibleSpeed, stoppedSpeedMs } from '@/features/recording/lib/sportCategoryDetector';
// Worked examples of the recording and map rules TypeScript owns, printed from the owning functions.
it('prints the worked examples', () => {
  const out: string[] = [];
  for (const sex of ['M', 'F']) out.push(`kcal|1 h at 140 bpm, 70 kg, 40 years, ${sex}|${(60 * heartRateKcalPerMinute({ avgHeartrate: 140, weightKg: 70, ageYears: 40, sex })).toFixed(0)}`);
  const d = createAutoPauseDetector({ enabled: true, speedThreshold: 2 / 3.6, durationThreshold: 3000 }, { moved: true });
  for (let t = 0; t <= 4; t++) out.push(`auto-pause|1 km/h for ${t} s, pause speed 2 km/h, 3 s|${d.update(1 / 3.6, t * 1000)}`);
  for (const k of [2.0, 2.4, 2.5]) out.push(`auto-resume|${k} km/h after a pause at 2 km/h|${d.update(k / 3.6, 9000)}`);
  for (const alts of [[100, 101, 102, 101, 100], [100, 100, 100, 110, 110, 110], [100, 100, 102.9, 102.9, 102.9], [100, 100, 103, 103, 103]]) {
    const e = elevationChange(alts.reduce((s, a) => addAltitude(s, a), EMPTY_ELEVATION_TRACK));
    out.push(`ascent|altitudes ${alts}|+${e.gain.toFixed(1)} -${e.loss.toFixed(1)}`);
  }
  for (const v of [2, 2.1, 5, 5.1, 10, 10.1, -10.1]) out.push(`grade-band|${v} %|${divergingStep(v, 'grade')}`);
  for (const v of [1, 3, 6, 6.1]) out.push(`pace-band|${v} %|${divergingStep(v, 'pace')}`);
  for (const s of ['Ride', 'Run', 'Hike', 'Rowing'] as const) out.push(`sport-speeds|${s}|${getSportCategory(s)} max ${getMaxPlausibleSpeed(s)} m/s stop ${(stoppedSpeedMs(s) * 3.6).toFixed(1)} km/h`);
  process.stdout.write(out.map((row) => `RULE|${row}`).join('\n') + '\n');
});
