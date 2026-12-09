import { FfiActivityProvenance } from 'veloqrs';

/**
 * Whether a ride's figures were worked out on this phone, so its tiles say so.
 * A Garmin original or an imported file is worked out here whatever account
 * the library signs in with; a ride intervals.icu holds carries its own
 * figures. A Garmin-only library has no other source for any ride.
 */
export function figuresWorkedOutHere(
  provenance: FfiActivityProvenance | null | undefined,
  garminOnlySession: boolean
): boolean {
  if (garminOnlySession) return true;
  return (
    provenance === FfiActivityProvenance.FileOnPhone ||
    provenance === FfiActivityProvenance.GarminOnPhone
  );
}
