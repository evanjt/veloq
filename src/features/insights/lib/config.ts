import type { InsightCategory } from '../types';
import insightsAsk from './insightsAsk.json';

/**
 * The bounds the engine is asked for. They are held as data, so a client with no
 * TypeScript asks for the same ones.
 */
const ASKED = insightsAsk.limits;

/**
 * The ranking's thresholds, caps, windows and score bonuses. What makes a card
 * a candidate is the engine's, in `persistence/insights/`, with its own
 * thresholds. The windows it is asked for are held in `insightsAsk.json`.
 *
 * Each field is annotated with the rule it implements (G1, G3, R5–R8, D9–D11).
 */

/**
 * The one knob that matters most. Drives the event-recency gate (G1).
 * Rationale: Peak-End / Rhodes & Kates 2015 - affective recall is short, so an
 * insight's *triggering event* must have happened in the last 4 weeks.
 */
export const ACTIVE_WINDOW_DAYS = ASKED.activeWindowDays;

type RecencyBounds = { min?: number; max?: number };

export interface InsightsConfig {
  activeWindowDays: number;

  /** G1 - per-category max event age, in days. Inherits activeWindowDays unless overridden. */
  recency: Partial<Record<InsightCategory, RecencyBounds>>;

  /** Named versions of previously-inline magic numbers. */
  thresholds: {
    /** R6 - lower/upper bounds of the flow corridor on |delta|/stddev. */
    signalFloorDelta: number;
    signalCeilingDelta: number;
  };

  /** Caps on what the engine reads and what the panel keeps. */
  limits: {
    /** Ranked sections requested per sport. */
    rankedPerSport: number;
    /** Section stories (stale PR, efficiency trend) the panel keeps in total. */
    sectionStories: number;
  };

  /** R5/R7 + category base bonuses. Tunable without code changes. */
  scoring: {
    /**
     * Points between two adjacent priority levels. Priority is the prior, and
     * the step is sized so the computed terms can carry an insight across one
     * level on a typical spread.
     */
    priorityStep: number;
    /** R4 - points a confidence of 1 is worth. */
    confidenceWeight: number;
    /** R9 - points a section the engine rates at its ceiling is worth. */
    rankingWeight: number;
    specificityBonus: { all3: number; any2: number };
    temporalSelfBonus: number;
    categoryBase: Record<InsightCategory, number>;
  };

  /** D9/D10 - panel caps. */
  surface: {
    maxTotal: number;
    /** Default max per category. Overridden by `maxPerCategoryOverride` entries. */
    maxPerCategory: number;
    /**
     * Per-category overrides. Section/route insights are the niche
     * differentiator, so they get more headroom than generic categories.
     */
    maxPerCategoryOverride: Partial<Record<InsightCategory, number>>;
  };

  debug: {
    logCandidates: boolean;
  };
}

const __dev__ = typeof __DEV__ !== 'undefined' && __DEV__;

export const INSIGHTS_CONFIG: InsightsConfig = {
  activeWindowDays: ACTIVE_WINDOW_DAYS,

  recency: {
    // A fresh PR is the strongest signal - tighter window than the default.
    section_pr: { max: ASKED.recentPrWindowDays },
    // The engine offers a record only when fitness rose past its gain inside
    // the crossing window, so the card is dated by that crossing and the
    // default window applies. The last-visit minimum is the engine's own rule
    // (`staleThresholdDays`), not a bound on the card's age.
    // "This week" loses meaning outside the week.
    period_comparison: { max: 7 },
    // A re-cut is news for a fortnight: the engine's own window, so the default holds.
    // Everything else defaults to activeWindowDays.
  },

  thresholds: {
    signalFloorDelta: 0.5,
    signalCeilingDelta: 2.0,
  },

  limits: {
    rankedPerSport: ASKED.rankedLimit,
    sectionStories: 2,
  },

  scoring: {
    // The computed terms reach about 90 at their ceilings and about 40 on a
    // typical spread, so a 25-point step keeps priority a strong prior while
    // letting a well-founded insight outrank a bare one a level above it.
    priorityStep: 25,
    confidenceWeight: 30,
    // R9 sits between confidence (30) and the category base (up to 15), and
    // under the priority step, so alone it reorders within a priority and
    // never across one.
    rankingWeight: 20,
    specificityBonus: { all3: 10, any2: 5 },
    temporalSelfBonus: 5,
    categoryBase: {
      section_pr: 15,
      efficiency_trend: 12,
      stale_pr: 10,
      fitness_milestone: 10,
      hrv_trend: 8,
      section_trend: 7,
      route: 7,
      strength_balance: 6,
      period_comparison: 5,
      strength_progression: 4,
      section_changed: 6,
    },
  },

  surface: {
    maxTotal: 8,
    maxPerCategory: 2,
    // Section/route insights are Veloq's niche - allow a bit more headroom.
    maxPerCategoryOverride: {
      section_pr: 3,
    },
  },

  debug: {
    logCandidates: __dev__,
  },
};

/**
 * Resolve the effective max-age (days) for an insight category, falling back
 * to activeWindowDays when the category has no explicit override.
 */
export function maxAgeDaysFor(
  category: InsightCategory,
  cfg: InsightsConfig = INSIGHTS_CONFIG
): number {
  return cfg.recency[category]?.max ?? cfg.activeWindowDays;
}

/**
 * Minimum age (days) required for a category - only meaningful for `stale_pr`,
 * where *absence* of a recent event is the signal. Zero for everything else.
 */
export function minAgeDaysFor(
  category: InsightCategory,
  cfg: InsightsConfig = INSIGHTS_CONFIG
): number {
  return cfg.recency[category]?.min ?? 0;
}

/** Resolve the effective per-category surface cap. */
export function maxPerCategoryFor(
  category: InsightCategory,
  cfg: InsightsConfig = INSIGHTS_CONFIG
): number {
  return cfg.surface.maxPerCategoryOverride[category] ?? cfg.surface.maxPerCategory;
}
