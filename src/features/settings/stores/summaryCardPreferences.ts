/**
 * The home summary card's hero metric, sparkline, period and supporting
 * metrics, as the engine stores them. The engine owns the choice: it decodes it, holds it to
 * what the card can draw, and adopts the shape older builds stored. This store
 * holds what the engine answered so the card and its settings page redraw on a
 * change.
 */
import { create } from 'zustand';
import { settings } from 'veloqrs';
import { nextSpanPeriod, SPAN_PERIODS, type SpanPeriod } from '@/shared/app/period';

// Available metric types
export type MetricId =
  | 'hrv'
  | 'rhr'
  | 'weekHours'
  | 'weekCount'
  | 'ftp'
  | 'thresholdPace'
  | 'css'
  | 'fitness'
  | 'form'
  | 'weight';

// Metric definition with display info
export interface MetricDefinition {
  id: MetricId;
  labelKey: string; // i18n key
  sportSpecific?: 'Cycling' | 'Running' | 'Swimming'; // Only show for this sport
  color?: string; // Optional accent color
}

// All available metrics
export const AVAILABLE_METRICS: MetricDefinition[] = [
  { id: 'hrv', labelKey: 'metrics.hrv' },
  { id: 'rhr', labelKey: 'metrics.rhr' },
  { id: 'weekHours', labelKey: 'metrics.week' },
  { id: 'weekCount', labelKey: 'metrics.activityCount' },
  { id: 'ftp', labelKey: 'metrics.eftp', sportSpecific: 'Cycling' },
  { id: 'thresholdPace', labelKey: 'metrics.pace', sportSpecific: 'Running' },
  { id: 'css', labelKey: 'metrics.css', sportSpecific: 'Swimming' },
  { id: 'fitness', labelKey: 'metrics.fitness' },
  { id: 'form', labelKey: 'metrics.form' },
  { id: 'weight', labelKey: 'metrics.weight' },
];

/**
 * The metrics the card can draw as its hero, each with its own sparkline. The
 * picker offers these and nothing else, so a stored hero outside them is a
 * value no code path writes and is rewritten on load.
 */
export const HERO_METRICS = [
  'fitness',
  'form',
  'hrv',
  'weekHours',
] as const satisfies readonly MetricId[];

export type HeroMetricId = (typeof HERO_METRICS)[number];

export function isHeroMetricId(value: unknown): value is HeroMetricId {
  return (HERO_METRICS as readonly unknown[]).includes(value);
}

// Summary card preferences
export interface SummaryCardPreferences {
  enabled: boolean;
  heroMetric: HeroMetricId;
  showSparkline: boolean;
  /** Off by default: the line of fatigue under the sparkline. */
  showFatigueLine: boolean;
  supportingMetrics: MetricId[];
  /** The period the card's plot covers, one of the Fitness page's spans. */
  period: SpanPeriod;
}

const DEFAULT_SUMMARY_CARD: SummaryCardPreferences = {
  enabled: true,
  heroMetric: 'fitness',
  showSparkline: true,
  showFatigueLine: false,
  supportingMetrics: ['ftp', 'weekHours', 'weight'],
  period: '1m',
};

// Shown until the engine answers with its own cap.
const DEFAULT_SUPPORTING_MAX = 4;

// The hero's figure is the headline, and a second read of it can differ by a day.
export function shownSupportingMetrics(
  card: Pick<SummaryCardPreferences, 'heroMetric' | 'supportingMetrics'>
): MetricId[] {
  return card.supportingMetrics.filter((id) => id !== card.heroMetric);
}

/** One supporting-metric chip: a metric the card can draw beside its hero. */
export interface SupportingMetricChoice {
  id: MetricId;
  selected: boolean;
  /** An unselected chip while `max` are chosen, since the engine keeps no more. */
  disabled: boolean;
}

/**
 * The chips of the supporting-metric picker: every metric but the hero, in the
 * metric list's order so a toggle never moves a chip. `max` is the engine's cap.
 */
export function supportingMetricChoices(
  card: Pick<SummaryCardPreferences, 'heroMetric' | 'supportingMetrics'>,
  max: number
): SupportingMetricChoice[] {
  const chosen = shownSupportingMetrics(card);
  const full = chosen.length >= max;
  return AVAILABLE_METRICS.filter((m) => m.id !== card.heroMetric).map(({ id }) => {
    const selected = chosen.includes(id);
    return { id, selected, disabled: full && !selected };
  });
}

interface DashboardPreferencesState {
  summaryCard: SummaryCardPreferences;
  /** How many supporting metrics the engine keeps, read once the engine opens. */
  supportingMax: number;
  isInitialised: boolean;

  // Actions
  setSummaryCardPreferences: (prefs: Partial<SummaryCardPreferences>) => void;
}

export const useDashboardPreferences = create<DashboardPreferencesState>((set) => ({
  summaryCard: DEFAULT_SUMMARY_CARD,
  supportingMax: DEFAULT_SUPPORTING_MAX,
  isInitialised: false,

  setSummaryCardPreferences: (prefs) => {
    set((state) => {
      const newSummaryCard = { ...state.summaryCard, ...prefs };
      // Persist
      persistSummaryCard(newSummaryCard);
      return { summaryCard: newSummaryCard };
    });
  },
}));

/** Moves the card's period to the next of the Fitness page's spans, and from the last to the first. */
export function stepSummaryCardPeriod(): void {
  const { summaryCard, setSummaryCardPreferences } = useDashboardPreferences.getState();
  setSummaryCardPreferences({ period: nextSpanPeriod(summaryCard.period) });
}

function persistSummaryCard(summaryCard: SummaryCardPreferences): void {
  try {
    settings.setSummaryCardChoice(summaryCard);
  } catch (error) {
    if (__DEV__) {
      console.warn('[DashboardPreferences] Failed to persist summary card:', error);
    }
  }
}

function fromEngine(choice: {
  enabled: boolean;
  heroMetric: string;
  showSparkline: boolean;
  showFatigueLine?: boolean;
  supportingMetrics: string[];
  period?: string;
}): SummaryCardPreferences {
  return {
    enabled: choice.enabled,
    heroMetric: isHeroMetricId(choice.heroMetric) ? choice.heroMetric : 'fitness',
    showSparkline: choice.showSparkline,
    showFatigueLine: choice.showFatigueLine === true,
    supportingMetrics: choice.supportingMetrics.filter(isMetricId),
    period: isSpanPeriod(choice.period) ? choice.period : DEFAULT_SUMMARY_CARD.period,
  };
}

function isSpanPeriod(value: unknown): value is SpanPeriod {
  return (SPAN_PERIODS as readonly unknown[]).includes(value);
}

const METRIC_IDS = new Set<string>(AVAILABLE_METRICS.map((m) => m.id));

function isMetricId(value: unknown): value is MetricId {
  return typeof value === 'string' && METRIC_IDS.has(value);
}

export async function initialiseDashboardPreferences(): Promise<void> {
  let summaryCard = DEFAULT_SUMMARY_CARD;
  try {
    const choice = settings.getSummaryCardChoice();
    if (choice) summaryCard = fromEngine(choice);
  } catch (error) {
    if (__DEV__) {
      console.warn('[DashboardPreferences] Failed to initialise:', error);
    }
  }
  let supportingMax = DEFAULT_SUPPORTING_MAX;
  try {
    supportingMax = settings.getSummaryCardSupportingMax() ?? DEFAULT_SUPPORTING_MAX;
  } catch (error) {
    if (__DEV__) {
      console.warn('[DashboardPreferences] Failed to read the supporting cap:', error);
    }
  }
  useDashboardPreferences.setState({ summaryCard, supportingMax, isInitialised: true });
}

// Helper to get metric definition by ID
export function getMetricDefinition(id: MetricId): MetricDefinition | undefined {
  return AVAILABLE_METRICS.find((m) => m.id === id);
}
