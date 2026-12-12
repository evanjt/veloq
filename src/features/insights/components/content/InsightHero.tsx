import React from 'react';
import { StatTile } from '@/shared/ui/StatTile';
import type { DataPoint } from '@/types';

/**
 * The figure an insight sheet leads with, drawn the same on every kind: the
 * value in the headline number role with its unit beside it, and what it is
 * under it, with the kind's supporting line below that. The figure sits on the
 * leading edge and in no card. The kinds draw no figure of their own at this rank.
 */
export function InsightHero({ hero, support }: { hero: DataPoint; support?: string | undefined }) {
  return (
    <StatTile
      testID="insight-hero"
      size="hero"
      figures="tabular"
      label={hero.label}
      value={String(hero.value)}
      unit={hero.unit ?? undefined}
      caption={support}
      captionTestID="insight-hero-support"
    />
  );
}
