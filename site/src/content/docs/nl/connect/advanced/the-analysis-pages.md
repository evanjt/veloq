---
title: "De analysepagina's"
description: "Wat Volume, Curves, Zones, Periodes en Verkennen op een computer uitrekenen, en de grenzen en regels achter elk cijfer."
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

De analysepagina's staan in de groep **{{label connectPage.nav.analysis}}** in de zijbalk. Ze lezen dezelfde bibliotheek als de telefoon en voegen de keuzes toe waar een breed scherm goed in is: elke periode, meerdere sporten tegelijk, en elke keuze bewaard in het adres van de pagina, zodat een bladwijzer of gekopieerde link dezelfde grafiek weer opent.

{{walk connect-fitness}}

## Volume

**{{label connectPage.volume.bucketLabel}}** is een week, een maand of een jaar. **{{label connectPage.volume.measureLabel}}** is tijd, afstand, klimmen, belasting of het aantal activiteiten. **{{label connectPage.volume.viewLabel}}** zijn de totalen van elke bak, of **{{label connectPage.volume.view.cumulative}}**, dat door het jaar heen oploopt. Activiteiten zonder opgenomen belasting worden apart geteld, zodat een belastingtotaal nooit wordt gelezen alsof ze een nul hadden.

## Curves

Een curve is de beste waarde die je voor elke duur had, voor één sport tegelijk: vermogen voor fietsen, tempo voor hardlopen en zwemmen, en hartslag voor fietsen en hardlopen. Een tempocurve voor hardlopen kan **{{label connectPage.curves.gap}}** zijn.

Eén grafiek heeft tot {{fact link.curveWindows}} vensters, elk een periode, zodat dit jaar boven {{label connectPage.curves.lastYearSameDates}} van vorig jaar kan staan. Een venster zonder inspanning zegt dat, in plaats van een vlakke lijn te tekenen.

## Zones

**{{label connectPage.zones.kind}}** is vermogen of hartslag. Vermogenszones zijn alleen voor fietsen ingesteld, en elke andere sport wordt op hartslag gelezen. De tijd in elke zone wordt per week of maand gegroepeerd en getoond als tijd of als aandeel. De zones zijn die uit Instellingen, dus een wijziging in een drempel verschuift wat deze pagina telt. [Drempels en zones](../../../fitness/advanced/thresholds-and-zones/) zegt waar ze vandaan komen.

## Periods

Twee periodes naast elkaar, **{{label connectPage.periods.a}}** en **{{label connectPage.periods.b}}**, met per cijfer het totaal en het verschil ertussen. **{{label connectPage.periods.swap}}** wisselt ze om.

De panelen voor tijd in zone en curve lezen één sport, die je erboven kiest en die in het adres bewaard blijft. De pagina begint bij de sport met de meeste tijd over de twee periodes. Fietsen wordt op vermogen gelezen. Hardlopen en zwemmen worden voor zones op hartslag gelezen en voor de curve op tempo.

Een markering verschijnt alleen als de verandering een dode zone passeert die bij het cijfer hoort: fitness en vermoeidheid moeten meer dan een punt bewegen, en vorm twee keer zoveel, omdat vorm het verschil van de twee is. Het percentage is de verandering over het eerdere totaal, afgerond op een heel getal, en het blijft weg als het eerdere totaal nul is.

Vermoeidheid, vorm, klimmen en belasting krijgen geen goed of slecht, want een hoger cijfer is geen van beide. Fitness en de uren, activiteiten en afstand van een week wel.

Is een van de periodes niet helemaal op de telefoon, dan zegt de pagina **{{label connectPage.periods.partial}}** Het totaal van wat de telefoon heeft is niet het totaal van de periode, dus een verandering daartegen zou een verandering zijn die je nooit hebt gemaakt.

## Explore

**{{label connectPage.explore.xAxis}}** en **{{label connectPage.explore.yAxis}}** nemen elk een van dertien cijfers, en de horizontale as kan in plaats daarvan de **{{label connectPage.explore.figure.date}}** zijn, die een cijfer door de tijd tekent. De lezing bevat de nieuwste {{fact link.exploreMostActivities}} activiteiten van de periode, dus een brede periode over een grote bibliotheek tekent de recente.

De lijn is een gewone kleinstekwadratenfit, `y = a + bx`. De spreiding ernaast is hoe ver de punten van de lijn liggen: de wortel uit de som van de gekwadrateerde afstanden gedeeld door het aantal punten min twee. Een lijn door één paar past er exact op, dus hun spreiding is nul. Er wordt geen lijn getekend voor één punt, of als alle punten dezelfde horizontale waarde delen.

Drie van de cijfers zijn van intervals.icu, en Veloq rekent er geen van uit: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** en **{{label connectPage.explore.figure.decoupling}}**. Een activiteit die intervals.icu niet heeft is voor alle drie leeg, niet nul.
