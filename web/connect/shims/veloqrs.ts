// The three weight conversions of the engine client that the app's weight formatting module
// reads, for the page. The page has no engine, so these compute what the engine's
// `strength::weight` does. The build resolves `veloqrs` to this file for that module and no
// other, so an import of the real package anywhere else still fails the build.

const POUNDS_PER_KILOGRAM = 2.204622621848776;

export const engine = {
  weightInDisplayUnit: (kg: number, isMetric: boolean): number =>
    isMetric ? kg : kg * POUNDS_PER_KILOGRAM,
  weightToKilograms: (entered: number, isMetric: boolean): number =>
    isMetric ? entered : entered / POUNDS_PER_KILOGRAM,
  weightUnitSymbol: (isMetric: boolean): string => (isMetric ? 'kg' : 'lb'),
  bootElapsedMs: (): number => Date.now(),
};
