import { useAthlete } from '@/shared/app/useAthlete';

/** The age the heart-rate calories regression assumes when the profile has no birth date. */
export const CALORIES_ASSUMED_AGE = 35;

/** The weight the calories estimate assumes when the profile carries none. */
export const DEFAULT_WEIGHT_KG = 70;

/**
 * The weight, age and sex the live calories estimate uses. The weight and the
 * age each fall back to a default the profile does not carry, and each says so
 * with its own flag, so the field picker names only what was assumed. The
 * profile is the engine's, read through the athlete query, and its age is
 * worked out from the birth date on the day it is read.
 */
export function useCaloriesWeight(): {
  weightKg: number;
  assumed: boolean;
  ageYears: number;
  ageAssumed: boolean;
  sex: string | null | undefined;
} {
  const athlete = useAthlete().data;
  const profileWeight = athlete?.weightKg;
  const profileAge = athlete?.ageYears;
  const sex = athlete?.sex;
  return {
    weightKg: profileWeight ?? DEFAULT_WEIGHT_KG,
    assumed: profileWeight === undefined,
    ageYears: profileAge ?? CALORIES_ASSUMED_AGE,
    ageAssumed: profileAge === undefined,
    sex,
  };
}
