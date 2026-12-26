---
title: Analysesiderne
description: Hvad Volumen, Kurver, Zoner, Perioder og Udforsk regner ud på en computer, og grænserne og reglerne bag hvert tal.
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

Analysesiderne ligger i sidebjælkens gruppe **{{label connectPage.nav.analysis}}**. De læser det samme bibliotek som telefonen og tilføjer de valg, en bred skærm er god til: en vilkårlig periode, flere sportsgrene på én gang og hvert valg gemt i sidens adresse, så et bogmærke eller et kopieret link genåbner det samme diagram.

{{walk connect-fitness}}

## Volumen

**{{label connectPage.volume.bucketLabel}}** er en uge, en måned eller et år. **{{label connectPage.volume.measureLabel}}** er tid, distance, stigning, belastning eller antallet af aktiviteter. **{{label connectPage.volume.viewLabel}}** er totalerne for hver spand eller **{{label connectPage.volume.view.cumulative}}**, som løber gennem året. Aktiviteter uden optaget belastning tælles for sig, så en belastningstotal aldrig læses, som om de havde et nul.

## Kurver

En kurve er det bedste tal, du har holdt for hver varighed, for én sport ad gangen: effekt for cykling, tempo for løb og svømning og puls for cykling og løb. En tempokurve for løb kan være **{{label connectPage.curves.gap}}**.

Ét diagram rummer op til {{fact link.curveWindows}} vinduer, hvert en periode, så i år kan ligge over sidste års {{label connectPage.curves.lastYearSameDates}}. Et vindue uden nogen indsats i siger det i stedet for at tegne en flad linje.

## Zoner

**{{label connectPage.zones.kind}}** er effekt eller puls. Effektzoner er kun sat for cykling, og hver anden sport læses efter puls. Tiden i hver zone grupperes efter uge eller måned og vises som tid eller som andel. Zonerne er dem i Indstillinger, så en ændring af en tærskel flytter det, siden tæller. [Tærskler og zoner](../../../fitness/advanced/thresholds-and-zones/) siger, hvor de kommer fra.

## Perioder

To perioder side om side, **{{label connectPage.periods.a}}** og **{{label connectPage.periods.b}}**, med hvert tals total og ændringen mellem dem. **{{label connectPage.periods.swap}}** bytter dem om.

Panelerne for tid i zoner og kurver læser én sport, valgt over dem og gemt i adressen. Siden starter på den sport med mest tid på tværs af de to perioder. Cykling læses efter effekt, løb og svømning efter puls for zoner og efter tempo for kurven.

Et mærke tegnes kun, når ændringen passerer et dødbånd, der hører til tallet: kondition og træthed skal ændre sig med mere end ét point og form med det dobbelte, da form er forskellen på de to. Procenten er ændringen over den tidligere total, rundet til et helt tal, og den udelades, når den tidligere total er nul.

Træthed, form, stigning og belastning har hverken godt eller skidt, fordi et højere tal ikke er nogen af delene. Kondition og en uges timer, aktiviteter og distance har.

Når en af perioderne ikke er helt på telefonen, siger siden **{{label connectPage.periods.partial}}** Totalen af det, telefonen har, er ikke periodens total, så en ændring mod den ville være en ændring, du aldrig har lavet.

## Udforsk

**{{label connectPage.explore.xAxis}}** og **{{label connectPage.explore.yAxis}}** tager hver ét af tretten tal, og den vandrette akse kan i stedet være **{{label connectPage.explore.figure.date}}**, som tegner et tal gennem tid. Læsningen rummer de nyeste {{fact link.exploreMostActivities}} aktiviteter i perioden, så en bred periode over et stort bibliotek tegner de nylige.

Linjen er en almindelig mindste kvadraters tilpasning, `y = a + bx`. Spredningen ved siden af er, hvor langt punkterne ligger fra linjen: kvadratroden af summen af de kvadrerede afstande divideret med antallet af punkter minus to. En linje gennem ét enkelt par passer præcis til dem, så deres spredning er nul. Der tegnes ingen linje for ét enkelt punkt eller når hvert punkt deler én vandret værdi.

Tre af tallene er intervals.icu's, og Veloq regner ingen af dem ud: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** og **{{label connectPage.explore.figure.decoupling}}**. En aktivitet, intervals.icu ikke har, er tom for alle tre, ikke nul.
