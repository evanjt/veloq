import { engine } from 'veloqrs';
import { ABSENT } from './absent';
import { formatDecimal, formatDecimalTrimmed } from './number';

/** Kilograms in the athlete's unit, converted by the engine. */
export function displayWeightValue(kg: number, isMetric: boolean): number {
  return engine.weightInDisplayUnit(kg, isMetric);
}

/** What the athlete typed in their unit, back to stored kilograms, by the engine. */
export function weightFromDisplay(entered: number, isMetric: boolean): number {
  return engine.weightToKilograms(entered, isMetric);
}

/** The symbol beside a weight in the athlete's unit, from the engine. */
export function weightSymbol(isMetric: boolean): string {
  return engine.weightUnitSymbol(isMetric);
}

/** Integers stay integer; fractional values get one decimal. */
export function formatWeight(kg: number, isMetric: boolean): string {
  if (!Number.isFinite(kg)) return ABSENT;
  const value = displayWeightValue(kg, isMetric);
  const text = value % 1 === 0 ? formatDecimal(value, 0) : formatDecimal(value, 1);
  return `${text} ${weightSymbol(isMetric)}`;
}

export function formatWeightRounded(kg: number, isMetric: boolean): string {
  return `${formatDecimal(Math.round(displayWeightValue(kg, isMetric)), 0)} ${weightSymbol(isMetric)}`;
}

/** One decimal, no space before the unit, for the home card's narrow slot. */
export function formatWeightCompact(kg: number, isMetric: boolean): string {
  return `${formatDecimalTrimmed(displayWeightValue(kg, isMetric), 1)}${weightSymbol(isMetric)}`;
}
