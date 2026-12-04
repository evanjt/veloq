import React from 'react';
import { Card } from '@/shared/ui';
import { StatTile } from '@/shared/ui/StatTile';
import type { DataPoint } from '@/types';

/**
 * The figure an insight sheet leads with, drawn the same on every kind: the
 * value in the headline number role with its unit beside it, and what it is
 * under it. The kinds draw no figure of their own at this rank.
 */
export function InsightHero({ hero }: { hero: DataPoint }) {
  return (
    <Card variant="flat">
      <StatTile
        testID="insight-hero"
        size="hero"
        align="center"
        figures="tabular"
        label={hero.label}
        value={String(hero.value)}
        unit={hero.unit ?? undefined}
      />
    </Card>
  );
}
