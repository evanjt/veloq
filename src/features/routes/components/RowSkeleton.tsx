import React from 'react';
import { SkeletonGroup } from '@/shared/ui';
import { TrackRowSkeleton } from '@/shared/ui/TrackRow';

/** One routes or sections row still to come, such as the next page's. */
export function RowSkeleton() {
  return (
    <SkeletonGroup>
      <TrackRowSkeleton />
    </SkeletonGroup>
  );
}

/** A routes or sections list still to come: its rows, read as one loading element. */
export function ListSkeleton({ rows }: { rows: number }) {
  return (
    <SkeletonGroup>
      {Array.from({ length: rows }, (_, i) => (
        <TrackRowSkeleton key={i} />
      ))}
    </SkeletonGroup>
  );
}
