---
title: Effekt- og tempokurver
description: Hvordan effektkurven og tempokurverne regnes ud på telefonen, og hvad kun intervals.icu giver.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

En effektkurve svarer på ét spørgsmål: hvad er den højeste effekt, du har holdt i hver tidslængde? En tempokurve svarer det samme for løb og svømning: hvad er det hurtigste, du har tilbagelagt hver distance?

Hvor intervals.icu leverer kurverne, tegner Veloq intervals.icu's med dens effektmodeller. For aktiviteter, den ikke leverer, regner Veloq kurverne ud på telefonen og siger det på diagrammet.

## Kurverne

For hver aktivitet gemmer Veloq sit bedste ved {{fact curves.durations.length}} tidslængder, fra det korteste udbrud op til to timer, og ved {{fact curves.distances.length}} distancer. En bibliotekskurve tager det bedste af hver aktivitet i vinduet. Vinduerne er de seneste 7, 30, 42, 90, 180 og 365 dage og al tid.

Veloq læser højst {{fact curves.maxRideHours}} timer af én aktivitet, da mere end det er en optagelse, der er blevet kørende. En manglende effektmåling tæller som nul watt. En måling gælder for sekunderne frem til den næste, hen over det hul, aktivitetens ur plejer at efterlade: det midterste trin, eller det længste trin på op til ti sekunder, som bliver ved med at komme igen, så et ur, der kun skriver ved en ændring, med et til otte sekunder imellem, læses som ubrudt. Et længere hul, eller et enkelt stop i optageren, er et udfald: det tæller som nul watt for effekt og afslutter rækken for puls. For tempo er et trin hurtigere, end et menneske kan bevæge sig (12,5 m/s løb, 8 m/s gang, 4 m/s svømning), en dårlig GPS-position, og indsatsen brydes der i stedet for at få kredit for spranget. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modeller

Veloq tilpasser ingen model selv. Hvor intervals.icu leverer en kurve, vises dens modeller (kritisk effekt, W′ og resten, og kritisk fart og D′ for løb), som den sendte dem. En kurve, der er regnet ud på telefonen, viser dine bedste og ingen model, og det gør en leveret kurve også, hvis bedste flyttede sig, efter intervals.icu blev fjernet, da modellen ikke længere beskriver dem.

## Estimeret FTP

Ingen estimeret FTP regnes ud på telefonen. En dag viser det tal, intervals.icu leverede, eller intet, og et estimat tages aldrig som din FTP. Det samme gælder tærsklentempo: en aflæsning er en, intervals.icu leverede.

En version, der selv tilpassede de tal, efterlod nogle i et bibliotek. Næste gang bibliotekets tal opdateres, rydder Veloq de kritiske farter, den tilpassede, ved at tage tærsklentempo-aflæsningerne på dage med et løb eller en svømning, intervals.icu ikke leverer, og lader alle andre aflæsninger være.

## FTP-linjen

Den stiplede FTP-linje på effektkurven hedder "FTP setting". Den læser den FTP for cykling, som {{label thresholds.title}} viser, fra dine sportsindstillinger i intervals.icu eller en aktivitetsfil, og aldrig et estimat. Et tal, du skriver under {{label thresholds.title}}, flytter kun linjen, hvor Veloq har scoret den aktivitet. Hvor intervals.icu leverer FTP'en, gør det ikke.

## Hvad der bliver hos intervals.icu

Nogle kurver og tal er kun nogensinde intervals.icu's: kurven for tempo justeret for stigning, W′-balance, TRIMP og strain, pulsfald og de ekstra effektmodeller. Et bibliotek uden intervals.icu viser dem ikke.
