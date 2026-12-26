import insightsAsk from './insightsAsk.json';

/**
 * The bounds the engine is asked for. They are held as data, so a client with no
 * TypeScript asks for the same ones.
 */
const ASKED = insightsAsk.limits;

/**
 * How far back an insight's triggering event may lie, in days. The engine
 * gates, scores, caps and merges the cards (`persistence/insights/rank.rs`);
 * this side only asks for the window and names it on the cards that draw it.
 */
export const ACTIVE_WINDOW_DAYS = ASKED.activeWindowDays;

/** What the insights bundle is asked for. */
interface InsightsConfig {
  activeWindowDays: number;
  limits: {
    /** Ranked sections requested per sport. */
    rankedPerSport: number;
  };
}

export const INSIGHTS_CONFIG: InsightsConfig = {
  activeWindowDays: ACTIVE_WINDOW_DAYS,
  limits: {
    rankedPerSport: ASKED.rankedLimit,
  },
};
