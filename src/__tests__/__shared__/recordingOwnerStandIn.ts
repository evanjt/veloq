/**
 * Stands in for `@/features/recording/lib/recordingOwner` in a suite that has no engine to
 * hold a library id: the owner is whatever athlete id the auth store names, so
 * a suite can sign athletes in and out and meet each one's backup and session.
 * What the real module reads from the engine is pinned in its own suite.
 */
export function recordingOwnerStandIn(): Record<string, unknown> {
  const owner = (): string | null =>
    require('@/shared/app/AuthStore').useAuthStore.getState().athleteId ?? null;
  return {
    recordingOwnerId: owner,
    resolveRecordingOwner: async () => owner(),
    useRecordingOwner: () =>
      require('@/shared/app/AuthStore').useAuthStore(
        (s: { athleteId: string | null }) => s.athleteId ?? null
      ),
    ownLibraryId: owner,
    connectedIntervalsAccount: owner,
  };
}
